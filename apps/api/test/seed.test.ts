import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SEED, resetar } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { aplicarSeed, lerSeed, listarContas } from "../src/db/contas.js";

after(() => pool.end());
beforeEach(() => resetar());

test("o seed cria 2 contas e 12 slots, e aplicar de novo não duplica", async () => {
  await aplicarSeed(SEED);
  await aplicarSeed(SEED);
  const contas = await listarContas();
  assert.deepEqual(contas.map((c) => c.id), ["lojaexemplo", "outraconta"]);
  const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM slot");
  assert.equal(rows[0]!.n, 12);
});

test("reaplicar o seed não sobrescreve o modo escolhido no painel, mas atualiza o pilar", async () => {
  await aplicarSeed(SEED);
  await pool.query("UPDATE conta SET modo = 'direto' WHERE id = 'lojaexemplo'");
  const alterado = structuredClone(SEED);
  alterado.contas[0]!.slots[0]!.pilar = "Pilar novo";
  await aplicarSeed(alterado);
  const c = await pool.query<{ modo: string }>("SELECT modo FROM conta WHERE id = 'lojaexemplo'");
  assert.equal(c.rows[0]!.modo, "direto");
  const s = await pool.query<{ pilar: string }>("SELECT pilar FROM slot WHERE chave = 'Seg-0800'");
  assert.equal(s.rows[0]!.pilar, "Pilar novo");
});

test("lerSeed recusa hora inválida", () => {
  const ruim = structuredClone(SEED);
  ruim.contas[0]!.slots[0]!.hora = "8h";
  const arq = path.join(tmpdir(), `seed-ruim-${process.pid}.json`);
  writeFileSync(arq, JSON.stringify(ruim));
  assert.throws(() => lerSeed(arq), /hora inválida/);
});

test("o seed de fábrica é uma conta de exemplo em ensaio, só com carrossel", () => {
  const s = lerSeed(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "seed", "contas.json"));
  assert.equal(s.contas.length, 1);
  assert.equal(s.contas[0]!.modo, "ensaio");
  assert.equal(s.contas[0]!.igUserId, null);
  assert.ok(s.contas[0]!.slots.length > 0 && s.contas[0]!.slots.every((x) => x.formato === "carrossel"));
});
