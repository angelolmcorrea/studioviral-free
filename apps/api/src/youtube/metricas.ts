import { config } from "../config.js";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { diaSP } from "../lib/datas.js";
import { ErroYoutube } from "./cliente.js";
import type { DepsYoutube } from "./publicar.js";
import { diaPacifico, YT_CUSTO_LISTA, YT_METRICAS_INTERVALO_H, YT_METRICAS_JANELA_DIAS, YT_METRICAS_LOTE } from "./regras.js";
import { marcarTokenYoutubeInvalido, garantirAcesso } from "./token.js";

export interface GrupoMetricas { contaId: string; itens: Array<{ pecaId: string; videoId: string }> }

// Marca a tentativa antes de chamar o Google e reserva a cota (videos.list = 1 unidade por chamada de até 50 ids)
// na mesma transação do upload: o upload e as métricas não gastam a mesma unidade duas vezes.
export async function reivindicarMetricasYoutube(agora: Date, cotaDia: number = config.youtubeCotaDia): Promise<GrupoMetricas[]> {
  return comTransacao(async (c) => {
    const dia = diaPacifico(agora);
    await c.query("INSERT INTO youtube_cota_dia (dia, unidades) VALUES ($1, 0) ON CONFLICT (dia) DO NOTHING", [dia]);
    const u = await c.query<{ unidades: number }>("SELECT unidades FROM youtube_cota_dia WHERE dia = $1 FOR UPDATE", [dia]);
    const restante = cotaDia - (u.rows[0]?.unidades ?? 0);
    if (restante < YT_CUSTO_LISTA) return [];
    const r = await c.query<{ peca_id: string; video_id: string; conta_id: string }>(
      `UPDATE publicacao_youtube SET metricas_tentou_em = $1
        WHERE peca_id IN (
          SELECT y.peca_id FROM publicacao_youtube y JOIN conta c ON c.id = y.conta_id
           WHERE y.estado = 'publicada' AND y.video_id IS NOT NULL AND c.youtube_estado = 'ok'
             AND y.atualizado_em > $1::timestamptz - make_interval(days => $2::int)
             AND (y.metricas_tentou_em IS NULL OR y.metricas_tentou_em <= $1::timestamptz - make_interval(hours => $3::int))
           ORDER BY y.conta_id, y.criado_em LIMIT $4 FOR UPDATE OF y SKIP LOCKED)
        RETURNING peca_id, video_id, conta_id`,
      [agora, YT_METRICAS_JANELA_DIAS, YT_METRICAS_INTERVALO_H, restante * YT_METRICAS_LOTE],
    );
    const porConta = new Map<string, GrupoMetricas>();
    for (const l of r.rows) {
      const g = porConta.get(l.conta_id) ?? { contaId: l.conta_id, itens: [] };
      g.itens.push({ pecaId: l.peca_id, videoId: l.video_id });
      porConta.set(l.conta_id, g);
    }
    const grupos = [...porConta.values()].sort((a, b) => a.contaId.localeCompare(b.contaId));
    const chamadas = grupos.reduce((n, g) => n + Math.ceil(g.itens.length / YT_METRICAS_LOTE), 0);
    if (chamadas) await c.query("UPDATE youtube_cota_dia SET unidades = unidades + $2 WHERE dia = $1", [dia, chamadas * YT_CUSTO_LISTA]);
    return grupos;
  });
}

// Lê as estatísticas dos vídeos da conta e grava o retrato do dia (SP). Nunca lança: falha vira evento.
export async function coletarMetricasYoutube(g: GrupoMetricas, d: DepsYoutube): Promise<number> {
  const agora = d.agora();
  let token: string | null;
  try {
    token = await garantirAcesso(g.contaId, agora, d);
  } catch (e) {
    await avisar(g.contaId, e);
    return 0;
  }
  if (!token) return 0;
  const dia = diaSP(agora);
  let gravados = 0;
  for (let i = 0; i < g.itens.length; i += YT_METRICAS_LOTE) {
    const lote = g.itens.slice(i, i + YT_METRICAS_LOTE);
    try {
      const stats = await d.youtube.estatisticas(token, lote.map((x) => x.videoId));
      for (const it of lote) {
        const s = stats.get(it.videoId);
        if (!s) continue; // vídeo apagado ou inacessível
        await pool.query(
          `INSERT INTO metrica_youtube (peca_id, dia, views, curtidas, comentarios, coletado_em) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (peca_id, dia) DO UPDATE SET views = EXCLUDED.views, curtidas = EXCLUDED.curtidas,
             comentarios = EXCLUDED.comentarios, coletado_em = EXCLUDED.coletado_em`,
          [it.pecaId, dia, s.views, s.curtidas, s.comentarios, agora],
        );
        gravados++;
      }
    } catch (e) {
      if (e instanceof ErroYoutube && e.tokenInvalido) {
        await marcarTokenYoutubeInvalido(g.contaId, e.message);
        return gravados;
      }
      await avisar(g.contaId, e);
      return gravados;
    }
  }
  return gravados;
}

async function avisar(contaId: string, e: unknown): Promise<void> {
  await registrarEvento({
    nivel: "aviso", tipo: "youtube_metricas_falhou", contaId,
    mensagem: `Não foi possível ler as métricas do YouTube da conta: ${e instanceof Error ? e.message : String(e)}`,
  });
}

export interface VideoYoutube {
  pecaId: string; videoId: string; privacidade: string | null; publicadoEm: string; legenda: string | null;
  views: number | null; curtidas: number | null; comentarios: number | null; coletadoEm: string | null;
}

// Vídeos publicados da conta nos últimos `dias`, com o retrato mais recente de cada um (null enquanto não coletado).
export async function videosYoutube(contaId: string, dias: number, agora: Date): Promise<VideoYoutube[]> {
  const r = await pool.query<{
    peca_id: string; video_id: string; privacidade: string | null; publicado_em: Date; legenda: string | null;
    views: number | null; curtidas: number | null; comentarios: number | null; coletado_em: Date | null;
  }>(
    `SELECT y.peca_id, y.video_id, y.privacidade, y.atualizado_em AS publicado_em, pc.legenda,
            m.views, m.curtidas, m.comentarios, m.coletado_em
       FROM publicacao_youtube y JOIN peca pc ON pc.id = y.peca_id
       LEFT JOIN LATERAL (SELECT views, curtidas, comentarios, coletado_em FROM metrica_youtube
                           WHERE peca_id = y.peca_id ORDER BY dia DESC LIMIT 1) m ON true
      WHERE y.conta_id = $1 AND y.estado = 'publicada' AND y.video_id IS NOT NULL
        AND y.atualizado_em > $2::timestamptz - make_interval(days => $3::int)
      ORDER BY y.atualizado_em DESC`,
    [contaId, agora, dias],
  );
  return r.rows.map((l) => ({
    pecaId: l.peca_id, videoId: l.video_id, privacidade: l.privacidade, publicadoEm: l.publicado_em.toISOString(), legenda: l.legenda,
    views: l.views, curtidas: l.curtidas, comentarios: l.comentarios, coletadoEm: l.coletado_em?.toISOString() ?? null,
  }));
}
