import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoTikTok, semAvisoTikTok } from "./avisoTikTok.js";

test("lê o resultado da conexão do TikTok na URL", () => {
  assert.deepEqual(avisoTikTok("?tiktok=ok"), { tom: "ok", texto: "TikTok conectado." });
  assert.equal(avisoTikTok("?tiktok=recusado")?.tom, "erro");
  assert.equal(avisoTikTok("?tiktok=erro")?.tom, "erro");
  assert.equal(avisoTikTok("?conta=x&tiktok=expirado")?.tom, "erro");
  assert.equal(avisoTikTok("?tiktok=outra"), null);
  assert.equal(avisoTikTok(""), null);
});

test("tira só o parâmetro tiktok, mantendo os outros", () => {
  assert.equal(semAvisoTikTok("/contas", "?tiktok=ok"), "/contas");
  assert.equal(semAvisoTikTok("/contas", "?conta=quartaconta&tiktok=erro"), "/contas?conta=quartaconta");
});
