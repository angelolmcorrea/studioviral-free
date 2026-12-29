import type pg from "pg";
import { pool } from "./pool.js";

export type Nivel = "info" | "aviso" | "erro";

export interface NovoEvento {
  nivel: Nivel;
  tipo: string;
  mensagem: string;
  contaId?: string | null;
  pedidoId?: string | null;
  pecaId?: string | null;
}

const SQL = `INSERT INTO evento (nivel, tipo, mensagem, conta_id, pedido_id, peca_id) VALUES ($1, $2, $3, $4, $5, $6)`;

// Com cli, grava dentro da transação de quem chamou.
export async function registrarEvento(e: NovoEvento, cli?: pg.PoolClient): Promise<void> {
  const params = [e.nivel, e.tipo, e.mensagem.slice(0, 2000), e.contaId ?? null, e.pedidoId ?? null, e.pecaId ?? null];
  if (cli) await cli.query(SQL, params);
  else await pool.query(SQL, params);
}

export interface Evento {
  id: string; em: Date; nivel: Nivel; tipo: string; contaId: string | null;
  pedidoId: string | null; pecaId: string | null; mensagem: string;
}

export async function listarEventos(limite: number): Promise<Evento[]> {
  const r = await pool.query<Evento>(
    `SELECT id::text, em, nivel, tipo, conta_id AS "contaId", pedido_id AS "pedidoId", peca_id AS "pecaId", mensagem
       FROM evento ORDER BY em DESC, id DESC LIMIT $1`,
    [limite],
  );
  return r.rows;
}
