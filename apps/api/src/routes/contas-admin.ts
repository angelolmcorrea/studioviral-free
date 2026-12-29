import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { erroHttp } from "../lib/erros.js";
import { formatarSP } from "../lib/datas.js";
import { limiteImportar } from "../lib/rate-limit.js";
import { ErroIg, type ClienteIg } from "../instagram/cliente.js";
import { apagarToken } from "../instagram/tokens.js";
import { definirToken } from "../publicacao/token.js";
import { garantirPadroes } from "../db/designs.js";

export const CONTA_ID = /^[a-z0-9-]{2,30}$/;
const DIA_MS = 86_400_000;

// Token e validade restante (a Meta não informa a validade de um token recém-colado).
export function lerCredencial(body: unknown): { token: string; dias: number } {
  const b = (body ?? {}) as { token?: unknown; dias?: unknown };
  const token = typeof b.token === "string" ? b.token.trim() : "";
  if (!/^[A-Za-z0-9_.|=-]{20,512}$/.test(token)) {
    throw erroHttp(422, "o token parece inválido (20 a 512 caracteres, sem espaços)");
  }
  let dias = 60;
  if (b.dias !== undefined && b.dias !== "") {
    const ok = (typeof b.dias === "number" && Number.isInteger(b.dias)) || (typeof b.dias === "string" && /^\d{1,2}$/.test(b.dias));
    dias = ok ? Number(b.dias) : NaN;
  }
  if (!Number.isInteger(dias) || dias < 1 || dias > 60) throw erroHttp(422, "dias para vencer: número inteiro de 1 a 60");
  return { token, dias };
}

// Pergunta à Meta de quem é o token. As mensagens daqui nunca repetem o token.
export async function consultarMeta(
  ig: ClienteIg, token: string, log?: { warn: (obj: object, msg: string) => void },
): Promise<{ userId: string; username: string }> {
  try {
    const eu = await ig.eu(token);
    if (!eu.userId) throw erroHttp(422, "a Meta não devolveu a conta deste token");
    if (!/^\d{5,30}$/.test(eu.userId) || !/^[A-Za-z0-9._]{1,30}$/.test(eu.username)) {
      throw erroHttp(422, "a Meta devolveu uma conta com formato inesperado");
    }
    return eu;
  } catch (e) {
    if (e instanceof ErroIg) {
      log?.warn({ http: e.http, codigo: e.codigo }, `consulta à Meta falhou: ${e.message}`);
      if (e.tokenInvalido) throw erroHttp(422, "a Meta recusou o token (inválido ou vencido)");
      if (e.incerto) throw Object.assign(erroHttp(502, "a Meta não respondeu; nada foi gravado"), { mensagemSegura: true });
      throw erroHttp(422, "a Meta recusou o token");
    }
    throw e;
  }
}

// Responde 429 e devolve true quando o usuário passou de 10 tentativas no minuto.
export function barrarExcesso(usuarioId: string, reply: FastifyReply): boolean {
  const r = limiteImportar.reservar(usuarioId, Date.now());
  if (r.permitido) return false;
  reply.header("retry-after", String(r.esperaSeg ?? 60));
  void reply.code(429).send({ error: "muitas tentativas; espere um minuto" });
  return true;
}

export const contasAdminRoutes: FastifyPluginAsync<{ ig: ClienteIg }> = async (app, { ig }) => {
  app.post<{ Params: { id: string } }>("/api/contas/:id/token", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id)) return reply.code(404).send({ error: "conta não encontrada" });
    if (barrarExcesso(req.usuario!.id, reply)) return reply;
    const { token, dias } = lerCredencial(req.body);
    const c = await pool.query<{ handle: string; ig_user_id: string | null }>("SELECT handle, ig_user_id FROM conta WHERE id = $1", [req.params.id]);
    const conta = c.rows[0];
    if (!conta) return reply.code(404).send({ error: "conta não encontrada" });
    if (!conta.ig_user_id) throw erroHttp(422, 'esta conta não está ligada ao Instagram e não recebe token; use "Adicionar conta do Instagram"');
    const eu = await consultarMeta(ig, token, req.log);
    if (eu.userId !== conta.ig_user_id) {
      throw erroHttp(422, `este token é de @${eu.username}, não de @${conta.handle}`);
    }
    const expira = new Date(Date.now() + dias * DIA_MS);
    await definirToken(req.params.id, token, expira);
    await registrarEvento({
      nivel: "info", tipo: "token_importado", contaId: req.params.id,
      mensagem: `Token de @${conta.handle} importado pelo painel; vence em ${formatarSP(expira)}.`,
    });
    return { ok: true, expiraEm: expira.toISOString() };
  });

  const COR = /^#[0-9A-Fa-f]{6}$/;

  // Conta só de TikTok: sem Instagram e sem token da Meta. O handle começa igual ao id; o OAuth conecta depois.
  app.post("/api/contas/tiktok", { config: { papel: "painel" } }, async (req, reply) => {
    const b = (req.body ?? {}) as { id?: unknown; nome?: unknown; cor?: unknown };
    const id = typeof b.id === "string" ? b.id.trim().toLowerCase() : "";
    const nome = typeof b.nome === "string" ? b.nome.trim() : "";
    const cor = typeof b.cor === "string" ? b.cor.trim() : "";
    if (!CONTA_ID.test(id)) throw erroHttp(422, "id: 2 a 30 caracteres entre a-z, 0-9 e hífen");
    if (!nome || nome.length > 60) throw erroHttp(422, "nome obrigatório, até 60 caracteres");
    if (!COR.test(cor)) throw erroHttp(422, "cor no formato #RRGGBB");
    try {
      await comTransacao(async (c) => {
        await c.query(
          `INSERT INTO conta (id, nome, handle, ig_user_id, cor, modo, plataforma) VALUES ($1, $2, $3, NULL, $4, 'desligado', 'tiktok')`,
          [id, nome, id, cor],
        );
        await garantirPadroes(c, id);
        await registrarEvento({ nivel: "info", tipo: "conta_criada", contaId: id, mensagem: `Conta TikTok ${nome} criada pelo painel, desligada e sem grade; falta conectar o TikTok.` }, c);
      });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw erroHttp(409, "já existe uma conta com esse id");
      throw e;
    }
    return reply.code(201).send({ conta: { id, nome, handle: id, cor, modo: "desligado", plataforma: "tiktok" } });
  });

  app.post("/api/contas", { config: { papel: "painel" } }, async (req, reply) => {
    if (barrarExcesso(req.usuario!.id, reply)) return reply;
    const { token, dias } = lerCredencial(req.body);
    const b = (req.body ?? {}) as { id?: unknown; nome?: unknown; cor?: unknown };
    const id = typeof b.id === "string" ? b.id.trim().toLowerCase() : "";
    const nome = typeof b.nome === "string" ? b.nome.trim() : "";
    const cor = typeof b.cor === "string" ? b.cor.trim() : "";
    if (!CONTA_ID.test(id)) throw erroHttp(422, "id: 2 a 30 caracteres entre a-z, 0-9 e hífen");
    if (!nome || nome.length > 60) throw erroHttp(422, "nome obrigatório, até 60 caracteres");
    if (!COR.test(cor)) throw erroHttp(422, "cor no formato #RRGGBB");
    const eu = await consultarMeta(ig, token, req.log);
    const expira = new Date(Date.now() + dias * DIA_MS);
    try {
      await comTransacao(async (c) => {
        const dup = await c.query<{ id: string }>("SELECT id FROM conta WHERE id = $1 OR ig_user_id = $2", [id, eu.userId]);
        if (dup.rows.some((r) => r.id === id)) throw erroHttp(409, "já existe uma conta com esse id");
        if (dup.rows.length) throw erroHttp(409, "essa conta do Instagram já está cadastrada");
        await c.query(
          `INSERT INTO conta (id, nome, handle, ig_user_id, cor, modo) VALUES ($1, $2, $3, $4, $5, 'desligado')`,
          [id, nome, eu.username, eu.userId, cor],
        );
        await garantirPadroes(c, id);
        // A PK já está travada por esta chamada: um arquivo com esse id aqui só pode ser órfão, nunca de conta existente.
        try {
          await definirToken(id, token, expira, c);
          await registrarEvento(
            {
              nivel: "info", tipo: "conta_criada", contaId: id,
              mensagem: `Conta @${eu.username} criada pelo painel, desligada e sem grade; token importado, vence em ${formatarSP(expira)}.`,
            },
            c,
          );
        } catch (e) {
          await apagarToken(id).catch(() => undefined);
          throw e;
        }
      });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw erroHttp(409, "já existe uma conta com esse id ou esse perfil");
      throw e;
    }
    return reply.code(201).send({ conta: { id, nome, handle: eu.username, cor, modo: "desligado" } });
  });
};
