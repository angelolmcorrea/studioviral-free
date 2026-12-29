import { comTransacao } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import type { DepsYoutube } from "./publicar.js";
import { apagarTokensYoutube, lerTokensYoutube } from "./tokens.js";

export type ResultadoDesconectar = "ok" | "inexistente" | "nao_conectada" | "enviando";

// Encerra a conexão da conta com o YouTube: zera o estado, fecha o que ainda não saiu, revoga o refresh token
// no Google (melhor esforço) e apaga o arquivo do token. O histórico (publicações e métricas) fica.
export async function desconectarYoutube(contaId: string, d: Pick<DepsYoutube, "youtube">): Promise<ResultadoDesconectar> {
  // O token é lido antes: depois do commit o arquivo é apagado e não há como revogar.
  const tokens = await lerTokensYoutube(contaId);
  const r = await comTransacao<ResultadoDesconectar>(async (c) => {
    const l = await c.query<{ handle: string; estado: string }>(
      "SELECT handle, youtube_estado AS estado FROM conta WHERE id = $1 FOR UPDATE", [contaId],
    );
    if (!l.rows[0]) return "inexistente";
    if (l.rows[0].estado === "ausente") return "nao_conectada";
    const env = await c.query("SELECT 1 FROM publicacao_youtube WHERE conta_id = $1 AND estado = 'enviando' LIMIT 1", [contaId]);
    if (env.rowCount) return "enviando";
    await c.query(
      `UPDATE publicacao_youtube SET estado = 'falhou', erro = 'o canal foi desconectado antes do envio', atualizado_em = now()
        WHERE conta_id = $1 AND estado = 'pendente'`, [contaId],
    );
    await c.query(
      `UPDATE conta SET youtube_estado = 'ausente', youtube_canal_id = NULL, youtube_canal_nome = NULL,
              youtube_access_expira_em = NULL, youtube_state_sha256 = NULL, youtube_state_expira_em = NULL
        WHERE id = $1`, [contaId],
    );
    await registrarEvento({ nivel: "info", tipo: "youtube_desconectado", contaId, mensagem: `YouTube de @${l.rows[0].handle} desconectado.` }, c);
    return "ok";
  });
  if (r !== "ok") return r;
  if (tokens) {
    try {
      await d.youtube.revogar(tokens.refreshToken);
    } catch (e) {
      await registrarEvento({
        nivel: "aviso", tipo: "youtube_revogacao_falhou", contaId,
        mensagem: `O YouTube foi desconectado, mas o Google não confirmou a revogação (${e instanceof Error ? e.message : String(e)}). Revogue também em myaccount.google.com/permissions.`,
      });
    }
  }
  await apagarTokensYoutube(contaId);
  return "ok";
}
