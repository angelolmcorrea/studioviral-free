import pg from "pg";
import { config } from "../config.js";
import { transacaoEm } from "./transacao.js";

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  connectionTimeoutMillis: 5000,
  // Uma transação esquecida aberta não pode travar o relógio para sempre.
  statement_timeout: 30_000,
  lock_timeout: 10_000,
});

// Sem ouvinte, uma conexão ociosa derrubada pelo servidor derruba o processo inteiro.
pool.on("error", (e) => console.error("pg pool:", e.message));

export async function pingDb(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

export function comTransacao<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return transacaoEm(pool, fn);
}

export function ehViolacaoUnica(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "23505";
}
