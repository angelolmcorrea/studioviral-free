import { limparStaging, limparStagingTentativa } from "../fila/deposito.js";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { formatarSP } from "../lib/datas.js";
import {
  GERAR_ANTES_ENSAIO_MIN, GERAR_ANTES_MIN, PRAZO_ANTES_MIN, PRIORIDADE_ENSAIO, PRIORIDADE_NORMAL,
} from "./regras.js";

// Cria o pedido de geração de cada ocorrência futura que entrou na janela (T-3h; ensaio T-2h)
// e ainda não tem pedido vivo nem peça. Idempotente (índice único parcial + NOT EXISTS).
export async function criarPedidosDeGeracao(agora: Date): Promise<number> {
  const r = await pool.query(
    `WITH alvo AS (
       SELECT o.id, o.horario, c.modo = 'ensaio' AS ensaio
         FROM ocorrencia o
         JOIN slot s ON s.id = o.slot_id
         JOIN conta c ON c.id = s.conta_id
        WHERE NOT o.pulada AND (s.ativo OR s.avulso) AND c.ativa AND c.modo <> 'desligado'
          AND o.horario > $1
          AND o.horario <= $1::timestamptz + make_interval(mins => $2::int)
          AND NOT EXISTS (SELECT 1 FROM pedido p
                           WHERE p.ocorrencia_id = o.id AND p.tipo = 'gerar_peca' AND p.estado <> 'cancelado')
          AND NOT EXISTS (SELECT 1 FROM peca pc WHERE pc.ocorrencia_id = o.id)
        -- Ocorrência que o painel está editando fica para o próximo tick.
        FOR NO KEY UPDATE OF o SKIP LOCKED
     )
     INSERT INTO pedido (tipo, ocorrencia_id, prioridade, disponivel_em, prazo_limite)
     SELECT 'gerar_peca', a.id,
            CASE WHEN a.ensaio THEN $5::smallint ELSE $6::smallint END,
            a.horario - make_interval(mins => CASE WHEN a.ensaio THEN $3::int ELSE $2::int END),
            CASE WHEN a.ensaio THEN a.horario ELSE a.horario - make_interval(mins => $4::int) END
       FROM alvo a
      WHERE a.horario - make_interval(mins => CASE WHEN a.ensaio THEN $3::int ELSE $2::int END) <= $1
        AND CASE WHEN a.ensaio THEN a.horario ELSE a.horario - make_interval(mins => $4::int) END > $1
     ON CONFLICT DO NOTHING`,
    [agora, GERAR_ANTES_MIN, GERAR_ANTES_ENSAIO_MIN, PRAZO_ANTES_MIN, PRIORIDADE_ENSAIO, PRIORIDADE_NORMAL],
  );
  return r.rowCount ?? 0;
}

interface Afetado { id: string; tentativas: number; estado: string; erro: string | null; conta_id: string; chave: string; horario: Date }

export interface ResultadoExpiracao { devolvidos: number; falhos: number }

export async function expirarPedidos(agora: Date): Promise<ResultadoExpiracao> {
  // Estado e evento na mesma transação: uma queda no meio não perde a falha em silêncio.
  const afetados: { id: string; tentativas: number; estado: string }[] = [];
  const res = await comTransacao(async (c) => {
    // 1. Worker sumiu com o pedido: volta para a fila se ainda há tentativa e prazo; senão falha.
    const lease = await c.query<Afetado>(
      `UPDATE pedido p
          SET estado = CASE WHEN p.tentativas < p.max_tentativas AND p.prazo_limite > $1 THEN 'pendente' ELSE 'falhou' END,
              erro = CASE WHEN p.tentativas < p.max_tentativas AND p.prazo_limite > $1 THEN p.erro
                          ELSE 'o worker parou de responder no meio da geração' END,
              lease_ate = NULL, atualizado_em = now()
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
        WHERE o.id = p.ocorrencia_id AND p.estado = 'em_execucao' AND p.lease_ate <= $1
        RETURNING p.id, p.tentativas, p.estado, p.erro, s.conta_id, s.chave, o.horario`,
      [agora],
    );
    // 2. Ninguém pegou até o prazo.
    const vencidos = await c.query<Afetado>(
      `UPDATE pedido p
          SET estado = 'falhou', erro = 'o prazo de geração passou sem o worker pegar o pedido', atualizado_em = now()
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
        WHERE o.id = p.ocorrencia_id AND p.estado = 'pendente' AND p.prazo_limite <= $1
        RETURNING p.id, p.tentativas, p.estado, p.erro, s.conta_id, s.chave, o.horario`,
      [agora],
    );

    const devolvidos = lease.rows.filter((r) => r.estado === "pendente");
    const falhos = [...lease.rows.filter((r) => r.estado === "falhou"), ...vencidos.rows];
    for (const d of devolvidos) {
      await registrarEvento({
        nivel: "aviso", tipo: "geracao_devolvida", contaId: d.conta_id, pedidoId: d.id,
        mensagem: `Geração de ${d.chave} (${formatarSP(d.horario)}): o worker parou de responder; o pedido voltou para a fila.`,
      }, c);
    }
    for (const f of falhos) {
      await registrarEvento({
        nivel: "erro", tipo: "geracao_falhou", contaId: f.conta_id, pedidoId: f.id,
        mensagem: `Geração de ${f.chave} (${formatarSP(f.horario)}) falhou: ${f.erro ?? "sem motivo"}.`,
      }, c);
    }
    afetados.push(...lease.rows, ...vencidos.rows);
    return { devolvidos: devolvidos.length, falhos: falhos.length };
  });
  // Pedido falho: nada mais vai usar o staging. Devolvido à fila: só a pasta da tentativa que acabou.
  for (const a of afetados) {
    if (a.estado === "falhou") await limparStaging(a.id);
    else await limparStagingTentativa(a.id, a.tentativas);
  }
  return res;
}
