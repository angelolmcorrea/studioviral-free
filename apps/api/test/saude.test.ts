import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, pedidoPronto, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { registrarVoltaFalhou, registrarVoltaOk } from "../src/relogio/saude.js";
import { expirarPedidos } from "../src/relogio/pedidos.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

const contar = async (tipo: string): Promise<number> =>
  Number((await pool.query<{ n: string }>("SELECT count(*) AS n FROM evento WHERE tipo = $1", [tipo])).rows[0]!.n);

test("o pool tem statement_timeout e lock_timeout", async () => {
  assert.equal((await pool.query("SHOW statement_timeout")).rows[0].statement_timeout, "30s");
  assert.equal((await pool.query("SHOW lock_timeout")).rows[0].lock_timeout, "10s");
});

test("falhar duas vezes seguidas gera um só evento; voltar gera relogio_voltou", async () => {
  await registrarVoltaFalhou(new Date(), "Error: um");
  await registrarVoltaFalhou(new Date(), "Error: dois");
  assert.equal(await contar("relogio_falhou"), 1);
  const s = (await pool.query("SELECT falhando, ultimo_erro FROM relogio_sinal WHERE id = 1")).rows[0];
  assert.equal(s.falhando, true);
  assert.equal(s.ultimo_erro, "Error: dois");
  const ev = (await pool.query("SELECT nivel, mensagem FROM evento WHERE tipo = 'relogio_falhou'")).rows[0];
  assert.equal(ev.nivel, "erro");
  assert.equal(ev.mensagem, "O relógio falhou: Error: um");

  await registrarVoltaOk(new Date());
  assert.equal(await contar("relogio_voltou"), 1);
  assert.equal((await pool.query("SELECT falhando FROM relogio_sinal WHERE id = 1")).rows[0].falhando, false);

  await registrarVoltaOk(new Date());
  assert.equal(await contar("relogio_voltou"), 1);
});

test("erro longo é truncado em 2000 caracteres", async () => {
  await registrarVoltaFalhou(new Date(), "x".repeat(5000));
  assert.equal((await pool.query("SELECT length(ultimo_erro) AS n FROM relogio_sinal")).rows[0].n, 2000);
});

test("lock preso por outra conexão estoura o lock_timeout em vez de travar", { timeout: 20_000 }, async () => {
  // Pedido pendente com o prazo vencido: expirarPedidos precisa atualizá-lo.
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900", prazoEmMin: -5 });
  const cli = await pool.connect();
  try {
    await cli.query("BEGIN");
    await cli.query("SELECT id FROM pedido WHERE id = $1 FOR UPDATE", [pedidoId]);
    const t0 = Date.now();
    await assert.rejects(expirarPedidos(new Date()), (e: unknown) => (e as { code?: string }).code === "55P03"); // lock_not_available
    assert.ok(Date.now() - t0 < 14_000);
  } finally {
    await cli.query("ROLLBACK").catch(() => {});
    cli.release();
  }
});
