import { test } from "node:test";
import assert from "node:assert/strict";
import { instanteSP, partesSP, prefixoArquivos, semanaIso } from "../src/lib/datas.js";

test("partesSP converte para o horário de São Paulo", () => {
  assert.deepEqual(partesSP(new Date("2026-11-10T15:00:00Z")), { data: "2026-11-10", diaSemana: 2, hora: 12, minuto: 0 });
});

test("partesSP vira o dia antes da meia-noite UTC", () => {
  assert.deepEqual(partesSP(new Date("2026-11-10T02:30:00Z")), { data: "2026-11-09", diaSemana: 1, hora: 23, minuto: 30 });
});

test("instanteSP monta o instante de uma hora de São Paulo", () => {
  assert.equal(instanteSP("2026-11-10", 12, 0).toISOString(), "2026-11-10T15:00:00.000Z");
  assert.equal(instanteSP("2026-11-10", 23, 30).toISOString(), "2026-11-11T02:30:00.000Z");
});

test("semanaIso segue a ISO 8601", () => {
  assert.equal(semanaIso("2026-11-09"), 46);
  assert.equal(semanaIso("2026-01-01"), 1);
  assert.equal(semanaIso("2025-12-29"), 1);
  assert.equal(semanaIso("2027-01-01"), 53);
});

test("prefixoArquivos usa data e hora de São Paulo, como o agente", () => {
  assert.equal(prefixoArquivos(new Date("2026-11-10T14:30:00Z")), "2026-11-10_11h30");
});
