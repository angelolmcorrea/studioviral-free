import { test } from "node:test";
import assert from "node:assert/strict";
import { limparLegenda, preencherModelo } from "../src/motor/texto.js";

test("preencherModelo troca todas as ocorrências e recusa placeholder sem valor", () => {
  assert.equal(preencherModelo("{{A}} e {{A}} e {{B}}", { A: "1", B: "2" }), "1 e 1 e 2");
  assert.throws(() => preencherModelo("{{A}} {{FALTA}}", { A: "1" }), /\{\{FALTA\}\}/);
});

test("limparLegenda tira 'Fontes:' e corta no primeiro bloco --- NOME ---", () => {
  const bruta = "Primeira linha\r\n\r\nCorpo #ti\r\nFontes: gov.br\r\n--- PRODUÇÃO / POSTAGEM ---\r\nnota interna\r\n--- FONTES ---\r\nx";
  assert.equal(limparLegenda(bruta), "Primeira linha\n\nCorpo #ti");
});

test("limparLegenda mantém a legenda sem notas e só apara as pontas", () => {
  assert.equal(limparLegenda("  Oi\n- item com traço\n"), "Oi\n- item com traço");
});
