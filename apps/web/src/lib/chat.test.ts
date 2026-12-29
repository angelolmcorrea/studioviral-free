import { test } from "node:test";
import assert from "node:assert/strict";
import { aguardando, ESPERA_MAX_MS, intervaloConsultaMs, resumoDoPedido, turnoFalhou } from "./chat.js";
import type { MensagemChat, PedidoPronto } from "./tipos.js";

const msg = (o: Partial<MensagemChat>): MensagemChat => ({ id: 1, papel: "usuario", texto: "oi", turno: null, pedidoPronto: null, criadaEm: "2030-03-04T15:00:00Z", ...o });

test("aguardando: a última mensagem é do usuário com turno pendente ou em execução", () => {
  assert.equal(aguardando([]), false);
  assert.equal(aguardando([msg({ turno: "pendente" })]), true);
  assert.equal(aguardando([msg({ turno: "em_execucao" })]), true);
  assert.equal(aguardando([msg({ turno: "respondido" }), msg({ id: 2, papel: "agente" })]), false);
  assert.equal(aguardando([msg({ turno: "falhou" })]), false);
});

test("turnoFalhou: a última mensagem do usuário falhou e não há resposta depois", () => {
  assert.equal(turnoFalhou([msg({ turno: "falhou" })]), true);
  assert.equal(turnoFalhou([msg({ turno: "respondido" }), msg({ id: 2, papel: "agente" })]), false);
  assert.equal(turnoFalhou([]), false);
});

test("intervaloConsultaMs começa em 2 s e sobe até 5 s", () => {
  assert.equal(intervaloConsultaMs(0), 2000);
  assert.equal(intervaloConsultaMs(1), 2000);
  assert.ok(intervaloConsultaMs(5) > 2000);
  assert.equal(intervaloConsultaMs(100), 5000);
  assert.ok(ESPERA_MAX_MS >= 60_000 && ESPERA_MAX_MS <= 120_000);
});

test("resumoDoPedido: formato, dia da semana, data, hora e tema", () => {
  const p: PedidoPronto = { formato: "carrossel", dia: "2030-03-05", hora: "15:30", tema: "Golpe do falso boleto", horario: "2030-03-05T18:30:00.000Z" };
  assert.equal(resumoDoPedido(p), "Carrossel · ter 05/03 às 15:30 · Golpe do falso boleto");
});
