import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel } from "./helpers.js";
import { pool } from "../src/db/pool.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

test("metrica_youtube guarda um retrato por peça e dia e some com a peça", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await pool.query("INSERT INTO metrica_youtube (peca_id, dia, views, curtidas, comentarios, coletado_em) VALUES ($1, '2026-11-26', 10, 2, 1, now())", [pecaId]);
  await assert.rejects(
    pool.query("INSERT INTO metrica_youtube (peca_id, dia, views, coletado_em) VALUES ($1, '2026-11-26', 11, now())", [pecaId]),
    (e: { code?: string }) => e.code === "23505",
  );
  await pool.query("DELETE FROM peca WHERE id = $1", [pecaId]);
  assert.equal((await pool.query("SELECT 1 FROM metrica_youtube")).rowCount, 0);
  await app.close();
});

test("publicacao_youtube ganha metricas_tentou_em, vazia por padrão", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await pool.query("INSERT INTO publicacao_youtube (peca_id, conta_id, estado) VALUES ($1, 'outraconta', 'pendente')", [pecaId]);
  const r = await pool.query<{ metricas_tentou_em: Date | null }>("SELECT metricas_tentou_em FROM publicacao_youtube WHERE peca_id = $1", [pecaId]);
  assert.equal(r.rows[0]!.metricas_tentou_em, null);
  await app.close();
});
