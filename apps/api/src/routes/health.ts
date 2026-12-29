import type { FastifyInstance } from "fastify";
import { pingDb, pool } from "../db/pool.js";
import { estadoProcesso, saudeDoRelogio, type SaudeRelogio } from "../lib/saude-relogio.js";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/health", async (_req, reply) => {
    const db = await pingDb();
    let relogio: SaudeRelogio | null = null;
    if (db) {
      const r = await pool
        .query<{ ultima_volta: Date | null }>("SELECT ultima_volta FROM relogio_sinal WHERE id = 1")
        .catch(() => null);
      relogio = saudeDoRelogio(Date.now(), r?.rows[0]?.ultima_volta ?? null, estadoProcesso.inicio);
    }
    const ok = db && relogio?.ok === true;
    return reply.code(ok ? 200 : 503).send({
      status: ok ? "ok" : "degradado",
      service: "studioviral-api",
      db: db ? "up" : "down",
      relogio,
    });
  });
}
