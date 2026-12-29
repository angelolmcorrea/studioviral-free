import { test } from "node:test";
import assert from "node:assert/strict";
import { mesmoDestino } from "./destino.js";

test("mesmo destino: caminho e consulta iguais", () => {
  assert.equal(mesmoDestino("/?conta=outraconta", { pathname: "/", search: "?conta=outraconta" }), true);
  assert.equal(mesmoDestino("/", { pathname: "/", search: "" }), true);
});

test("destino diferente: outra conta, outra tela ou outra consulta", () => {
  assert.equal(mesmoDestino("/?conta=outraconta", { pathname: "/", search: "?conta=lojaexemplo" }), false);
  assert.equal(mesmoDestino("/cronograma", { pathname: "/", search: "" }), false);
  assert.equal(mesmoDestino("/", { pathname: "/", search: "?conta=outraconta" }), false);
});
