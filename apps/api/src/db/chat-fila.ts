import { comTransacao, pool } from "./pool.js";
import type { Modo } from "./contas.js";
import { CHAT_ABANDONO_MIN, CHAT_LEASE_S, CHAT_MAX_TENTATIVAS, CHAT_TEXTO_MAX, type PedidoPronto } from "./conversas.js";
import { conferirHorarioAvulso } from "./avulsos.js";

export interface TurnoParaWorker {
  id: number;
  tentativa: number;
  leaseAte: string;
  conta: { id: string; nome: string; handle: string; modo: Modo };
  agora: string; // ISO UTC; o worker converte para São Paulo
  ocupados: { horario: string; formato: string }[]; // vagas e peças dos próximos 14 dias
  historico: { papel: "usuario" | "agente"; texto: string }[]; // até este turno, no máximo as últimas 30
}

const TEXTO_AGENTE_MAX = 4000;

// Mais antigo primeiro. SKIP LOCKED: dois workers nunca pegam o mesmo turno. Lease vencido volta à fila
// enquanto sobrar tentativa.
export async function pegarTurno(agora: Date): Promise<TurnoParaWorker | null> {
  return comTransacao(async (c) => {
    // Turno abandonado (worker offline) já aparece como falhou no painel: não volta à fila.
    await c.query(
      `UPDATE mensagem SET turno = 'falhou', erro = 'sem resposta do agente', lease_ate = NULL
        WHERE papel = 'usuario' AND turno IN ('pendente', 'em_execucao')
          AND criado_em < $1::timestamptz - make_interval(mins => ${CHAT_ABANDONO_MIN})`,
      [agora],
    );
    const p = await c.query<{ id: string; conversa_id: string; tentativas: number; lease_ate: Date }>(
      `WITH proximo AS (
         SELECT m.id FROM mensagem m
           JOIN conversa cv ON cv.id = m.conversa_id
           JOIN conta ct ON ct.id = cv.conta_id
          WHERE m.papel = 'usuario'
            AND (m.turno = 'pendente' OR (m.turno = 'em_execucao' AND m.lease_ate <= $1::timestamptz AND m.tentativas < $3::int))
            AND m.criado_em >= $1::timestamptz - make_interval(mins => ${CHAT_ABANDONO_MIN})
            AND NOT cv.encerrada AND ct.ativa AND ct.modo <> 'desligado'
          ORDER BY m.id LIMIT 1
          FOR UPDATE OF m SKIP LOCKED
       )
       UPDATE mensagem m
          SET turno = 'em_execucao', tentativas = m.tentativas + 1,
              lease_ate = $1::timestamptz + make_interval(secs => $2::int)
         FROM proximo WHERE m.id = proximo.id
       RETURNING m.id, m.conversa_id, m.tentativas, m.lease_ate`,
      [agora, CHAT_LEASE_S, CHAT_MAX_TENTATIVAS],
    );
    const t = p.rows[0];
    if (!t) return null;
    const ct = await c.query<{ id: string; nome: string; handle: string; modo: Modo }>(
      "SELECT c.id, c.nome, c.handle, c.modo FROM conversa cv JOIN conta c ON c.id = cv.conta_id WHERE cv.id = $1", [t.conversa_id],
    );
    const hist = await c.query<{ papel: "usuario" | "agente"; texto: string }>(
      `SELECT papel, texto FROM (
         SELECT id, papel, texto FROM mensagem WHERE conversa_id = $1 AND id <= $2 ORDER BY id DESC LIMIT 30
       ) x ORDER BY id`,
      [t.conversa_id, t.id],
    );
    const oc = await c.query<{ horario: Date; formato: string }>(
      `SELECT o.horario, s.formato FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
        WHERE s.conta_id = $1 AND NOT o.pulada AND o.horario > $2::timestamptz AND o.horario <= $2::timestamptz + interval '14 days'
        ORDER BY o.horario`,
      [ct.rows[0]!.id, agora],
    );
    return {
      id: Number(t.id),
      tentativa: t.tentativas,
      leaseAte: t.lease_ate.toISOString(),
      conta: ct.rows[0]!,
      agora: agora.toISOString(),
      ocupados: oc.rows.map((o) => ({ horario: o.horario.toISOString(), formato: o.formato })),
      historico: hist.rows,
    };
  });
}

// Confere o bloco do agente. Inválido = null (a resposta de texto fica, sem cartão): o agente erra, o painel não quebra.
export async function lerPedidoPronto(
  b: unknown, modo: Modo, agora: Date, db: { query: typeof pool.query } = pool,
): Promise<PedidoPronto | null> {
  if (typeof b !== "object" || b === null) return null;
  const o = b as { formato?: unknown; dia?: unknown; hora?: unknown; tema?: unknown };
  if (o.formato !== "carrossel" && o.formato !== "reel") return null;
  if (typeof o.dia !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.dia)) return null;
  if (typeof o.hora !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.hora)) return null;
  if (typeof o.tema !== "string") return null;
  const tema = o.tema.trim();
  if (tema.length < 3 || tema.length > CHAT_TEXTO_MAX) return null;
  let t: Date;
  try {
    const r = await db.query<{ t: Date }>("SELECT (($1::date + $2::time) AT TIME ZONE 'America/Sao_Paulo') AS t", [o.dia, o.hora]);
    t = r.rows[0]!.t;
  } catch (e) {
    // Só data inexistente (classe 22, ex.: 2026-02-31); conexão, timeout etc. sobem.
    if (typeof (e as { code?: unknown }).code === "string" && (e as { code: string }).code.startsWith("22")) return null;
    throw e;
  }
  try {
    conferirHorarioAvulso(modo, t, agora);
  } catch {
    return null;
  }
  return { formato: o.formato, dia: o.dia, hora: o.hora, tema, horario: t.toISOString() };
}

// Grava a resposta do agente e fecha o turno. null = o turno não é mais desta tentativa (409 na rota).
export async function responderTurno(id: number, tentativa: number, texto: string, pedido: unknown, agora: Date): Promise<boolean> {
  const corpo = texto.trim().slice(0, TEXTO_AGENTE_MAX);
  return comTransacao(async (c) => {
    const r = await c.query<{ conversa_id: string; modo: Modo }>(
      `WITH alvo AS (
         UPDATE mensagem SET turno = 'respondido', lease_ate = NULL
          WHERE id = $1 AND turno = 'em_execucao' AND tentativas = $2
          RETURNING conversa_id
       )
       SELECT alvo.conversa_id, ct.modo FROM alvo
         JOIN conversa cv ON cv.id = alvo.conversa_id
         JOIN conta ct ON ct.id = cv.conta_id`,
      [id, tentativa],
    );
    const l = r.rows[0];
    if (!l) return false;
    const pronto = pedido === undefined || pedido === null ? null : await lerPedidoPronto(pedido, l.modo, agora, c);
    await c.query(
      "INSERT INTO mensagem (conversa_id, papel, texto, pedido_pronto) VALUES ($1, 'agente', $2, $3)",
      [l.conversa_id, corpo, pronto ? JSON.stringify(pronto) : null],
    );
    return true;
  });
}

// 1ª falha volta à fila; esgotadas as tentativas, o turno fica falhou. null = não é mais desta tentativa.
export async function falharTurno(id: number, tentativa: number, erro: string): Promise<"pendente" | "falhou" | null> {
  const r = await pool.query<{ turno: "pendente" | "falhou" }>(
    `UPDATE mensagem
        SET turno = CASE WHEN tentativas < $3::int THEN 'pendente' ELSE 'falhou' END, lease_ate = NULL, erro = left($4, 2000)
      WHERE id = $1 AND turno = 'em_execucao' AND tentativas = $2
      RETURNING turno`,
    [id, tentativa, CHAT_MAX_TENTATIVAS, erro],
  );
  return r.rows[0]?.turno ?? null;
}
