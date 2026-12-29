import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

test("as tabelas e colunas de métricas existem", async () => {
  const t = await pool.query<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'");
  const nomes = t.rows.map((r) => r.t);
  for (const n of ["post_ig", "metrica_post", "metrica_conta_dia"]) assert.ok(nomes.includes(n), `falta a tabela ${n}`);
  const c = await pool.query<{ c: string }>(
    "SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'conta'",
  );
  const cols = c.rows.map((r) => r.c);
  for (const n of ["metricas_conta_dia", "metricas_conta_tentou_em", "metricas_posts_tentou_em"]) assert.ok(cols.includes(n), `falta conta.${n}`);
});

test("origem só aceita api ou agente; um retrato por post e dia", async () => {
  await assert.rejects(
    pool.query("INSERT INTO metrica_conta_dia (conta_id, dia, origem, coletado_em) VALUES ('outraconta', '2026-11-01', 'x', now())"),
    (e: { code?: string }) => e.code === "23514",
  );
  await pool.query(
    "INSERT INTO post_ig (media_id, conta_id, tipo, publicado_em) VALUES ('m1', 'outraconta', 'REELS', '2026-11-01T22:00:00Z')",
  );
  const retrato = () =>
    pool.query("INSERT INTO metrica_post (media_id, dia, alcance, origem, coletado_em) VALUES ('m1', '2026-11-02', 5, 'api', now())");
  await retrato();
  await assert.rejects(retrato(), (e: { code?: string }) => e.code === "23505");
});

test("resetar limpa as tabelas de métricas", async () => {
  await pool.query("INSERT INTO metrica_conta_dia (conta_id, dia, origem, coletado_em) VALUES ('outraconta', '2026-11-01', 'api', now())");
  await resetar();
  const r = await pool.query("SELECT 1 FROM metrica_conta_dia");
  assert.equal(r.rowCount, 0);
});
