import { randomUUID } from "node:crypto";
import { comTransacao, ehViolacaoUnica, pool } from "./pool.js";
import { registrarEvento } from "./eventos.js";
import type { Formato, Modo } from "./contas.js";
import { erroHttp } from "../lib/erros.js";
import { conferirDesignParaSlot, conferirExigencias, exigirFormatoGeravel, resolverDesignDaConta } from "./designs.js";
import { formatarSP } from "../lib/datas.js";
import {
  GERAR_ANTES_ENSAIO_MIN, GERAR_ANTES_MIN, GERAR_DE_NOVO_FOLGA_MIN, GERAR_DE_NOVO_MIN, GERAR_DE_NOVO_MIN_ENSAIO, PRIORIDADE_ENSAIO, PRIORIDADE_NORMAL,
} from "../relogio/regras.js";

export const AVULSO_MAX_DIAS = 90;

export interface DadosAvulso {
  contaId: string;
  formato: Formato;
  horario: Date;
  briefing: string; // já aparado, 1 a 2000 caracteres
  chave: string; // idempotência, 8 a 64 caracteres
  designId?: string | null;
}

export interface ResultadoAvulso {
  ocorrenciaId: string;
  repetido: boolean;
}

// Cria a peça avulsa: slot de uso único + ocorrência com o briefing (+ pedido na hora, se o horário já está
// dentro da janela de 3 h; senão o relógio cria em T-3h como faz com a grade). Tudo numa transação.
export async function criarAvulso(d: DadosAvulso, agora: Date): Promise<ResultadoAvulso> {
  try {
    return await criarAvulsoTx(d, agora);
  } catch (e) {
    // Corrida: outra requisição com a mesma chave gravou entre o SELECT e o INSERT. Só o índice de idempotência
    // conta aqui; qualquer outro 23505 (ex.: UNIQUE (conta_id, chave) do slot) segue como erro.
    if (ehViolacaoUnica(e) && (e as { constraint?: string }).constraint === "ux_ocorrencia_idempotencia") {
      const r = await pool.query<{ id: string }>("SELECT id FROM ocorrencia WHERE chave_idempotencia = $1", [d.chave]);
      if (r.rows[0]) return { ocorrenciaId: r.rows[0].id, repetido: true };
    }
    throw e;
  }
}

export const AVULSO_MAX_POR_DIA = 10; // avulsas por conta em 24 h; cada uma é uma sessão do Claude e um slot permanente

// Regras de horário da peça avulsa (as mesmas do "gerar de novo"). Lança 422 com a mensagem para o usuário.
export function conferirHorarioAvulso(modo: Modo, horario: Date, agora: Date): void {
  const minimo = modo === "ensaio" ? GERAR_DE_NOVO_MIN_ENSAIO : GERAR_DE_NOVO_MIN;
  const t = horario.getTime();
  if (t < agora.getTime() + minimo * 60_000) throw erroHttp(422, `horário perto demais: a peça precisa de ${minimo} min para ser gerada`);
  if (t > agora.getTime() + AVULSO_MAX_DIAS * 86_400_000) throw erroHttp(422, `horário longe demais (máximo ${AVULSO_MAX_DIAS} dias)`);
}

async function criarAvulsoTx(d: DadosAvulso, agora: Date): Promise<ResultadoAvulso> {
  return comTransacao(async (c) => {
    // Mesma chave: devolve o que já existe (clique duplo ou nova tentativa depois de timeout).
    const antigo = await c.query<{ id: string }>("SELECT id FROM ocorrencia WHERE chave_idempotencia = $1", [d.chave]);
    if (antigo.rows[0]) return { ocorrenciaId: antigo.rows[0].id, repetido: true };

    const ct = await c.query<{ modo: Modo; ativa: boolean }>("SELECT modo, ativa FROM conta WHERE id = $1 FOR SHARE", [d.contaId]);
    const conta = ct.rows[0];
    if (!conta) throw erroHttp(404, "conta não encontrada");
    if (!conta.ativa || conta.modo === "desligado") throw erroHttp(409, "a conta está desligada");

    if (!d.designId) await exigirFormatoGeravel(c, d.contaId, d.formato);
    const design = d.designId
      ? await conferirDesignParaSlot(c, d.designId, d.contaId, d.formato)
      : await resolverDesignDaConta(c, d.contaId, d.formato);
    if (design && !d.designId) await conferirExigencias(c, d.contaId, design);
    const ensaio = conta.modo === "ensaio";
    const t = d.horario.getTime();
    conferirHorarioAvulso(conta.modo, d.horario, agora);

    const hoje = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
        WHERE s.avulso AND s.conta_id = $1 AND o.criado_em > $2::timestamptz - interval '24 hours'`,
      [d.contaId, agora],
    );
    if (hoje.rows[0]!.n >= AVULSO_MAX_POR_DIA) throw erroHttp(429, `limite de ${AVULSO_MAX_POR_DIA} peças avulsas por conta em 24 h`);

    const chaveSlot = `avulsa-${randomUUID().slice(0, 8)}`;
    const s = await c.query<{ id: string }>(
      `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo, avulso)
       VALUES ($1, $2,
               extract(dow FROM ($3::timestamptz AT TIME ZONE 'America/Sao_Paulo'))::smallint,
               ($3::timestamptz AT TIME ZONE 'America/Sao_Paulo')::time,
               $4, 'avulso', false, true)
       RETURNING id`,
      [d.contaId, chaveSlot, d.horario, d.formato],
    );
    const o = await c.query<{ id: string }>(
      `INSERT INTO ocorrencia (slot_id, data_original, horario, briefing, chave_idempotencia, design_id)
       VALUES ($1, ($2::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date, $2, $3, $4, $5) RETURNING id`,
      [s.rows[0]!.id, d.horario, d.briefing, d.chave, d.designId ?? null],
    );
    const ocorrenciaId = o.rows[0]!.id;

    let pedidoNaHora = false;
    if (t <= agora.getTime() + GERAR_ANTES_MIN * 60_000) {
      const prazo = ensaio ? d.horario : new Date(t - GERAR_DE_NOVO_FOLGA_MIN * 60_000);
      await c.query(
        "INSERT INTO pedido (tipo, ocorrencia_id, prioridade, disponivel_em, prazo_limite) VALUES ('gerar_peca', $1, $2, $3, $4)",
        [ocorrenciaId, ensaio ? PRIORIDADE_ENSAIO : PRIORIDADE_NORMAL, agora, prazo],
      );
      pedidoNaHora = true;
    }
    await registrarEvento(
      {
        nivel: "info", tipo: "pedido_avulso", contaId: d.contaId,
        mensagem: `${chaveSlot} (${d.formato}, ${formatarSP(d.horario)}): pedido avulso criado${pedidoNaHora ? "" : `; a geração começa ${(ensaio ? GERAR_ANTES_ENSAIO_MIN : GERAR_ANTES_MIN) / 60} h antes`}`,
      },
      c,
    );
    return { ocorrenciaId, repetido: false };
  });
}
