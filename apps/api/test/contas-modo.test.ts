import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, pedidoPronto, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear(); // Loja Exemplo em ensaio, Outra Conta em direto
  cookie = await entrar(app);
});

const mudar = (conta: string, modo: unknown) =>
  app.inject({ method: "PATCH", url: `/api/contas/${conta}`, headers: { cookie }, payload: { modo } });
const modoDe = async (conta: string) => (await pool.query<{ modo: string }>("SELECT modo FROM conta WHERE id = $1", [conta])).rows[0]!.modo;

test("Outra Conta: direto → veto não cancela pedidos", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Qua-1900" });
  const r = await mudar("outraconta", "veto");
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json(), { ok: true, cancelados: 0 });
  assert.equal(await modoDe("outraconta"), "veto");
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [pedidoId]);
  assert.equal(p.rows[0]!.estado, "pendente");
});

test("Outra Conta: ir para desligado cancela pendentes e falhos e registra evento", async () => {
  const a = await pedidoPronto({ chave: "Qua-1900" });
  const b = await pedidoPronto({ chave: "Qui-1900" });
  await pool.query("UPDATE pedido SET estado = 'falhou' WHERE id = $1", [b.pedidoId]);
  const r = await mudar("outraconta", "desligado");
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().cancelados, 2);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id IN ($1, $2)", [a.pedidoId, b.pedidoId]);
  assert.deepEqual(p.rows.map((x) => x.estado), ["cancelado", "cancelado"]);
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'conta_modo_alterado' AND conta_id = 'outraconta'");
  assert.equal(ev.rowCount, 1);
});

test("Outra Conta: direto → ensaio cancela pendentes", async () => {
  await pedidoPronto({ chave: "Qua-1900" });
  const r = await mudar("outraconta", "ensaio");
  assert.equal(r.json().cancelados, 1);
});

test("a conta em ensaio pode ir para direto e veto pelo painel", async () => {
  for (const modo of ["direto", "veto", "ensaio"]) {
    assert.equal((await mudar("lojaexemplo", modo)).statusCode, 200, modo);
    assert.equal(await modoDe("lojaexemplo"), modo);
  }
});

test("aprovar, modo inválido, conta inexistente e mesmo modo", async () => {
  assert.equal((await mudar("outraconta", "aprovar")).statusCode, 422);
  assert.equal((await mudar("outraconta", "qualquer")).statusCode, 422);
  assert.equal((await mudar("outraconta", 3)).statusCode, 422);
  assert.equal((await mudar("nao-existe", "veto")).statusCode, 404);
  const r = await mudar("outraconta", "direto");
  assert.deepEqual(r.json(), { ok: true, cancelados: 0 });
});

test("sem login: 401", async () => {
  const r = await app.inject({ method: "PATCH", url: "/api/contas/outraconta", payload: { modo: "veto" } });
  assert.equal(r.statusCode, 401);
});

test("desligar informa no evento os pedidos em geração, sem cancelá-los", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Qua-1900" });
  await pool.query("UPDATE pedido SET estado = 'em_execucao' WHERE id = $1", [pedidoId]);
  const r = await mudar("outraconta", "desligado");
  assert.equal(r.json().cancelados, 0);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [pedidoId]);
  assert.equal(p.rows[0]!.estado, "em_execucao");
  const ev = await pool.query<{ mensagem: string }>("SELECT mensagem FROM evento WHERE tipo = 'conta_modo_alterado' AND conta_id = 'outraconta'");
  assert.match(ev.rows[0]!.mensagem, /1 em geração continuam/);
});
