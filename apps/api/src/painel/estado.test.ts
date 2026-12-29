import { test } from "node:test";
import assert from "node:assert/strict";
import { estadoDaOcorrencia } from "./estado.js";

const agora = new Date("2026-11-09T12:00:00Z");
const futuro = new Date("2026-11-10T12:00:00Z");
const passado = new Date("2026-11-08T12:00:00Z");
const base = { horario: futuro, pulada: false, pecaEstado: null, pedidoEstado: null };

test("a peça manda quando existe", () => {
  assert.equal(estadoDaOcorrencia({ ...base, pecaEstado: "programada", pedidoEstado: "concluido" }, agora), "programada");
});

test("sem peça: pulada, gerando, falhou, perdida e vaga", () => {
  assert.equal(estadoDaOcorrencia({ ...base, pulada: true }, agora), "pulada");
  assert.equal(estadoDaOcorrencia({ ...base, pedidoEstado: "em_execucao" }, agora), "gerando");
  assert.equal(estadoDaOcorrencia({ ...base, pedidoEstado: "falhou" }, agora), "falhou");
  assert.equal(estadoDaOcorrencia({ ...base, horario: passado }, agora), "perdida");
  assert.equal(estadoDaOcorrencia({ ...base, pedidoEstado: "pendente" }, agora), "vaga");
  assert.equal(estadoDaOcorrencia(base, agora), "vaga");
});

test("a ordem é peça, pulada, gerando: pulada vence pedido em execução", () => {
  assert.equal(estadoDaOcorrencia({ ...base, pulada: true, pedidoEstado: "em_execucao" }, agora), "pulada");
  assert.equal(estadoDaOcorrencia({ ...base, pulada: true, pecaEstado: "vetada" }, agora), "vetada");
});
