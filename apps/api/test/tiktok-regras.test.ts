import { test } from "node:test";
import assert from "node:assert/strict";
import { cortarLegenda, escolherPrivacidade, planejarPartes, TIKTOK_LEGENDA_MAX } from "../src/tiktok/regras.js";

test("planejarPartes: vídeo pequeno vai numa parte só com chunk = tamanho", () => {
  const r = planejarPartes(3_000_000);
  assert.equal(r.tamanhoParte, 3_000_000);
  assert.deepEqual(r.partes, [{ inicio: 0, fim: 2_999_999 }]);
});

test("planejarPartes: a última parte absorve o resto", () => {
  const MB = 1024 * 1024;
  const r = planejarPartes(25 * MB + 5, 10 * MB);
  assert.equal(r.tamanhoParte, 10 * MB);
  assert.deepEqual(r.partes, [
    { inicio: 0, fim: 10 * MB - 1 },
    { inicio: 10 * MB, fim: 25 * MB + 4 },
  ]);
});

test("planejarPartes: tamanho exato de uma parte", () => {
  const MB = 1024 * 1024;
  assert.deepEqual(planejarPartes(10 * MB, 10 * MB).partes, [{ inicio: 0, fim: 10 * MB - 1 }]);
});

test("cortarLegenda respeita o limite e marca o corte", () => {
  assert.equal(cortarLegenda("oi"), "oi");
  const longa = "a".repeat(TIKTOK_LEGENDA_MAX + 50);
  const c = cortarLegenda(longa);
  assert.equal(c.length, TIKTOK_LEGENDA_MAX);
  assert.ok(c.endsWith("…"));
});

test("escolherPrivacidade: usa a desejada se permitida, senão null", () => {
  assert.equal(escolherPrivacidade("SELF_ONLY", ["SELF_ONLY", "PUBLIC_TO_EVERYONE"]), "SELF_ONLY");
  assert.equal(escolherPrivacidade("PUBLIC_TO_EVERYONE", ["SELF_ONLY"]), null);
});
