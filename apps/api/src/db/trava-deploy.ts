import { pool } from "./pool.js";

export const JANELA_DEPLOY_MIN = 15;

// Por que NÃO reiniciar agora (texto para o terminal) ou null se está livre. O relógio publica a peça programada
// no minuto do horário; reiniciar no meio deixa a peça em 'publicando' até o lease de 20 min vencer.
export async function motivoParaNaoDeployar(agora: Date, janelaMin = JANELA_DEPLOY_MIN): Promise<string | null> {
  const emCurso = await pool.query<{ n: string }>("SELECT count(*) AS n FROM peca WHERE estado = 'publicando'");
  const n = Number(emCurso.rows[0]!.n);
  if (n > 0) return `${n} peça(s) em publicação agora`;

  const perto = await pool.query<{ alvo: Date; conta: string }>(
    `SELECT coalesce(pc.publicar_em, o.horario) AS alvo, c.id AS conta
       FROM peca pc
       JOIN ocorrencia o ON o.id = pc.ocorrencia_id
       JOIN slot s ON s.id = o.slot_id
       JOIN conta c ON c.id = s.conta_id
      WHERE pc.estado = 'programada' AND NOT pc.conferir_a_mao
        AND coalesce(pc.publicar_em, o.horario) <= $1::timestamptz + make_interval(mins => $2::int)
      ORDER BY alvo LIMIT 1`,
    [agora, janelaMin],
  );
  const p = perto.rows[0];
  if (!p) return null;
  const min = Math.round((p.alvo.getTime() - agora.getTime()) / 60_000);
  return min >= 0
    ? `peça da conta ${p.conta} programada para daqui a ${min} min`
    : `peça da conta ${p.conta} programada há ${-min} min e ainda não publicada`;
}
