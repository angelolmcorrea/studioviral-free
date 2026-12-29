import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  cookie = await entrar(app);
});
const req = (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const corpo = { nome: "Seco", descricao: "", motor: "carrossel", formato: "carrossel", instrucoesMd: "# Seco", contasPermitidas: null };

test("cores inválida: 422", async () => {
  assert.equal((await req("POST", "/api/designs", { ...corpo, cores: "x" })).statusCode, 422);
});
test("exige inválido ou repetido: 422", async () => {
  assert.equal((await req("POST", "/api/designs", { ...corpo, exige: ["banner"] })).statusCode, 422);
  assert.equal((await req("POST", "/api/designs", { ...corpo, exige: ["logo", "logo"] })).statusCode, 422);
  assert.equal((await req("POST", "/api/designs", { ...corpo, exige: "logo" })).statusCode, 422);
});
test("cria com contrato e lê de volta; padrão quando ausente", async () => {
  const c = await req("POST", "/api/designs", { ...corpo, cores: "so_destaque", exige: ["logo"] });
  assert.equal(c.statusCode, 201, c.body);
  const lista = (await req("GET", "/api/designs")).json().designs as Array<{ nome: string; cores: string; fontes: string; exige: string[] }>;
  const s = lista.find((d) => d.nome === "Seco")!;
  assert.deepEqual([s.cores, s.fontes, s.exige], ["so_destaque", "design", ["logo"]]);
  const p = await req("POST", "/api/designs", { ...corpo, nome: "Padrao" });
  assert.deepEqual([p.json().design.cores, p.json().design.fontes, p.json().design.exige], ["design", "design", []]);
});
