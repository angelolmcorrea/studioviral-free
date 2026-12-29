import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoYoutube, semAvisoYoutube } from "./avisoYoutube.js";

test("lê o resultado da conexão do YouTube na URL", () => {
  assert.deepEqual(avisoYoutube("?youtube=ok"), { tom: "ok", texto: "YouTube conectado." });
  assert.equal(avisoYoutube("?youtube=recusado")?.tom, "erro");
  assert.equal(avisoYoutube("?youtube=erro")?.tom, "erro");
  assert.equal(avisoYoutube("?conta=x&youtube=expirado")?.tom, "erro");
  assert.equal(avisoYoutube("?youtube=outra"), null);
  assert.equal(avisoYoutube(""), null);
});

test("tira só o parâmetro youtube, mantendo os outros", () => {
  assert.equal(semAvisoYoutube("/contas", "?youtube=ok"), "/contas");
  assert.equal(semAvisoYoutube("/contas", "?conta=outraconta&youtube=erro"), "/contas?conta=outraconta");
});
