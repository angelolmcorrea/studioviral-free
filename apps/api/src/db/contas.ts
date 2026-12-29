import { readFileSync } from "node:fs";
import { comTransacao, pool } from "./pool.js";
import { registrarEvento } from "./eventos.js";
import { erroHttp } from "../lib/erros.js";
import { garantirPadroes } from "./designs.js";

export type Modo = "ensaio" | "direto" | "veto" | "aprovar" | "desligado";
export const MODOS: readonly Modo[] = ["ensaio", "direto", "veto", "aprovar", "desligado"];
export type Formato = "carrossel" | "reel";

export interface SeedSlot { chave: string; diaSemana: number; hora: string; formato: Formato; pilar: string }
export interface SeedConta {
  id: string; nome: string; handle: string; igUserId: string | null; cor: string; modo: Modo; slots: SeedSlot[];
}
export interface Seed { contas: SeedConta[] }

export function lerSeed(caminho: string): Seed {
  const s = JSON.parse(readFileSync(caminho, "utf8")) as Seed;
  if (!s || !Array.isArray(s.contas)) throw new Error("seed sem lista de contas");
  for (const c of s.contas) {
    if (!/^[a-z0-9-]{2,30}$/.test(c.id)) throw new Error(`conta ${c.id}: id inválido`);
    if (!/^#[0-9A-Fa-f]{6}$/.test(c.cor)) throw new Error(`conta ${c.id}: cor inválida`);
    if (!MODOS.includes(c.modo)) throw new Error(`conta ${c.id}: modo inválido`);
    for (const sl of c.slots) {
      if (!Number.isInteger(sl.diaSemana) || sl.diaSemana < 0 || sl.diaSemana > 6) {
        throw new Error(`slot ${sl.chave}: diaSemana inválido`);
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(sl.hora)) throw new Error(`slot ${sl.chave}: hora inválida`);
      if (sl.formato !== "carrossel" && sl.formato !== "reel") throw new Error(`slot ${sl.chave}: formato inválido`);
      if (!sl.pilar.trim()) throw new Error(`slot ${sl.chave}: pilar vazio`);
    }
  }
  return s;
}

// Idempotente. O modo só é gravado na criação: depois quem manda é o painel.
export async function aplicarSeed(s: Seed): Promise<void> {
  await comTransacao(async (c) => {
    for (const conta of s.contas) {
      await c.query(
        `INSERT INTO conta (id, nome, handle, ig_user_id, cor, modo) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE
           SET nome = EXCLUDED.nome, handle = EXCLUDED.handle, ig_user_id = EXCLUDED.ig_user_id, cor = EXCLUDED.cor`,
        [conta.id, conta.nome, conta.handle, conta.igUserId, conta.cor, conta.modo],
      );
      await garantirPadroes(c, conta.id);
      for (const sl of conta.slots) {
        await c.query(
          `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (conta_id, chave) DO UPDATE
             SET dia_semana = EXCLUDED.dia_semana, hora = EXCLUDED.hora, formato = EXCLUDED.formato, pilar = EXCLUDED.pilar`,
          [conta.id, sl.chave, sl.diaSemana, sl.hora, sl.formato, sl.pilar],
        );
      }
    }
  });
}

export interface ContaResumo {
  id: string; nome: string; handle: string; cor: string; modo: Modo; ativa: boolean;
  tokenEstado: "ausente" | "ok" | "invalido"; tokenExpiraEm: Date | null;
  plataforma: "instagram" | "tiktok";
  tiktokEstado: "ausente" | "ok" | "invalido"; tiktokRefreshExpiraEm: Date | null;
  youtubeEstado: "ausente" | "ok" | "invalido"; youtubeCanalNome: string | null;
}

export async function listarContas(): Promise<ContaResumo[]> {
  const r = await pool.query<ContaResumo>(
    `SELECT id, nome, handle, cor, modo, ativa, token_estado AS "tokenEstado", token_expira_em AS "tokenExpiraEm",
            plataforma, tiktok_estado AS "tiktokEstado", tiktok_refresh_expira_em AS "tiktokRefreshExpiraEm",
            youtube_estado AS "youtubeEstado", youtube_canal_nome AS "youtubeCanalNome"
       FROM conta
      ORDER BY nome, id`,
  );
  return r.rows;
}

// Modos que o painel oferece; `aprovar` só a partir da fase 3.
export const MODOS_DA_TELA: readonly Modo[] = ["ensaio", "direto", "veto", "desligado"];

// Troca o modo. Ir para `desligado`, ou de direto/veto para ensaio, cancela pedidos pendentes e falhos
// (senão sai erro falso ou um pedido velho roda na conta parada).
export async function alterarModo(id: string, novo: string): Promise<{ cancelados: number }> {
  if (!MODOS_DA_TELA.includes(novo as Modo)) throw erroHttp(422, "modo inválido (ensaio, direto, veto ou desligado)");
  const modo = novo as Modo;
  return comTransacao(async (c) => {
    const r = await c.query<{ modo: Modo }>("SELECT modo FROM conta WHERE id = $1 FOR UPDATE", [id]);
    const atual = r.rows[0]?.modo;
    if (!atual) throw erroHttp(404, "conta não encontrada");
    if (atual === modo) return { cancelados: 0 };
    const cancela = modo === "desligado" || (modo === "ensaio" && (atual === "direto" || atual === "veto"));
    let cancelados = 0;
    if (cancela) {
      const p = await c.query(
        `UPDATE pedido p SET estado = 'cancelado', atualizado_em = now()
           FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
          WHERE p.ocorrencia_id = o.id AND s.conta_id = $1 AND p.estado IN ('pendente', 'falhou')`,
        [id],
      );
      cancelados = p.rowCount ?? 0;
    }
    // Pedido em geração não é cancelado (o worker já o pegou); só avisa no evento.
    let emGeracao = 0;
    if (modo === "desligado") {
      const g = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pedido p JOIN ocorrencia o ON o.id = p.ocorrencia_id JOIN slot s ON s.id = o.slot_id
          WHERE s.conta_id = $1 AND p.estado = 'em_execucao'`,
        [id],
      );
      emGeracao = g.rows[0]!.n;
    }
    await c.query("UPDATE conta SET modo = $2 WHERE id = $1", [id, modo]);
    await registrarEvento(
      { nivel: "info", tipo: "conta_modo_alterado", contaId: id, mensagem: `modo ${atual} → ${modo}${cancelados ? `; ${cancelados} pedido(s) cancelado(s)` : ""}${emGeracao ? `; ${emGeracao} em geração continuam` : ""}` },
      c,
    );
    return { cancelados };
  });
}
