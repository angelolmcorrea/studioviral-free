import { pool } from "../db/pool.js";
import { JANELA_OCORRENCIAS_DIAS } from "../relogio/regras.js";

// Cria as ocorrências de hoje (em São Paulo) até hoje + dias, para slots ativos de contas ligadas.
// Idempotente: (slot, data_original) é único. O fuso fica com o Postgres (AT TIME ZONE).
export async function materializarOcorrencias(agora: Date, dias = JANELA_OCORRENCIAS_DIAS): Promise<number> {
  const r = await pool.query(
    `INSERT INTO ocorrencia (slot_id, data_original, horario)
     SELECT s.id, d::date, (d::date + s.hora) AT TIME ZONE 'America/Sao_Paulo'
       FROM slot s
       JOIN conta c ON c.id = s.conta_id
      CROSS JOIN generate_series(
              ($1::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date,
              ($1::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date + $2::int,
              interval '1 day') AS d
      WHERE s.ativo AND c.ativa AND c.modo <> 'desligado'
        AND extract(dow FROM d) = s.dia_semana
     ON CONFLICT (slot_id, data_original) DO NOTHING`,
    [agora, dias],
  );
  return r.rowCount ?? 0;
}
