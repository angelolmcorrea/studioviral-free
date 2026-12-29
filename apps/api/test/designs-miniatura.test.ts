import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, resetar, semear, WORKER } from "./helpers.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});
const wreq = (method: "POST" | "PUT", url: string, payload?: object | Buffer, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...WORKER, ...headers }, ...(payload ? { payload } : {}) });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");

test("pegar entrega um design pendente e o marca como gerando; sem pendente: 204", async () => {
  const r = await wreq("POST", "/api/worker/miniaturas/pegar");
  assert.equal(r.statusCode, 200);
  const d = r.json().design;
  assert.ok(d.id && d.motor && d.formato);
  assert.equal((await pool.query("SELECT miniatura_estado FROM design WHERE id = $1", [d.id])).rows[0].miniatura_estado, "gerando");
  await pool.query("UPDATE design SET miniatura_estado = 'pronta'");
  assert.equal((await wreq("POST", "/api/worker/miniaturas/pegar")).statusCode, 204);
});

test("'gerando' parado há mais de 10 min volta a ser pegável", async () => {
  await pool.query("UPDATE design SET miniatura_estado = 'pronta'");
  await pool.query("UPDATE design SET miniatura_estado = 'gerando', miniatura_pedida_em = now() - interval '11 minutes' WHERE nome = 'Carrossel da loja'");
  assert.equal((await wreq("POST", "/api/worker/miniaturas/pegar")).statusCode, 200);
});

test("enviar grava o PNG e marca 'pronta'; falha marca 'falhou' com o motivo", async () => {
  const id = (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Carrossel da loja'")).rows[0]!.id;
  await pool.query("UPDATE design SET miniatura_estado = 'gerando' WHERE id = $1", [id]);
  assert.equal((await wreq("PUT", `/api/worker/designs/${id}/miniatura`, PNG, { "content-type": "image/png" })).statusCode, 200);
  assert.equal((await pool.query("SELECT miniatura_estado FROM design WHERE id = $1", [id])).rows[0].miniatura_estado, "pronta");
  await pool.query("UPDATE design SET miniatura_estado = 'gerando' WHERE id = $1", [id]);
  assert.equal((await wreq("POST", `/api/worker/designs/${id}/miniatura-falhou`, { erro: "chrome não abriu" })).statusCode, 200);
  assert.deepEqual((await pool.query("SELECT miniatura_estado, miniatura_motivo FROM design WHERE id = $1", [id])).rows[0], { miniatura_estado: "falhou", miniatura_motivo: "chrome não abriu" });
});

test("PNG acima de 2 MB é recusado; corpo que não é PNG também; sem token: 401", async () => {
  const id = (await pool.query<{ id: string }>("SELECT id FROM design LIMIT 1")).rows[0]!.id;
  const grande = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(2 * 1024 * 1024 + 1)]);
  assert.equal((await wreq("PUT", `/api/worker/designs/${id}/miniatura`, grande, { "content-type": "image/png" })).statusCode, 413);
  assert.equal((await wreq("PUT", `/api/worker/designs/${id}/miniatura`, Buffer.from("nao sou png"), { "content-type": "image/png" })).statusCode, 422);
  assert.equal((await app.inject({ method: "POST", url: "/api/worker/miniaturas/pegar" })).statusCode, 401);
});

test("PUT sem corpo ou com content-type errado não dá 500", async () => {
  const id = (await pool.query<{ id: string }>("SELECT id FROM design LIMIT 1")).rows[0]!.id;
  const a = await wreq("PUT", `/api/worker/designs/${id}/miniatura`);
  assert.ok(a.statusCode >= 400 && a.statusCode < 500, String(a.statusCode));
  const b = await wreq("PUT", `/api/worker/designs/${id}/miniatura`, { x: 1 });
  assert.ok(b.statusCode >= 400 && b.statusCode < 500, String(b.statusCode));
});

test("miniatura antiga depois de editar o design: 409 e o estado segue 'pendente'", async () => {
  const cookie = await entrar(app);
  const d = { id: (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Carrossel da loja'")).rows[0]!.id };
  await pool.query("UPDATE design SET miniatura_estado = 'gerando' WHERE id = $1", [d.id]);
  const row = (await pool.query("SELECT nome, descricao, motor, formato, instrucoes_md FROM design WHERE id = $1", [d.id])).rows[0];
  const corpo = { nome: row.nome, descricao: row.descricao ?? "", motor: row.motor, formato: row.formato, instrucoesMd: row.instrucoes_md, contasPermitidas: ["lojaexemplo"] };
  const e = await app.inject({ method: "PUT", url: `/api/designs/${d.id}`, headers: { cookie }, payload: corpo });
  assert.equal(e.statusCode, 200, e.body);
  assert.equal((await pool.query("SELECT miniatura_estado FROM design WHERE id = $1", [d.id])).rows[0].miniatura_estado, "pendente");
  assert.equal((await wreq("PUT", `/api/worker/designs/${d.id}/miniatura`, PNG, { "content-type": "image/png" })).statusCode, 409);
  assert.equal((await wreq("POST", `/api/worker/designs/${d.id}/miniatura-falhou`, { erro: "x" })).statusCode, 409);
  assert.equal((await pool.query("SELECT miniatura_estado FROM design WHERE id = $1", [d.id])).rows[0].miniatura_estado, "pendente");
});

test("GET da miniatura leva nosniff", async () => {
  const cookie = await entrar(app);
  const id = (await pool.query<{ id: string }>("SELECT id FROM design LIMIT 1")).rows[0]!.id;
  await pool.query("UPDATE design SET miniatura_estado = 'gerando' WHERE id = $1", [id]);
  await wreq("PUT", `/api/worker/designs/${id}/miniatura`, PNG, { "content-type": "image/png" });
  const r = await app.inject({ method: "GET", url: `/api/designs/${id}/miniatura`, headers: { cookie } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
});
