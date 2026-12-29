import "./web-env.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp } from "./helpers.js";

const app = await novoApp();
after(() => encerrar(app));

test("rota do painel devolve o index.html, sem cache, com noindex", async () => {
  for (const url of ["/", "/cronograma", "/peca/2ba31711-83b7-473a-b2ee-02ef22abcb3e", "/cronograma?conta=outraconta&mes=2026-11"]) {
    const r = await app.inject({ method: "GET", url });
    assert.equal(r.statusCode, 200, url);
    assert.match(r.body, /painel-de-teste/, url);
    assert.equal(r.headers["cache-control"], "no-cache", url);
    assert.equal(r.headers["x-robots-tag"], "noindex, nofollow", url);
  }
});

test("asset com hash sai com cache longo", async () => {
  const r = await app.inject({ method: "GET", url: "/assets/app-abc123.js" });
  assert.equal(r.statusCode, 200);
  assert.match(String(r.headers["content-type"]), /javascript/);
  assert.equal(r.headers["cache-control"], "public, max-age=31536000, immutable");
});

test("arquivo que não existe e rota /api desconhecida: 404 JSON, nunca o index", async () => {
  for (const url of ["/nao-existe.png", "/api/nao-existe", "/api/"]) {
    const r = await app.inject({ method: "GET", url });
    assert.equal(r.statusCode, 404, url);
    assert.deepEqual(r.json(), { error: "não encontrado" }, url);
  }
});

test("POST em rota do painel é 404, e a API continua protegida e com noindex", async () => {
  const p = await app.inject({ method: "POST", url: "/cronograma" });
  assert.equal(p.statusCode, 404);
  const r = await app.inject({ method: "GET", url: "/api/contas" });
  assert.equal(r.statusCode, 401);
  assert.equal(r.headers["x-robots-tag"], "noindex, nofollow");
});

test("dotfile no dist não é servido", async () => {
  const r = await app.inject({ method: "GET", url: "/.env" });
  assert.ok(r.statusCode === 403 || r.statusCode === 404, String(r.statusCode));
  assert.doesNotMatch(r.body, /SEGREDO/);
});

test("HEAD em rota do painel é 200", async () => {
  const r = await app.inject({ method: "HEAD", url: "/cronograma" });
  assert.equal(r.statusCode, 200);
});

test("só asset com hash é imutável; outros arquivos revalidam", async () => {
  const r = await app.inject({ method: "GET", url: "/robots.txt" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers["cache-control"], "no-cache");
});
