import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { tick } from "../src/relogio/tick.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear(); // lojaexemplo = ensaio, outraconta = direto
});

// Segunda 09/11/2026. Loja Exemplo Seg-0800 = 11:00Z (ensaio: pedido em 09:00Z, prazo 11:00Z).
test("o tick materializa, cria o pedido na hora certa e expira o que venceu", async () => {
  const r1 = await tick(new Date("2026-11-09T08:00:00Z"));
  assert.ok(r1.ocorrencias > 0);
  assert.equal(r1.pedidosCriados, 0);

  const r2 = await tick(new Date("2026-11-09T09:00:00Z"));
  assert.equal(r2.ocorrencias, 0);
  assert.equal(r2.pedidosCriados, 1);

  const r3 = await tick(new Date("2026-11-09T11:00:00Z"));
  assert.equal(r3.falhos, 1);
  const { rows } = await pool.query<{ estado: string; chave: string }>(
    "SELECT p.estado, s.chave FROM pedido p JOIN ocorrencia o ON o.id = p.ocorrencia_id JOIN slot s ON s.id = o.slot_id",
  );
  assert.deepEqual(rows, [{ estado: "falhou", chave: "Seg-0800" }]);
});
