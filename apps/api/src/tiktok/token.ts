import type pg from "pg";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { ErroTikTok, type TokensTikTok } from "./cliente.js";
import { TIKTOK_RENOVAR_ANTES_H, TIKTOK_RETENTAR_MIN } from "./regras.js";
import { gravarTokensTikTok, lerTokensTikTok } from "./tokens.js";
import type { DepsTikTok } from "./publicar.js";

// Arquivo primeiro, banco depois (como no Instagram): se o banco falhar, o arquivo já tem o par novo.
export async function definirTokenTikTok(contaId: string, t: TokensTikTok, agora: Date, cli?: pg.PoolClient): Promise<void> {
  await gravarTokensTikTok(contaId, { accessToken: t.accessToken, refreshToken: t.refreshToken });
  await (cli ?? pool).query(
    `UPDATE conta SET tiktok_estado = 'ok', tiktok_open_id = $2,
            tiktok_access_expira_em = $3::timestamptz + make_interval(secs => $4::double precision),
            tiktok_refresh_expira_em = $3::timestamptz + make_interval(secs => $5::double precision),
            tiktok_tentou_em = NULL
      WHERE id = $1`,
    [contaId, t.openId, agora, t.accessExpiraEmSeg, t.refreshExpiraEmSeg],
  );
}

// Inválido bloqueia o envio ao TikTok até a conta ser conectada de novo. O Instagram não é afetado.
export async function marcarTokenTikTokInvalido(contaId: string, motivo: string): Promise<void> {
  await comTransacao(async (c) => {
    const r = await c.query<{ handle: string }>(
      "UPDATE conta SET tiktok_estado = 'invalido' WHERE id = $1 AND tiktok_estado <> 'invalido' RETURNING handle",
      [contaId],
    );
    if (r.rows[0]) {
      await registrarEvento(
        {
          nivel: "erro", tipo: "tiktok_token_invalido", contaId,
          mensagem: `O TikTok de @${r.rows[0].handle} desconectou; reels não vão ao TikTok até conectar de novo pelo painel. ${motivo}`,
        },
        c,
      );
    }
  });
}

// Renova o par quando o access token (24 h) tem menos de 6 h. O refresh é rotativo: grava o que vier.
// Marca a tentativa antes de chamar o TikTok: falha retenta só depois de 1 h.
export async function renovarTokensTikTok(agora: Date, d: Pick<DepsTikTok, "tiktok">): Promise<number> {
  const r = await pool.query<{ id: string; handle: string }>(
    `UPDATE conta SET tiktok_tentou_em = $1
      WHERE tiktok_estado = 'ok'
        AND tiktok_access_expira_em <= $1::timestamptz + make_interval(hours => $2::int)
        AND (tiktok_tentou_em IS NULL OR tiktok_tentou_em <= $1::timestamptz - make_interval(mins => $3::int))
      RETURNING id, handle`,
    [agora, TIKTOK_RENOVAR_ANTES_H, TIKTOK_RETENTAR_MIN],
  );
  let renovados = 0;
  for (const c of r.rows) {
    try {
      const atual = await lerTokensTikTok(c.id);
      if (!atual) {
        await marcarTokenTikTokInvalido(c.id, "O arquivo do token sumiu do servidor.");
        continue;
      }
      await definirTokenTikTok(c.id, await d.tiktok.renovar(atual.refreshToken), agora);
      renovados++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof ErroTikTok && e.tokenInvalido) await marcarTokenTikTokInvalido(c.id, msg);
      else {
        await registrarEvento({
          nivel: "aviso", tipo: "tiktok_renovacao_falhou", contaId: c.id,
          mensagem: `A renovação do token do TikTok de @${c.handle} falhou; tento de novo em 1 h. ${msg}`,
        });
      }
    }
  }
  return renovados;
}
