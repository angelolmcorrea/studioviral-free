import { test } from "node:test";
import assert from "node:assert/strict";
import { criarLimitador } from "./rate-limit.js";

const JANELA = 15 * 60 * 1000;

test("limitador cheio expulsa a entrada mais antiga e nunca recusa por estar cheio", () => {
  const l = criarLimitador({ max: 5, janelaMs: JANELA, lockMs: JANELA });
  const t0 = 1_000_000_000;
  for (let i = 0; i < 5000; i++) assert.equal(l.reservar(`k${i}`, t0).permitido, true);
  assert.equal(l.tamanho(), 5000);
  assert.equal(l.reservar("nova", t0).permitido, true);
  assert.equal(l.tamanho(), 5000);
  // chave existente continua contando: k10 já tinha 1 tentativa; 5a trava depois de permitida, a 6a é recusada.
  for (let i = 0; i < 4; i++) assert.equal(l.reservar("k10", t0).permitido, true);
  assert.equal(l.reservar("k10", t0).permitido, false);
});
