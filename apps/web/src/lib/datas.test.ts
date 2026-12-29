import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dataCurta, diaDaSemana, diaSP, gradeDoMes, horaSP, instanteSP, moverParaDia, rotuloMes, somarDias, somarMeses,
} from "./datas.js";

test("diaSP e horaSP leem o relógio de São Paulo, não o UTC", () => {
  const d = new Date("2026-11-12T02:30:00.000Z"); // 23:30 de 11/11 em SP
  assert.equal(diaSP(d), "2026-11-11");
  assert.equal(horaSP(d), "23:30");
});

test("instanteSP converte dia + hora de SP para o instante certo", () => {
  assert.equal(instanteSP("2026-11-11", "18:00").toISOString(), "2026-11-11T21:00:00.000Z");
  assert.equal(instanteSP("2026-11-11", "23:30").toISOString(), "2026-11-12T02:30:00.000Z");
});

test("moverParaDia troca o dia e mantém a hora de SP", () => {
  assert.equal(moverParaDia("2026-11-11T21:00:00.000Z", "2026-11-13"), "2026-11-13T21:00:00.000Z");
  // 23:30 de SP já é o dia seguinte em UTC: o dia de destino é o de SP.
  assert.equal(moverParaDia("2026-11-12T02:30:00.000Z", "2026-11-14"), "2026-11-15T02:30:00.000Z");
});

test("somarDias, diaDaSemana e somarMeses atravessam mês e ano", () => {
  assert.equal(somarDias("2026-11-30", 1), "2026-12-01");
  assert.equal(somarDias("2026-01-01", -1), "2025-12-31");
  assert.equal(diaDaSemana("2026-11-11"), 3); // quarta
  assert.equal(somarMeses("2026-11", 2), "2027-01");
  assert.equal(somarMeses("2026-01", -1), "2025-12");
});

test("gradeDoMes cobre o mês em semanas de domingo a sábado", () => {
  const nov = gradeDoMes("2026-11");
  assert.equal(nov.length, 5);
  assert.equal(nov[0]![0]!.dia, "2026-11-01");
  assert.equal(nov[4]![6]!.dia, "2026-12-05");
  assert.equal(nov[4]![1]!.doMes, true); // 30/11
  assert.equal(nov[4]![2]!.doMes, false); // 01/12
  const fev = gradeDoMes("2026-02"); // começa no domingo e tem 28 dias: 4 semanas exatas
  assert.equal(fev.length, 4);
  assert.equal(fev[3]![6]!.dia, "2026-02-28");
  const dez = gradeDoMes("2026-12"); // 01/12 é terça: a 1ª semana começa em 29/11
  assert.equal(dez[0]![0]!.dia, "2026-11-29");
  const ago = gradeDoMes("2026-08"); // 01/08 é sábado: 6 semanas, de 26/07 a 05/09
  assert.equal(ago.length, 6);
  assert.equal(ago[0]![0]!.dia, "2026-07-26");
  assert.equal(ago[0]![6]!.dia, "2026-08-01");
  assert.equal(ago[5]![6]!.dia, "2026-09-05");
});

test("rótulos em português", () => {
  assert.equal(rotuloMes("2026-11"), "Novembro 2026");
  assert.equal(dataCurta("2026-11-11T21:00:00.000Z"), "qua 11/11 18:00");
});
