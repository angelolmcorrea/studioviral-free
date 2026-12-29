import { test } from "node:test";
import assert from "node:assert/strict";
import { chaveDoSlot, situacaoToken } from "./contas.js";
import type { Conta } from "./tipos.js";

const conta = (o: Partial<Conta> = {}): Conta => ({
  id: "outraconta", nome: "Outra Conta", handle: "outraconta_1", cor: "#C8102E", modo: "direto", ativa: true,
  tokenEstado: "ok", tokenExpiraEm: null, ...o,
});
const agora = new Date("2026-11-11T12:00:00Z");

test("situação do token", () => {
  assert.deepEqual(situacaoToken(conta({ tokenEstado: "invalido" }), agora), { texto: "Token inválido", nivel: "erro" });
  assert.deepEqual(situacaoToken(conta({ tokenEstado: "ausente" }), agora), { texto: "Sem token", nivel: "erro" });
  assert.deepEqual(situacaoToken(conta(), agora), { texto: "Validade desconhecida", nivel: "alerta" });
  assert.deepEqual(situacaoToken(conta({ tokenExpiraEm: "2026-11-10T12:00:00Z" }), agora), { texto: "Token vencido", nivel: "erro" });
  assert.deepEqual(situacaoToken(conta({ tokenExpiraEm: "2026-11-21T13:00:00Z" }), agora), { texto: "Vence em 10 dias", nivel: "alerta" });
  assert.deepEqual(situacaoToken(conta({ tokenExpiraEm: "2026-12-31T12:00:00Z" }), agora), { texto: "Vence em 50 dias", nivel: "ok" });
});

test("chaveDoSlot igual à da API", () => {
  assert.equal(chaveDoSlot(3, "18:00"), "Qua-1800");
  assert.equal(chaveDoSlot(6, "07:05"), "Sab-0705");
});
