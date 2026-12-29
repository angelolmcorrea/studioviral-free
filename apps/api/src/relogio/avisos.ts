import { comTransacao } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { formatarSP } from "../lib/datas.js";
import { PEDIDO_PARADO_MIN, PERDIDA_AVISO_HORAS, PRAZO_ANTES_MIN } from "./regras.js";

// Prazo de geração passou (nas últimas 24 h) sem pedido vivo nem peça: o relógio não rodou a tempo (servidor fora do ar).
// Prazo mais velho que isso é de conta/slot pausado e religado: não avisa (evita rajada de notificações).
export async function avisarPerdidas(agora: Date): Promise<number> {
  return comTransacao(async (c) => {
    const r = await c.query<{ chave: string; conta_id: string; horario: Date }>(
      `WITH alvo AS (
         SELECT o.id, s.chave, s.conta_id, o.horario,
                CASE WHEN c.modo = 'ensaio' THEN o.horario ELSE o.horario - make_interval(mins => $2::int) END AS prazo,
                o.criado_em
           FROM ocorrencia o JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
          WHERE NOT o.pulada AND o.perdida_avisada_em IS NULL AND c.ativa AND c.modo <> 'desligado' AND (s.ativo OR s.avulso)
            -- Limites do CTE (não trava ocorrência futura a cada minuto): prazo <= agora implica horario <= agora + 150 min;
            -- prazo > agora - 24 h implica horario > agora - 24 h (prazo <= horario).
            AND o.horario <= $1::timestamptz + make_interval(mins => $2::int)
            AND o.horario > $1::timestamptz - make_interval(hours => $3::int)
            AND NOT EXISTS (SELECT 1 FROM pedido p WHERE p.ocorrencia_id = o.id AND p.tipo = 'gerar_peca' AND p.estado <> 'cancelado')
            AND NOT EXISTS (SELECT 1 FROM peca pc WHERE pc.ocorrencia_id = o.id)
          FOR NO KEY UPDATE OF o SKIP LOCKED
       )
       UPDATE ocorrencia o SET perdida_avisada_em = $1
         FROM alvo WHERE o.id = alvo.id AND alvo.prazo <= $1 AND alvo.prazo > $1::timestamptz - make_interval(hours => $3::int) AND alvo.criado_em < alvo.prazo
       RETURNING alvo.chave, alvo.conta_id, alvo.horario`,
      [agora, PRAZO_ANTES_MIN, PERDIDA_AVISO_HORAS],
    );
    for (const l of r.rows) {
      await registrarEvento(
        { nivel: "erro", tipo: "ocorrencia_perdida", contaId: l.conta_id, mensagem: `${l.chave} (${formatarSP(l.horario)}): o prazo de geração passou sem pedido; o relógio não rodou a tempo.` },
        c,
      );
    }
    return r.rowCount ?? 0;
  });
}

export async function avisarPedidosParados(agora: Date): Promise<number> {
  return comTransacao(async (c) => {
    const r = await c.query<{ id: string; chave: string; conta_id: string; horario: Date }>(
      `UPDATE pedido p SET parado_avisado_em = $1
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
        WHERE o.id = p.ocorrencia_id AND p.estado = 'pendente' AND p.parado_avisado_em IS NULL
          -- Conta desde quando o worker podia pegar: pedido criado atrasado (servidor voltando) não nasce "parado".
          AND greatest(p.disponivel_em, p.criado_em) <= $1::timestamptz - make_interval(mins => $2::int)
        RETURNING p.id, s.chave, s.conta_id, o.horario`,
      [agora, PEDIDO_PARADO_MIN],
    );
    for (const l of r.rows) {
      await registrarEvento(
        {
          nivel: "erro", tipo: "pedido_parado", contaId: l.conta_id, pedidoId: l.id,
          mensagem: `Geração de ${l.chave} (${formatarSP(l.horario)}): o pedido espera o worker há mais de ${PEDIDO_PARADO_MIN} min (worker offline?).`,
        },
        c,
      );
    }
    return r.rowCount ?? 0;
  });
}
