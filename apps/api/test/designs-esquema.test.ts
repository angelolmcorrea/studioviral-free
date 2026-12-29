import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

test("a semente tem os designs de teste e um padrão por conta e formato", async () => {
  const d = await pool.query<{ nome: string; contas_permitidas: string[] | null }>("SELECT nome, contas_permitidas FROM design ORDER BY nome");
  assert.deepEqual(d.rows.map((r) => r.nome), ["Carrossel da loja", "Carrossel editorial", "Reel da loja", "Reel de teste"]);
  assert.deepEqual(d.rows.find((r) => r.nome === "Reel da loja")!.contas_permitidas, ["lojaexemplo"]);
  const contas = (await pool.query("SELECT id FROM conta")).rowCount;
  assert.equal((await pool.query("SELECT 1 FROM conta_design_padrao")).rowCount, contas! * 2);
});

test("o banco só aceita o motor carrossel", async () => {
  await assert.rejects(pool.query("INSERT INTO design (nome, motor, formato) VALUES ('x', 'outro', 'carrossel')"), /design_motor_check/);
});

test("slot, ocorrência, pedido e peça têm design_id; pedido tem design_aviso", async () => {
  for (const [t, c] of [["slot", "design_id"], ["ocorrencia", "design_id"], ["pedido", "design_id"], ["pedido", "design_aviso"], ["peca", "design_id"]]) {
    assert.equal((await pool.query("SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2", [t, c])).rowCount, 1, `${t}.${c}`);
  }
});
