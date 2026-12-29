import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";
import { materializarOcorrencias } from "../src/agenda/ocorrencias.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  await materializarOcorrencias(new Date());
  cookie = await entrar(app);
});
const req = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const corpo = { nome: "Seco", descricao: "", motor: "carrossel", formato: "carrossel", instrucoesMd: "# Seco", contasPermitidas: null };
const idDe = async (nome: string) => (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = $1", [nome])).rows[0]!.id;

test("sem login: 401", async () => {
  assert.equal((await app.inject({ method: "GET", url: "/api/designs" })).statusCode, 401);
});

test("lista os semeados com os padrões; filtra por conta e formato", async () => {
  const r = (await req("GET", "/api/designs")).json();
  assert.equal(r.designs.length, 4);
  assert.ok(r.padroes.length >= 2);
  const reels = (await req("GET", "/api/designs?conta=outraconta&formato=reel")).json().designs;
  assert.deepEqual(reels.map((d: { nome: string }) => d.nome), ["Reel de teste"]);
});

test("cria, edita (miniatura volta a pendente) e arquiva", async () => {
  const c = await req("POST", "/api/designs", corpo);
  assert.equal(c.statusCode, 201);
  const id = c.json().design.id;
  await pool.query("UPDATE design SET miniatura_estado = 'pronta' WHERE id = $1", [id]);
  const e = await req("PUT", `/api/designs/${id}`, { ...corpo, nome: "Seco 2" });
  assert.equal(e.json().design.nome, "Seco 2");
  assert.equal(e.json().design.miniaturaEstado, "pendente");
  assert.equal((await req("DELETE", `/api/designs/${id}`)).statusCode, 200);
  assert.equal((await req("GET", "/api/designs")).json().designs.length, 4);
});

test("422 para corpo inválido; 404 para id que não existe", async () => {
  assert.equal((await req("POST", "/api/designs", { ...corpo, motor: "x" })).statusCode, 422);
  assert.equal((await req("PUT", "/api/designs/00000000-0000-4000-8000-000000000000", corpo)).statusCode, 404);
  assert.equal((await req("PUT", "/api/designs/nao-e-uuid", corpo)).statusCode, 404);
});

test("padrão da conta: troca; recusa formato errado e design de outra conta", async () => {
  const novo = (await req("POST", "/api/designs", corpo)).json().design.id;
  assert.equal((await req("PUT", "/api/contas/outraconta/design-padrao", { formato: "carrossel", designId: novo })).statusCode, 200);
  assert.equal((await req("PUT", "/api/contas/outraconta/design-padrao", { formato: "reel", designId: novo })).statusCode, 422);
  assert.equal((await req("PUT", "/api/contas/outraconta/design-padrao", { formato: "reel", designId: await idDe("Reel da loja") })).statusCode, 422);
});

test("slot aceita design compatível e volta ao padrão com null; recusa de outro formato", async () => {
  const slot = (await pool.query<{ id: string }>("SELECT id FROM slot WHERE conta_id = 'lojaexemplo' AND formato = 'reel' AND NOT avulso LIMIT 1")).rows[0]!.id;
  const info = await idDe("Reel da loja");
  assert.equal((await req("PUT", `/api/slots/${slot}/design`, { designId: info })).statusCode, 200);
  assert.equal((await pool.query("SELECT design_id FROM slot WHERE id = $1", [slot])).rows[0].design_id, info);
  assert.equal((await req("PUT", `/api/slots/${slot}/design`, { designId: null })).statusCode, 200);
  assert.equal((await pool.query("SELECT design_id FROM slot WHERE id = $1", [slot])).rows[0].design_id, null);
  assert.equal((await req("PUT", `/api/slots/${slot}/design`, { designId: await idDe("Carrossel da loja") })).statusCode, 422);
});

test("ocorrência aceita design", async () => {
  const oc = (await pool.query<{ id: string }>("SELECT o.id FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE s.conta_id = 'lojaexemplo' AND s.formato = 'reel' AND o.horario > now() LIMIT 1")).rows[0]!.id;
  const info = await idDe("Reel da loja");
  assert.equal((await req("PUT", `/api/ocorrencias/${oc}/design`, { designId: info })).statusCode, 200);
  assert.equal((await pool.query("SELECT design_id FROM ocorrencia WHERE id = $1", [oc])).rows[0].design_id, info);
});

test("avulsa grava design_id e recusa design de outra conta", async () => {
  const info = await idDe("Reel da loja");
  const horario = new Date(Date.now() + 5 * 3600_000).toISOString();
  const a = await req("POST", "/api/pedidos-avulsos", { contaId: "lojaexemplo", formato: "reel", horario, briefing: "tema de teste", chave: "chave-de-teste-1", designId: info });
  assert.equal(a.statusCode, 201);
  assert.equal((await pool.query("SELECT design_id FROM ocorrencia WHERE id = $1", [a.json().ocorrenciaId])).rows[0].design_id, info);
  const ruim = await req("POST", "/api/pedidos-avulsos", { contaId: "outraconta", formato: "reel", horario, briefing: "tema de teste", chave: "chave-de-teste-2", designId: info });
  assert.equal(ruim.statusCode, 422);
});

test("PUT recusa 409 tirar a conta de um design que é padrão dela; Reel e motor inválido dão 422", async () => {
  const id = await idDe("Carrossel editorial");
  const base = { ...corpo, nome: "Carrossel editorial" };
  const c = await req("PUT", `/api/designs/${id}`, { ...base, contasPermitidas: ["outra-conta"] });
  assert.equal(c.statusCode, 409);
  assert.match(c.json().error, /padrão/);
  assert.equal((await req("PUT", `/api/designs/${id}`, { ...base, formato: "reel" })).statusCode, 422);
  assert.equal((await req("PUT", `/api/designs/${id}`, { ...base, motor: "x" })).statusCode, 422);
  assert.equal((await req("PUT", `/api/designs/${id}`, { ...base, descricao: "ok" })).statusCode, 200);
});

test("avulsa com designId de 36 hífens: 422, não 500", async () => {
  const horario = new Date(Date.now() + 5 * 3600_000).toISOString();
  const r = await req("POST", "/api/pedidos-avulsos", { contaId: "lojaexemplo", formato: "reel", horario, briefing: "tema de teste", chave: "chave-de-teste-9", designId: "-".repeat(36) });
  assert.equal(r.statusCode, 422);
});
