import { test } from "node:test";
import assert from "node:assert/strict";
import { proximoIndice, rotuloCurto } from "./menuModo.js";

test("rótulo curto: só o nome do modo", () => {
  assert.equal(rotuloCurto("veto"), "Veto");
  assert.equal(rotuloCurto("desligado"), "Desligado");
  assert.equal(rotuloCurto("aprovar"), "Aprovar");
});

test("setas dão a volta; Home e End vão às pontas", () => {
  assert.equal(proximoIndice(0, 4, "ArrowDown"), 1);
  assert.equal(proximoIndice(3, 4, "ArrowDown"), 0);
  assert.equal(proximoIndice(0, 4, "ArrowUp"), 3);
  assert.equal(proximoIndice(2, 4, "Home"), 0);
  assert.equal(proximoIndice(1, 4, "End"), 3);
  assert.equal(proximoIndice(0, 0, "ArrowDown"), -1);
});
