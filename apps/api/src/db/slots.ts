import type pg from "pg";
import { comTransacao, pool } from "./pool.js";
import { registrarEvento } from "./eventos.js";
import type { Formato } from "./contas.js";
import { erroHttp } from "../lib/erros.js";
import { exigirFormatoGeravel } from "./designs.js";
import { materializarOcorrencias } from "../agenda/ocorrencias.js";

export interface SlotDaGrade {
  id: string; contaId: string; chave: string; diaSemana: number; hora: string; formato: Formato; pilar: string; ativo: boolean; designId: string | null;
}
export interface DadosSlot { diaSemana: number; hora: string; formato: Formato; pilar: string; ativo: boolean }

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sab"];
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLUNAS = `id, conta_id AS "contaId", chave, dia_semana AS "diaSemana", to_char(hora, 'HH24:MI') AS hora, formato, pilar, ativo, design_id AS "designId"`;

// "Qua-1800": mesmo formato do seed.
export function chaveDoSlot(diaSemana: number, hora: string): string {
  return `${DIAS[diaSemana]}-${hora.replace(":", "")}`;
}

// Lê o corpo; `parcial` (PATCH) aceita só parte dos campos, mas pelo menos um.
export function lerDadosSlot(b: unknown, parcial: boolean): Partial<DadosSlot> {
  const o = (b ?? {}) as Record<string, unknown>;
  const d: Partial<DadosSlot> = {};
  const falta = (k: string) => !parcial && o[k] === undefined;
  if (o.diaSemana !== undefined || falta("diaSemana")) {
    if (!Number.isInteger(o.diaSemana) || (o.diaSemana as number) < 0 || (o.diaSemana as number) > 6) throw erroHttp(422, "diaSemana deve ser de 0 (domingo) a 6");
    d.diaSemana = o.diaSemana as number;
  }
  if (o.hora !== undefined || falta("hora")) {
    if (typeof o.hora !== "string" || !HORA.test(o.hora)) throw erroHttp(422, "hora deve ser HH:MM");
    d.hora = o.hora;
  }
  if (o.formato !== undefined || falta("formato")) {
    if (o.formato !== "carrossel" && o.formato !== "reel") throw erroHttp(422, "formato deve ser carrossel ou reel");
    d.formato = o.formato;
  }
  if (o.pilar !== undefined || falta("pilar")) {
    const p = typeof o.pilar === "string" ? o.pilar.trim() : "";
    if (!p || p.length > 80) throw erroHttp(422, "pilar deve ter de 1 a 80 caracteres");
    d.pilar = p;
  }
  if (o.ativo !== undefined || falta("ativo")) {
    if (typeof o.ativo !== "boolean") throw erroHttp(422, "ativo deve ser true ou false");
    d.ativo = o.ativo;
  }
  if (parcial && Object.keys(d).length === 0) throw erroHttp(422, "nada para alterar");
  return d;
}

// Trava a conta (serializa edições da grade).
async function travarGrade(c: pg.PoolClient, contaId: string): Promise<void> {
  const r = await c.query<{ modo: string }>("SELECT modo FROM conta WHERE id = $1 FOR UPDATE", [contaId]);
  if (!r.rows[0]) throw erroHttp(404, "conta não encontrada");
}

// Apaga as vagas futuras do slot (sem peça e sem pedido vivo); o materializador recria no horário novo.
// Não mexe na vaga de hoje (dia de SP): ela fica como estava e se move à mão.
// Trava as ocorrências antes (espera o comando do relógio que já travou alguma) e só então calcula os ids livres,
// uma vez, num comando novo; assim a decisão de apagar vê o estado já commitado pelo relógio.
async function refazerVagas(c: pg.PoolClient, slotId: string, agora: Date): Promise<number> {
  const futuras = `o.slot_id = $1 AND o.horario > $2 AND o.data_original > ($2::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date`;
  await c.query(`SELECT o.id FROM ocorrencia o WHERE ${futuras} FOR UPDATE`, [slotId, agora]);
  const livres = await c.query<{ id: string }>(
    `SELECT o.id FROM ocorrencia o
      WHERE ${futuras}
        AND NOT EXISTS (SELECT 1 FROM peca pc WHERE pc.ocorrencia_id = o.id)
        AND NOT EXISTS (SELECT 1 FROM pedido p WHERE p.ocorrencia_id = o.id AND p.estado IN ('pendente', 'em_execucao', 'concluido'))`,
    [slotId, agora],
  );
  const ids = livres.rows.map((r) => r.id);
  if (!ids.length) return 0;
  await c.query("DELETE FROM pedido WHERE ocorrencia_id = ANY($1::uuid[]) AND estado IN ('cancelado', 'falhou')", [ids]);
  const r = await c.query("DELETE FROM ocorrencia WHERE id = ANY($1::uuid[])", [ids]);
  return r.rowCount ?? 0;
}

// Fora da transação: se falhar, o relógio recria as vagas em até 1 minuto; a edição já valeu.
async function materializarSemFalhar(agora: Date): Promise<void> {
  try {
    await materializarOcorrencias(agora);
  } catch (e) {
    console.error("slots: falha ao materializar ocorrências (o relógio recria em até 1 min)", e);
  }
}

const repetido = (e: unknown): boolean => (e as { code?: string }).code === "23505";

export async function listarSlots(contaId: string): Promise<SlotDaGrade[] | null> {
  const existe = await pool.query("SELECT 1 FROM conta WHERE id = $1", [contaId]);
  if (!existe.rowCount) return null;
  const r = await pool.query<SlotDaGrade>(`SELECT ${COLUNAS} FROM slot WHERE conta_id = $1 AND NOT avulso ORDER BY dia_semana, hora`, [contaId]);
  return r.rows;
}

export async function criarSlot(contaId: string, d: DadosSlot, agora: Date): Promise<SlotDaGrade> {
  let slot: SlotDaGrade;
  try {
    slot = await comTransacao(async (c) => {
      await travarGrade(c, contaId);
      await exigirFormatoGeravel(c, contaId, d.formato);
      const r = await c.query<SlotDaGrade>(
        `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUNAS}`,
        [contaId, chaveDoSlot(d.diaSemana, d.hora), d.diaSemana, d.hora, d.formato, d.pilar, d.ativo],
      );
      const s = r.rows[0]!;
      await registrarEvento({ nivel: "info", tipo: "slot_criado", contaId, mensagem: `${s.chave}: slot criado (${s.formato}, ${s.pilar})` }, c);
      return s;
    });
  } catch (e) {
    if (repetido(e)) throw erroHttp(409, "já existe um slot desta conta nesse dia e hora");
    throw e;
  }
  await materializarSemFalhar(agora);
  // Slot criado com hora que já passou hoje: a vaga nasceria no passado e viraria "Perdido" falso.
  await pool.query(
    `DELETE FROM ocorrencia o WHERE o.slot_id = $1 AND o.horario <= $2
        AND NOT EXISTS (SELECT 1 FROM peca pc WHERE pc.ocorrencia_id = o.id)
        AND NOT EXISTS (SELECT 1 FROM pedido p WHERE p.ocorrencia_id = o.id)`,
    [slot.id, agora],
  );
  return slot;
}

export async function editarSlot(id: string, m: Partial<DadosSlot>, agora: Date): Promise<SlotDaGrade> {
  let slot: SlotDaGrade;
  let mudou = true;
  try {
    ({ slot, mudou } = await comTransacao(async (c) => {
      const a0 = await c.query<{ contaId: string }>(`SELECT conta_id AS "contaId" FROM slot WHERE id = $1`, [id]);
      if (!a0.rows[0]) throw erroHttp(404, "slot não encontrado");
      await travarGrade(c, a0.rows[0].contaId);
      // Relê já travado: duas edições seguidas não perdem a atualização uma da outra.
      const a = await c.query<SlotDaGrade>(`SELECT ${COLUNAS} FROM slot WHERE id = $1 FOR UPDATE`, [id]);
      const atual = a.rows[0];
      if (!atual) throw erroHttp(404, "slot não encontrado");
      const novo = { ...atual, ...m };
      if (novo.diaSemana === atual.diaSemana && novo.hora === atual.hora && novo.formato === atual.formato && novo.pilar === atual.pilar && novo.ativo === atual.ativo) {
        return { slot: atual, mudou: false };
      }
      if (novo.formato !== atual.formato) await exigirFormatoGeravel(c, atual.contaId, novo.formato);
      const r = await c.query<SlotDaGrade>(
        `UPDATE slot SET chave = $2, dia_semana = $3, hora = $4, formato = $5, pilar = $6, ativo = $7 WHERE id = $1 RETURNING ${COLUNAS}`,
        [id, chaveDoSlot(novo.diaSemana, novo.hora), novo.diaSemana, novo.hora, novo.formato, novo.pilar, novo.ativo],
      );
      const s = r.rows[0]!;
      const mexeNaAgenda = novo.diaSemana !== atual.diaSemana || novo.hora !== atual.hora || novo.ativo !== atual.ativo;
      const refeitas = mexeNaAgenda ? await refazerVagas(c, id, agora) : 0;
      await registrarEvento(
        { nivel: "info", tipo: "slot_alterado", contaId: atual.contaId, mensagem: `${atual.chave} → ${s.chave}${s.ativo ? "" : " (desativado)"}${refeitas ? `; ${refeitas} vaga(s) refeita(s)` : ""}` },
        c,
      );
      return { slot: s, mudou: true };
    }));
  } catch (e) {
    if (repetido(e)) throw erroHttp(409, "já existe um slot desta conta nesse dia e hora");
    throw e;
  }
  if (mudou) await materializarSemFalhar(agora);
  return slot;
}
