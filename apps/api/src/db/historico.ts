import { pool } from "./pool.js";

export interface ItemHistorico {
  horario: string;
  formato: "carrossel" | "reel" | null;
  estado: string;
  titulo: string | null;
  tema: string | null;
  slug: string | null;
}

// Peças da conta com horário a partir de agora - `dias` (inclui as futuras já geradas):
// o motor do worker lê para não repetir tema. null = conta não existe.
export async function historicoDaConta(conta: string, dias: number, agora: Date): Promise<ItemHistorico[] | null> {
  const c = await pool.query("SELECT 1 FROM conta WHERE id = $1", [conta]);
  if (!c.rowCount) return null;
  const r = await pool.query<{
    horario: Date; formato: "carrossel" | "reel" | null; estado: string; titulo: string | null; tema: string | null; slug: string | null;
  }>(
    `SELECT o.horario, pc.formato, pc.estado, pc.titulo, pc.post->>'tema' AS tema, pc.post->>'slug' AS slug
       FROM peca pc
       JOIN ocorrencia o ON o.id = pc.ocorrencia_id
       JOIN slot s ON s.id = o.slot_id
      WHERE s.conta_id = $1 AND o.horario >= $2::timestamptz - make_interval(days => $3::int)
      ORDER BY o.horario DESC
      LIMIT 200`,
    [conta, agora, dias],
  );
  return r.rows.map((l) => ({
    horario: l.horario.toISOString(), formato: l.formato, estado: l.estado, titulo: l.titulo, tema: l.tema, slug: l.slug,
  }));
}
