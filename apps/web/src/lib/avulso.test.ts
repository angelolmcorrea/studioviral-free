import { test } from "node:test";
import assert from "node:assert/strict";
import { chaveParaEnvio, novaChave, podeAgendarEm, validarAvulso } from "./avulso.js";
import type { Conta } from "./tipos.js";

const conta = (o: Partial<Conta> = {}): Conta => ({
  id: "lojaexemplo", nome: "Loja Exemplo", handle: "lojaexemplo", cor: "#000000", modo: "ensaio", ativa: true, tokenEstado: "ok", tokenExpiraEm: null, ...o,
});
// 2030-03-04 12:00 em São Paulo (UTC-3) = 15:00Z
const AGORA = new Date("2030-03-04T15:00:00Z");

test("podeAgendarEm: hoje e futuro sim; passado não", () => {
  assert.equal(podeAgendarEm("2030-03-04", "2030-03-04"), true);
  assert.equal(podeAgendarEm("2030-03-05", "2030-03-04"), true);
  assert.equal(podeAgendarEm("2030-03-03", "2030-03-04"), false);
});

test("validarAvulso aceita um pedido completo", () => {
  assert.equal(validarAvulso({ dia: "2030-03-05", hora: "10:00", briefing: "Golpe do boleto" }, conta(), AGORA), null);
});

test("validarAvulso recusa tema curto e hora vazia", () => {
  assert.match(validarAvulso({ dia: "2030-03-05", hora: "10:00", briefing: "ab" }, conta(), AGORA) ?? "", /tema/i);
  assert.match(validarAvulso({ dia: "2030-03-05", hora: "", briefing: "Golpe do boleto" }, conta(), AGORA) ?? "", /hora/i);
});

test("validarAvulso espelha o mínimo da API: 30 min no ensaio, 45 min quando publica", () => {
  // 12:20 SP = 20 min depois de agora (12:00 SP)
  assert.match(validarAvulso({ dia: "2030-03-04", hora: "12:20", briefing: "Golpe do boleto" }, conta(), AGORA) ?? "", /30 min/);
  // 12:40 SP = 40 min: passa no ensaio, não passa em direto
  assert.equal(validarAvulso({ dia: "2030-03-04", hora: "12:40", briefing: "Golpe do boleto" }, conta(), AGORA), null);
  assert.match(validarAvulso({ dia: "2030-03-04", hora: "12:40", briefing: "Golpe do boleto" }, conta({ modo: "direto" }), AGORA) ?? "", /45 min/);
});

test("validarAvulso recusa conta desligada", () => {
  assert.match(validarAvulso({ dia: "2030-03-05", hora: "10:00", briefing: "Golpe do boleto" }, conta({ modo: "desligado" }), AGORA) ?? "", /desligada/i);
});

test("novaChave tem de 8 a 64 caracteres seguros e muda a cada chamada", () => {
  const a = novaChave();
  const b = novaChave();
  assert.match(a, /^[A-Za-z0-9-]{8,64}$/);
  assert.notEqual(a, b);
});

test("chaveParaEnvio: primeira vez gera; mesmos dados reaproveitam; dado mudado troca a chave", () => {
  let n = 0;
  const gerar = () => `chave-${++n}`;
  const a = chaveParaEnvio(null, "x", gerar);
  assert.equal(a.chave, "chave-1");
  const b = chaveParaEnvio(a, "x", gerar);
  assert.equal(b.chave, "chave-1"); // reenvio idêntico (clique duplo, timeout)
  const c = chaveParaEnvio(b, "y", gerar);
  assert.equal(c.chave, "chave-2"); // mudou algo depois de tentar
  assert.equal(chaveParaEnvio(c, "y", gerar).chave, "chave-2");
});
