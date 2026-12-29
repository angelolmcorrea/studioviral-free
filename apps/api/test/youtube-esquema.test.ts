import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

test("conta nasce com YouTube ausente", async () => {
  const r = await pool.query<{ youtube_estado: string }>("SELECT youtube_estado FROM conta WHERE id = 'outraconta'");
  assert.equal(r.rows[0]!.youtube_estado, "ausente");
});

test("publicacao_youtube aceita só os estados previstos", async () => {
  await assert.rejects(
    pool.query("INSERT INTO publicacao_youtube (peca_id, conta_id, estado) VALUES (gen_random_uuid(), 'outraconta', 'xis')"),
  );
});

test("youtube_cota_dia guarda um dia por linha", async () => {
  await pool.query("INSERT INTO youtube_cota_dia (dia, unidades) VALUES ('2026-11-26', 1600)");
  await assert.rejects(pool.query("INSERT INTO youtube_cota_dia (dia, unidades) VALUES ('2026-11-26', 1)"));
});
