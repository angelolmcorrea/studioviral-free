import "./setup.js";
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db/pool.js";
import { encerrar, novoApp, resetar } from "./helpers.js";
import type { FastifyInstance } from "fastify";

let app: FastifyInstance;
before(async () => { app = await novoApp(); });
after(async () => { await resetar(); await encerrar(app); });

test("resetar() restaura todos os campos dos designs semeados e reinsere o ausente", async () => {
  await resetar();
  await pool.query(
    `UPDATE design SET descricao = 'ok', instrucoes_md = 'x', contas_permitidas = ARRAY['outraconta'], exige = '{logo}',
       arquivado = true, miniatura_estado = 'pronta', miniatura_motivo = 'm' WHERE nome = 'Reel da loja'`,
  );
  await pool.query("UPDATE design SET nome = 'Renomeado' WHERE nome = 'Carrossel da loja'");
  await pool.query("DELETE FROM design WHERE nome = 'Reel de teste'");
  await resetar();
  await resetar(); // idempotente
  const { rows } = await pool.query("SELECT * FROM design ORDER BY nome");
  assert.deepEqual(rows.map((r) => r.nome), ["Carrossel da loja", "Carrossel editorial", "Reel da loja", "Reel de teste"]);
  const reel = rows.find((r) => r.nome === "Reel da loja");
  assert.deepEqual([reel.descricao, reel.instrucoes_md, reel.exige, reel.arquivado, reel.miniatura_estado, reel.miniatura_motivo], ["", "", [], false, "pendente", null]);
  assert.deepEqual(reel.contas_permitidas, ["lojaexemplo"]);
});
