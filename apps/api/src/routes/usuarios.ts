import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { chaveDeIp, clientIp, COOKIE_NOME, lerCookie } from "../lib/auth.js";
import { hashFicticio, hashSenha, verificarSenha } from "../lib/senha.js";
import { limitePorIp, limitePorLogin } from "../lib/rate-limit.js";
import { registrarEvento } from "../db/eventos.js";
import { UUID } from "../lib/validacao.js";
import { erroHttp } from "../lib/erros.js";
import * as usuariosDb from "../db/usuarios.js";

export const SENHA_MIN = 16;
export const SENHA_MAX = 200;
const MSG_SUA = "a sua senha está incorreta";

const chaveSenha = (req: FastifyRequest) => `senha:${req.usuario!.id}|ip:${chaveDeIp(clientIp(req))}`;

// Confirma a senha de quem age. Reserva a tentativa (por IP e por usuário+ip) ANTES do primeiro await, verifica o hash
// e responde 422 (nunca 401: o 401 faria a web achar que a sessão caiu). Devolve o hash lido, ou null se já respondeu.
// Quem chama só deve limpar o limite (limitePorLogin.sucesso(chaveSenha(req))) depois que a ação toda validou.
async function confirmarSenhaDeQuemAge(req: FastifyRequest, reply: FastifyReply, senhaAtual: unknown, mensagem: string): Promise<string | null> {
  const agora = Date.now();
  const atual = typeof senhaAtual === "string" ? senhaAtual.slice(0, SENHA_MAX) : "";
  // IP bloqueado responde 429 sem tocar no limite por usuário.
  const porIp = limitePorIp.reservar(`ip:${chaveDeIp(clientIp(req))}`, agora);
  const lim = !porIp.permitido ? porIp : limitePorLogin.reservar(chaveSenha(req), agora);
  if (!lim.permitido) {
    reply.header("retry-after", String(lim.esperaSeg ?? 60));
    await reply.code(429).send({ error: "muitas tentativas; tente de novo em alguns minutos" });
    return null;
  }
  const hash = await usuariosDb.buscarSenhaHash(req.usuario!.id);
  const confere = await verificarSenha(atual, hash ?? (await hashFicticio()));
  if (!hash || !atual || !confere) {
    await reply.code(422).send({ error: mensagem });
    return null;
  }
  return hash;
}

export async function usuariosRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/senha", { config: { papel: "painel" } }, async (req, reply) => {
    const u = req.usuario!;
    const body = (req.body ?? {}) as { atual?: unknown; nova?: unknown };
    const atual = typeof body.atual === "string" ? body.atual.slice(0, SENHA_MAX) : "";
    const nova = typeof body.nova === "string" ? body.nova : "";
    // Estas checagens não revelam nada do hash guardado: não gastam tentativa.
    if (nova.length < SENHA_MIN || nova.length > SENHA_MAX) {
      return reply.code(422).send({ error: `a nova senha precisa ter de ${SENHA_MIN} a ${SENHA_MAX} caracteres` });
    }
    if (nova === atual) return reply.code(422).send({ error: "a nova senha precisa ser diferente da atual" });
    const hash = await confirmarSenhaDeQuemAge(req, reply, atual, "a senha atual está incorreta");
    if (!hash) return reply;
    const tokenSessao = lerCookie(req.headers.cookie, COOKIE_NOME) ?? "";
    await usuariosDb.trocarSenha(u.id, await hashSenha(nova), tokenSessao, hash);
    limitePorLogin.sucesso(chaveSenha(req));
    await registrarEvento({ nivel: "info", tipo: "senha_trocada", mensagem: `${u.login} trocou a própria senha.` });
    return { ok: true };
  });

  const LOGIN = /^[a-z0-9._-]{3,40}$/;

  function lerSenhaProvisoria(v: unknown): string {
    const s = typeof v === "string" ? v : "";
    if (s.length < SENHA_MIN || s.length > SENHA_MAX) throw erroHttp(422, `a senha precisa ter de ${SENHA_MIN} a ${SENHA_MAX} caracteres`);
    return s;
  }

  app.get("/api/usuarios", { config: { papel: "painel" } }, async () => ({ usuarios: await usuariosDb.listarUsuarios() }));

  app.post("/api/usuarios", { config: { papel: "painel" } }, async (req, reply) => {
    const b = (req.body ?? {}) as { login?: unknown; nome?: unknown; senha?: unknown; senhaAtual?: unknown };
    const login = typeof b.login === "string" ? b.login.trim().toLowerCase() : "";
    const nome = typeof b.nome === "string" ? b.nome.trim() : "";
    if (!LOGIN.test(login)) throw erroHttp(422, "login: 3 a 40 caracteres entre a-z, 0-9, ponto, hífen e sublinhado (sem @)");
    if (!nome || nome.length > 60) throw erroHttp(422, "nome obrigatório, até 60 caracteres");
    const senha = lerSenhaProvisoria(b.senha);
    if (!(await confirmarSenhaDeQuemAge(req, reply, b.senhaAtual, MSG_SUA))) return reply;
    const id = await usuariosDb.criarUsuarioProvisorio(login, nome, await hashSenha(senha));
    limitePorLogin.sucesso(chaveSenha(req));
    await registrarEvento({ nivel: "info", tipo: "usuario_criado", mensagem: `Usuário ${login} criado por ${req.usuario!.login}.` });
    return reply.code(201).send({ usuario: { id, login, nome } });
  });

  app.post<{ Params: { id: string } }>("/api/usuarios/:id/senha", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "usuário não encontrado" });
    if (req.params.id === req.usuario!.id) throw erroHttp(409, "para trocar a sua própria senha use Minha senha");
    const b = (req.body ?? {}) as { senha?: unknown; senhaAtual?: unknown };
    const senha = lerSenhaProvisoria(b.senha);
    if (!(await confirmarSenhaDeQuemAge(req, reply, b.senhaAtual, MSG_SUA))) return reply;
    const login = await usuariosDb.redefinirSenha(req.params.id, await hashSenha(senha));
    if (!login) return reply.code(404).send({ error: "usuário não encontrado" });
    limitePorLogin.sucesso(chaveSenha(req));
    await registrarEvento({ nivel: "info", tipo: "usuario_senha_redefinida", mensagem: `${req.usuario!.login} redefiniu a senha de ${login}.` });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/usuarios/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "usuário não encontrado" });
    const b = (req.body ?? {}) as { senhaAtual?: unknown };
    if (!(await confirmarSenhaDeQuemAge(req, reply, b.senhaAtual, MSG_SUA))) return reply;
    const login = await usuariosDb.removerUsuario(req.params.id, req.usuario!.id);
    limitePorLogin.sucesso(chaveSenha(req));
    await registrarEvento({ nivel: "info", tipo: "usuario_removido", mensagem: `${req.usuario!.login} removeu o usuário ${login}.` });
    return reply.code(204).send();
  });
}
