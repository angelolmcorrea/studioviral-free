import { test } from "node:test";
import assert from "node:assert/strict";
import { feriado } from "./feriados.js";

test("feriados fixos", () => {
  assert.equal(feriado("2026-11-02"), "Finados");
  assert.equal(feriado("2026-11-15"), "Proclamação da República");
  assert.equal(feriado("2026-11-20"), "Consciência Negra");
  assert.equal(feriado("2026-12-25"), "Natal");
  assert.equal(feriado("2026-11-11"), null);
});

test("feriados móveis a partir da Páscoa (05/04/2026 e 28/03/2027)", () => {
  assert.equal(feriado("2026-02-16"), "Carnaval (ponto facultativo)");
  assert.equal(feriado("2026-02-17"), "Carnaval (ponto facultativo)");
  assert.equal(feriado("2026-04-03"), "Sexta-feira Santa");
  assert.equal(feriado("2026-06-04"), "Corpus Christi (ponto facultativo)");
  assert.equal(feriado("2027-03-26"), "Sexta-feira Santa");
});
