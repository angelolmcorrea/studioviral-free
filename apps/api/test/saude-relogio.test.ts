import { test } from "node:test";
import assert from "node:assert/strict";
import { saudeDoRelogio, LIMITE_RELOGIO_MS } from "../src/lib/saude-relogio.js";

const AGORA = Date.parse("2026-11-12T12:00:00Z");
const min = (n: number): number => n * 60_000;

test("volta de 2 min atrás está ok", () => {
  const s = saudeDoRelogio(AGORA, new Date(AGORA - min(2)), AGORA - min(60));
  assert.equal(s.ok, true);
  assert.equal(s.idadeSeg, 120);
  assert.equal(s.ultimaVolta, "2026-11-12T11:58:00.000Z");
});

test("volta de 6 min atrás reprova", () => {
  const s = saudeDoRelogio(AGORA, new Date(AGORA - min(6)), AGORA - min(60));
  assert.equal(s.ok, false);
  assert.equal(s.idadeSeg, 360);
});

test("limite exato de 5 min ainda passa", () => {
  assert.equal(saudeDoRelogio(AGORA, new Date(AGORA - LIMITE_RELOGIO_MS), AGORA - min(60)).ok, true);
});

test("sem nenhuma volta, o processo recém-subido tem tolerância", () => {
  const s = saudeDoRelogio(AGORA, null, AGORA - min(1));
  assert.equal(s.ok, true);
  assert.equal(s.ultimaVolta, null);
});

test("sem nenhuma volta e o processo no ar há 10 min reprova", () => {
  assert.equal(saudeDoRelogio(AGORA, null, AGORA - min(10)).ok, false);
});

test("volta velha de antes do restart não reprova: conta a partir do início do processo", () => {
  assert.equal(saudeDoRelogio(AGORA, new Date(AGORA - min(120)), AGORA - min(1)).ok, true);
});
