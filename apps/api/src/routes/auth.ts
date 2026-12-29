import type { FastifyInstance } from "fastify";
import { chaveDeIp, clientIp, cookieLimpo, cookieSessao, COOKIE_NOME, expiraEm, gerarToken, lerCookie } from "../lib/auth.js";
import { hashFicticio, verificarSenha } from "../lib/senha.js";
import { limitePorIp, limitePorLogin } from "../lib/rate-limit.js";
import * as usuariosDb from "../db/usuarios.js";

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/login", { config: { papel: "publico" } }, async (req, reply) => {
    const body = (req.body ?? {}) as { login?: unknown; senha?: unknown };
    const login = typeof body.login === "string" ? body.login.trim().toLowerCase().slice(0, 60) : "";
    const senha = typeof body.senha === "string" ? body.senha.slice(0, 200) : "";
    const agora = Date.now();
    const ip = chaveDeIp(clientIp(req));
    const chaveLogin = `u:${login}|ip:${ip}`;
    // IP bloqueado responde 429 sem tocar no limite por login (senão qualquer um trava o login alheio).
    const porIp = limitePorIp.reservar(`ip:${ip}`, agora);
    const bloqueio = !porIp.permitido ? porIp : (() => {
      const porLogin = limitePorLogin.reservar(chaveLogin, agora);
      return porLogin.permitido ? null : porLogin;
    })();
    if (bloqueio) {
      reply.header("retry-after", String(bloqueio.esperaSeg ?? 60));
      return reply.code(429).send({ error: "muitas tentativas; tente de novo em alguns minutos" });
    }
    const u = login ? await usuariosDb.buscarPorLogin(login) : null;
    const confere = await verificarSenha(senha, u ? u.senha_hash : await hashFicticio());
    if (!u || !senha || !confere) return reply.code(401).send({ error: "usuário ou senha incorretos" });
    limitePorLogin.sucesso(chaveLogin);
    const token = gerarToken();
    await usuariosDb.criarSessao(token, u.id, expiraEm());
    reply.header("set-cookie", cookieSessao(token));
    return { ok: true, trocarSenha: u.trocar_senha };
  });

  // Público: precisa limpar o cookie mesmo com a sessão vencida.
  app.post("/api/logout", { config: { papel: "publico" } }, async (req, reply) => {
    const token = lerCookie(req.headers.cookie, COOKIE_NOME);
    if (token) await usuariosDb.apagarSessao(token);
    reply.header("set-cookie", cookieLimpo());
    return reply.code(204).send();
  });

  app.get("/api/me", { config: { papel: "painel" } }, async (req) => {
    const u = req.usuario!;
    return { id: u.id, nome: u.nome, login: u.login, trocarSenha: u.trocarSenha };
  });
}
