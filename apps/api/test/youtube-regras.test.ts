import { test } from "node:test";
import assert from "node:assert/strict";
import {
  descricaoDaLegenda, diaPacifico, proximaParte, tituloDaLegenda, YT_DESCRICAO_MAX, YT_PARTE_BYTES, YT_TITULO_MAX,
} from "../src/youtube/regras.js";

test("título: primeira linha não vazia, sem < >, até 100 caracteres", () => {
  assert.equal(tituloDaLegenda("\n  Olá <mundo>  \nsegunda linha"), "Olá mundo");
  assert.equal(tituloDaLegenda("x".repeat(300)).length, YT_TITULO_MAX);
  assert.ok(tituloDaLegenda("x".repeat(300)).endsWith("…"));
  assert.equal(tituloDaLegenda(""), "Reel");
});

test("descrição: legenda inteira, sem < >, termina em #Shorts e cabe em 5000", () => {
  assert.equal(descricaoDaLegenda("Oi <b>"), "Oi b\n\n#Shorts");
  const d = descricaoDaLegenda("y".repeat(9000));
  assert.ok(d.length <= YT_DESCRICAO_MAX);
  assert.ok(d.endsWith("#Shorts"));
});

test("próxima parte: múltiplo de 256 KiB, a última leva o resto, retoma de onde parou", () => {
  assert.equal(YT_PARTE_BYTES % (256 * 1024), 0);
  const total = 20 * 1024 * 1024;
  assert.deepEqual(proximaParte(0, total), { inicio: 0, fim: YT_PARTE_BYTES - 1 });
  assert.deepEqual(proximaParte(16 * 1024 * 1024, total), { inicio: 16 * 1024 * 1024, fim: total - 1 });
  assert.deepEqual(proximaParte(0, 1000), { inicio: 0, fim: 999 });
});

test("dia da cota é o do Pacífico, não o de UTC", () => {
  assert.equal(diaPacifico(new Date("2026-11-26T05:00:00Z")), "2026-11-25"); // 21:00 de 25/11 em Los Angeles
  assert.equal(diaPacifico(new Date("2026-11-26T09:00:00Z")), "2026-11-26");
});

const SURROGATE_SOLTO = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

test("título: emoji na borda não deixa surrogate solto", () => {
  const t = tituloDaLegenda("a".repeat(98) + "😀" + "zzz");
  assert.ok(!SURROGATE_SOLTO.test(t));
  assert.ok(t.length <= YT_TITULO_MAX);
});

test("descrição: emoji na borda não deixa surrogate solto", () => {
  const d = descricaoDaLegenda("a".repeat(4990) + "😀😀😀");
  assert.ok(!SURROGATE_SOLTO.test(d));
  assert.ok(d.length <= YT_DESCRICAO_MAX);
  assert.ok(d.endsWith("#Shorts"));
});
