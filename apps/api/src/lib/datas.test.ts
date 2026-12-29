import { test } from "node:test";
import assert from "node:assert/strict";
import { diaSP, horaSP, inicioDoDiaSP, lerDataIg, somarDias } from "./datas.js";

test("diaSP e horaSP usam o fuso de São Paulo", () => {
  const d = new Date("2026-11-10T02:30:00Z"); // 09/11 23:30 em SP
  assert.equal(diaSP(d), "2026-11-09");
  assert.equal(horaSP(d), 23);
  assert.equal(horaSP(new Date("2026-11-10T03:00:00Z")), 0);
});

test("inicioDoDiaSP é a meia-noite de São Paulo (UTC-3, sem horário de verão desde 2019)", () => {
  assert.equal(inicioDoDiaSP("2026-11-09").toISOString(), "2026-11-09T03:00:00.000Z");
});

test("somarDias atravessa mês e ano", () => {
  assert.equal(somarDias("2026-03-01", -1), "2026-02-28");
  assert.equal(somarDias("2026-12-31", 1), "2027-01-01");
  assert.equal(somarDias("2026-11-09", 0), "2026-11-09");
});

test("lerDataIg lê o formato da Meta (+0000) e devolve NaN para lixo", () => {
  assert.equal(lerDataIg("2026-11-09T02:00:00+0000"), Date.parse("2026-11-09T02:00:00Z"));
  assert.ok(Number.isNaN(lerDataIg("ontem")));
});
