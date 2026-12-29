// Uso: pnpm --filter @studioviral/api pedido-manual <conta> <chave>
// Só para testar o worker local: cria um pedido de geração para a próxima ocorrência livre do slot,
// disponível agora e com prazo de 90 min. Recusa em produção.
import { isProd } from "../src/config.js";
import { pool } from "../src/db/pool.js";

const [conta, chave] = process.argv.slice(2);
if (isProd) throw new Error("pedido-manual é só para teste local");
if (!conta || !chave) throw new Error("uso: pedido-manual <conta> <chave>");

const oc = await pool.query<{ id: string; horario: Date }>(
  `SELECT o.id, o.horario FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
    WHERE s.conta_id = $1 AND s.chave = $2 AND NOT o.pulada AND o.horario > now() + interval '40 minutes'
      AND NOT EXISTS (SELECT 1 FROM peca pc WHERE pc.ocorrencia_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM pedido p WHERE p.ocorrencia_id = o.id AND p.tipo = 'gerar_peca' AND p.estado <> 'cancelado')
    ORDER BY o.horario LIMIT 1`,
  [conta, chave],
);
const o = oc.rows[0];
if (!o) throw new Error("nenhuma ocorrência futura livre para esse slot (a API já rodou o relógio?)");
const p = await pool.query<{ id: string }>(
  `INSERT INTO pedido (tipo, ocorrencia_id, prioridade, disponivel_em, prazo_limite)
   VALUES ('gerar_peca', $1, 10, now(), now() + interval '90 minutes') RETURNING id`,
  [o.id],
);
console.log(`pedido ${p.rows[0]!.id} para ${conta} ${chave} de ${o.horario.toISOString()}`);
await pool.end();
