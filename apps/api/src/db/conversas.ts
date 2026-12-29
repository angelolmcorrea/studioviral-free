import { comTransacao, ehViolacaoUnica, pool } from "./pool.js";
import type { Modo } from "./contas.js";
import { erroHttp } from "../lib/erros.js";

export const CHAT_LEASE_S = 120; // prazo do worker com o turno
export const CHAT_MAX_TENTATIVAS = 2;
export const CHAT_ABANDONO_MIN = 3; // turno sem resposta há mais que isso é dado como falho
export const CHAT_MAX_MENSAGENS = 60; // por conversa
export const CHAT_MAX_POR_HORA = 40; // mensagens do usuário por hora
export const CHAT_TEXTO_MAX = 2000;

export type TurnoEstado = "pendente" | "em_execucao" | "respondido" | "falhou";

export interface PedidoPronto {
  formato: "carrossel" | "reel";
  dia: string; // AAAA-MM-DD (São Paulo)
  hora: string; // HH:MM (São Paulo)
  tema: string;
  horario: string; // ISO UTC, calculado pela API
}

export interface MensagemChat {
  id: number;
  papel: "usuario" | "agente";
  texto: string;
  turno: TurnoEstado | null;
  pedidoPronto: PedidoPronto | null;
  criadaEm: string;
}

export interface ConversaChat {
  id: string;
  contaId: string;
  mensagens: MensagemChat[];
}

// O que o painel vê: turno sem resposta há mais de CHAT_ABANDONO_MIN, ou em execução com lease vencido e sem
// tentativas, aparece como falhou. $2 = agora.
const TURNO_EFETIVO = `CASE
    WHEN m.turno IN ('pendente', 'em_execucao') AND m.criado_em < $2::timestamptz - make_interval(mins => ${CHAT_ABANDONO_MIN}) THEN 'falhou'
    WHEN m.turno = 'em_execucao' AND m.lease_ate <= $2::timestamptz AND m.tentativas >= ${CHAT_MAX_TENTATIVAS} THEN 'falhou'
    ELSE m.turno END`;

interface LinhaMensagem {
  id: string; papel: "usuario" | "agente"; texto: string; turno: TurnoEstado | null;
  pedido_pronto: PedidoPronto | null; criado_em: Date;
}

async function mensagensDe(conversaId: string, agora: Date): Promise<MensagemChat[]> {
  const r = await pool.query<LinhaMensagem>(
    `SELECT m.id, m.papel, m.texto, ${TURNO_EFETIVO} AS turno, m.pedido_pronto, m.criado_em
       FROM mensagem m WHERE m.conversa_id = $1 ORDER BY m.id`,
    [conversaId, agora],
  );
  return r.rows.map((l) => ({
    id: Number(l.id), papel: l.papel, texto: l.texto, turno: l.turno, pedidoPronto: l.pedido_pronto, criadaEm: l.criado_em.toISOString(),
  }));
}

export async function abrirConversa(usuarioId: string, contaId: string, agora: Date): Promise<{ conversa: ConversaChat; criada: boolean }> {
  const ct = await pool.query<{ modo: Modo; ativa: boolean }>("SELECT modo, ativa FROM conta WHERE id = $1", [contaId]);
  const conta = ct.rows[0];
  if (!conta) throw erroHttp(404, "conta não encontrada");
  if (!conta.ativa || conta.modo === "desligado") throw erroHttp(409, "a conta está desligada");
  const aberta = await pool.query<{ id: string }>("SELECT id FROM conversa WHERE usuario_id = $1 AND conta_id = $2 AND NOT encerrada", [usuarioId, contaId]);
  if (aberta.rows[0]) {
    return { conversa: { id: aberta.rows[0].id, contaId, mensagens: await mensagensDe(aberta.rows[0].id, agora) }, criada: false };
  }
  try {
    const n = await pool.query<{ id: string }>("INSERT INTO conversa (conta_id, usuario_id) VALUES ($1, $2) RETURNING id", [contaId, usuarioId]);
    return { conversa: { id: n.rows[0]!.id, contaId, mensagens: [] }, criada: true };
  } catch (e) {
    // Corrida de dois "abrir": o índice parcial único barra o segundo; devolve a que o primeiro criou.
    if (!ehViolacaoUnica(e) || (e as { constraint?: string }).constraint !== "ux_conversa_aberta") throw e;
    const deNovo = await pool.query<{ id: string }>("SELECT id FROM conversa WHERE usuario_id = $1 AND conta_id = $2 AND NOT encerrada", [usuarioId, contaId]);
    return { conversa: { id: deNovo.rows[0]!.id, contaId, mensagens: await mensagensDe(deNovo.rows[0]!.id, agora) }, criada: false };
  }
}

export async function conversaAtual(usuarioId: string, contaId: string, agora: Date): Promise<ConversaChat | null> {
  const r = await pool.query<{ id: string }>("SELECT id FROM conversa WHERE usuario_id = $1 AND conta_id = $2 AND NOT encerrada", [usuarioId, contaId]);
  const id = r.rows[0]?.id;
  return id ? { id, contaId, mensagens: await mensagensDe(id, agora) } : null;
}

export async function lerConversa(id: string, usuarioId: string, agora: Date): Promise<ConversaChat> {
  const r = await pool.query<{ conta_id: string }>("SELECT conta_id FROM conversa WHERE id = $1 AND usuario_id = $2", [id, usuarioId]);
  if (!r.rows[0]) throw erroHttp(404, "conversa não encontrada");
  return { id, contaId: r.rows[0].conta_id, mensagens: await mensagensDe(id, agora) };
}

export async function encerrarConversa(id: string, usuarioId: string): Promise<void> {
  const r = await pool.query("UPDATE conversa SET encerrada = true WHERE id = $1 AND usuario_id = $2", [id, usuarioId]);
  if (!r.rowCount) throw erroHttp(404, "conversa não encontrada");
}

export async function enviarMensagem(id: string, usuarioId: string, texto: string, agora: Date): Promise<MensagemChat> {
  const t = texto.trim();
  if (t.length < 1 || t.length > CHAT_TEXTO_MAX) throw erroHttp(422, `escreva de 1 a ${CHAT_TEXTO_MAX} caracteres`);
  return comTransacao(async (c) => {
    const cv = await c.query<{ conta_id: string; encerrada: boolean }>(
      "SELECT conta_id, encerrada FROM conversa WHERE id = $1 AND usuario_id = $2 FOR UPDATE", [id, usuarioId],
    );
    const conversa = cv.rows[0];
    if (!conversa) throw erroHttp(404, "conversa não encontrada");
    if (conversa.encerrada) throw erroHttp(409, "a conversa foi encerrada; abra uma nova");
    const ct = await c.query<{ modo: Modo; ativa: boolean }>("SELECT modo, ativa FROM conta WHERE id = $1", [conversa.conta_id]);
    if (!ct.rows[0]?.ativa || ct.rows[0].modo === "desligado") throw erroHttp(409, "a conta está desligada");
    // Turno abandonado (worker offline) não prende a conversa para sempre.
    await c.query(
      `UPDATE mensagem SET turno = 'falhou', erro = 'sem resposta do agente', lease_ate = NULL
        WHERE conversa_id = $1 AND turno IN ('pendente', 'em_execucao')
          AND (criado_em < $2::timestamptz - make_interval(mins => ${CHAT_ABANDONO_MIN})
               OR (turno = 'em_execucao' AND lease_ate <= $2::timestamptz AND tentativas >= ${CHAT_MAX_TENTATIVAS}))`,
      [id, agora],
    );
    const vivo = await c.query("SELECT 1 FROM mensagem WHERE conversa_id = $1 AND turno IN ('pendente', 'em_execucao')", [id]);
    if (vivo.rowCount) throw erroHttp(409, "espere a resposta do agente antes de enviar outra mensagem");
    const total = await c.query<{ n: number }>("SELECT count(*)::int AS n FROM mensagem WHERE conversa_id = $1", [id]);
    if (total.rows[0]!.n >= CHAT_MAX_MENSAGENS) throw erroHttp(409, "conversa longa demais; encerre e comece outra");
    const hora = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mensagem m JOIN conversa cv ON cv.id = m.conversa_id
        WHERE cv.usuario_id = $1 AND m.papel = 'usuario' AND m.criado_em > $2::timestamptz - interval '1 hour'`,
      [usuarioId, agora],
    );
    if (hora.rows[0]!.n >= CHAT_MAX_POR_HORA) throw erroHttp(429, "muitas mensagens na última hora; tente mais tarde");
    const m = await c.query<{ id: string; criado_em: Date }>(
      "INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, 'usuario', $2, 'pendente') RETURNING id, criado_em", [id, t],
    );
    return { id: Number(m.rows[0]!.id), papel: "usuario" as const, texto: t, turno: "pendente" as const, pedidoPronto: null, criadaEm: m.rows[0]!.criado_em.toISOString() };
  });
}
