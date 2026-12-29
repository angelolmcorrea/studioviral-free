import { test } from "node:test";
import assert from "node:assert/strict";
import { erroDeConfig } from "../src/config-regras.js";

const base = { prod: true, publicBaseUrl: "https://studioviral.exemplo.com.br", healthcheckUrl: "" };

test("produção sem PUBLIC_BASE_URL é recusada", () => {
  assert.match(erroDeConfig({ ...base, publicBaseUrl: "" })!, /PUBLIC_BASE_URL/);
});

test("fora de produção PUBLIC_BASE_URL vazio é aceito", () => {
  assert.equal(erroDeConfig({ ...base, prod: false, publicBaseUrl: "" }), null);
});

test("produção com PUBLIC_BASE_URL e sem healthcheck é aceita", () => {
  assert.equal(erroDeConfig(base), null);
});

test("HEALTHCHECK_URL precisa ser https", () => {
  assert.match(erroDeConfig({ ...base, healthcheckUrl: "http://hc-ping.com/abc" })!, /HEALTHCHECK_URL/);
  assert.match(erroDeConfig({ ...base, healthcheckUrl: "hc-ping.com/abc" })!, /HEALTHCHECK_URL/);
  assert.equal(erroDeConfig({ ...base, healthcheckUrl: "https://hc-ping.com/abc-123" }), null);
});
