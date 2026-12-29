import type pg from "pg";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { ErroYoutube, type CanalYoutube, type TokensYoutube } from "./cliente.js";
import { YT_RENOVAR_ANTES_MS } from "./regras.js";
import { apagarTokensYoutube, gravarTokensYoutube, lerTokensYoutube } from "./tokens.js";
import type { DepsYoutube } from "./publicar.js";

// Arquivo primeiro, banco depois. O refresh da Google não rotaciona: sem refresh novo, fica o do arquivo.
// `canal` null (renovação) não apaga o canal já gravado e só vale se a conta continua 'ok': uma renovação em curso
// não pode ressuscitar a conta que o operador desconectou no meio. Devolve false (e desfaz o arquivo) nesse caso.
export async function definirTokenYoutube(
  contaId: string, t: TokensYoutube, canal: CanalYoutube | null, agora: Date, cli?: pg.PoolClient,
): Promise<boolean> {
  const refreshToken = t.refreshToken ?? (await lerTokensYoutube(contaId))?.refreshToken;
  if (!refreshToken) {
    if (canal === null) return false; // renovação sem arquivo: a conta foi desconectada no meio
    throw new Error("sem refresh token para gravar");
  }
  await gravarTokensYoutube(contaId, { accessToken: t.accessToken, refreshToken });
  const r = await (cli ?? pool).query(
    `UPDATE conta SET youtube_estado = 'ok',
            youtube_canal_id = coalesce($2, youtube_canal_id), youtube_canal_nome = coalesce($3, youtube_canal_nome),
            youtube_access_expira_em = $4::timestamptz + make_interval(secs => $5::double precision)
      WHERE id = $1 AND ($6::boolean OR youtube_estado = 'ok')`,
    [contaId, canal?.id ?? null, canal?.nome ?? null, agora, t.accessExpiraEmSeg, canal !== null],
  );
  if (r.rowCount === 0) {
    await apagarTokensYoutube(contaId);
    return false;
  }
  return true;
}

// Inválido bloqueia o envio ao YouTube até conectar de novo. Instagram e TikTok não são afetados.
export async function marcarTokenYoutubeInvalido(contaId: string, motivo: string): Promise<void> {
  await comTransacao(async (c) => {
    const r = await c.query<{ handle: string }>(
      "UPDATE conta SET youtube_estado = 'invalido' WHERE id = $1 AND youtube_estado <> 'invalido' RETURNING handle", [contaId],
    );
    if (r.rows[0]) {
      await registrarEvento({
        nivel: "erro", tipo: "youtube_token_invalido", contaId,
        mensagem: `O YouTube de @${r.rows[0].handle} desconectou; reels não vão ao YouTube até conectar de novo pelo painel. ${motivo}`,
      }, c);
    }
  });
}

// Devolve um access token pronto para uso, renovando se faltam menos de 5 min. null = sem conexão utilizável.
// Erro de rede na renovação propaga (a conta continua ok); invalid_grant marca a conta inválida.
export async function garantirAcesso(contaId: string, agora: Date, d: Pick<DepsYoutube, "youtube">): Promise<string | null> {
  const r = await pool.query<{ estado: string; expira: Date | null }>(
    "SELECT youtube_estado AS estado, youtube_access_expira_em AS expira FROM conta WHERE id = $1", [contaId],
  );
  const c = r.rows[0];
  if (!c || c.estado !== "ok") return null;
  const t = await lerTokensYoutube(contaId);
  if (!t) {
    await marcarTokenYoutubeInvalido(contaId, "O arquivo do token sumiu do servidor.");
    return null;
  }
  if (c.expira && c.expira.getTime() - agora.getTime() > YT_RENOVAR_ANTES_MS) return t.accessToken;
  try {
    const novo = await d.youtube.renovar(t.refreshToken);
    if (!(await definirTokenYoutube(contaId, novo, null, agora))) return null; // desconectada durante a renovação
    return novo.accessToken;
  } catch (e) {
    if (e instanceof ErroYoutube && e.tokenInvalido) {
      await marcarTokenYoutubeInvalido(contaId, e.message);
      return null;
    }
    throw e;
  }
}
