import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirClique } from "./confirmacao.js";

test("arma, ignora o clique rápido e executa o segundo clique", () => {
  assert.equal(decidirClique(null, "vetar", 0, 1000), "armar");
  assert.equal(decidirClique("vetar", "vetar", 1000, 1300), "ignorar");
  assert.equal(decidirClique("vetar", "vetar", 1000, 1600), "executar");
  assert.equal(decidirClique("vetar", "publicarAgora", 1000, 5000), "armar");
});
