import { createHash, randomBytes } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { erroHttp } from "../lib/erros.js";
import { CONTA_ID } from "./contas-admin.js";
import type { ClienteTikTok } from "../tiktok/cliente.js";
import { definirTokenTikTok } from "../tiktok/token.js";
import { marcarConferidoTiktok } from "../tiktok/publicar.js";

const sha256 = (t: string): string => createHash("sha256").update(t).digest("hex");

export const tiktokRoutes: FastifyPluginAsync<{ tiktok: ClienteTikTok }> = async (app, { tiktok }) => {
  // O painel chama, recebe a URL e abre numa aba. O state fica só como sha256 e vale 10 min.
  app.post<{ Params: { id: string } }>("/api/contas/:id/tiktok/conectar", { config: { papel: "painel" } }, async (req) => {
    if (!CONTA_ID.test(req.params.id)) throw erroHttp(404, "conta não encontrada");
    const state = randomBytes(24).toString("base64url");
    const r = await pool.query(
      "UPDATE conta SET tiktok_state_sha256 = $2, tiktok_state_expira_em = now() + interval '10 minutes' WHERE id = $1",
      [req.params.id, sha256(state)],
    );
    if (!r.rowCount) throw erroHttp(404, "conta não encontrada");
    return { url: tiktok.autorizarUrl(state) };
  });

  // O TikTok devolve o navegador para cá (GET de topo, o cookie Lax vai junto): o painel segue exigindo login.
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    "/api/tiktok/callback", { config: { papel: "painel" } },
    async (req, reply) => {
      const { code, state, error } = req.query;
      // State ausente, vencido ou já usado (ex.: recarregar esta URL): volta ao painel em vez de uma página de erro crua.
      if (!state) return reply.redirect("/contas?tiktok=expirado");
      // Consome o state na mesma instrução: não vale duas vezes nem depois de expirar.
      const r = await pool.query<{ id: string; handle: string }>(
        `UPDATE conta SET tiktok_state_sha256 = NULL, tiktok_state_expira_em = NULL
          WHERE tiktok_state_sha256 = $1 AND tiktok_state_expira_em > now() RETURNING id, handle`,
        [sha256(state)],
      );
      const conta = r.rows[0];
      if (!conta) return reply.redirect("/contas?tiktok=expirado");
      if (error || !code) {
        await registrarEvento({ nivel: "aviso", tipo: "tiktok_conexao_recusada", contaId: conta.id, mensagem: `A conexão do TikTok de @${conta.handle} foi recusada (${error ?? "sem código"}).` });
        return reply.redirect("/contas?tiktok=recusado");
      }
      try {
        await definirTokenTikTok(conta.id, await tiktok.trocarCodigo(code), new Date());
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await registrarEvento({ nivel: "aviso", tipo: "tiktok_conexao_falhou", contaId: conta.id, mensagem: `A conexão do TikTok de @${conta.handle} falhou. ${msg}` });
        return reply.redirect("/contas?tiktok=erro");
      }
      await registrarEvento({ nivel: "info", tipo: "tiktok_conectado", contaId: conta.id, mensagem: `TikTok de @${conta.handle} conectado.` });
      return reply.redirect("/contas?tiktok=ok");
    },
  );

  app.post<{ Params: { id: string }; Body: { saiu?: unknown } }>("/api/pecas/:id/tiktok/conferido", { config: { papel: "painel" } }, async (req) => {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) throw erroHttp(404, "peça não encontrada");
    if (typeof req.body?.saiu !== "boolean") throw erroHttp(422, "informe saiu: true ou false");
    if (!(await marcarConferidoTiktok(req.params.id, req.body.saiu))) throw erroHttp(409, "o TikTok desta peça não está esperando conferência");
    return { ok: true };
  });
};
