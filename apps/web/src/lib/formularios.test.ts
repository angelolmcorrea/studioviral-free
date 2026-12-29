import { test } from "node:test";
import assert from "node:assert/strict";
import { gerarSenha, validarContaNova, validarLogin, validarSenhaNova, validarTokenForm } from "./formularios.js";

test("validarSenhaNova: 16 a 200, diferente da atual, e confirmação igual", () => {
  assert.match(validarSenhaNova("curta", "atual-qualquer-coisa", "curta")!, /16/);
  assert.match(validarSenhaNova("a".repeat(201), "x", "a".repeat(201))!, /200/);
  assert.match(validarSenhaNova("senha-nova-bem-comprida", "senha-nova-bem-comprida", "senha-nova-bem-comprida")!, /diferente/);
  assert.match(validarSenhaNova("senha-nova-bem-comprida", "atual", "outra-coisa-bem-comprida")!, /não conferem/);
  assert.equal(validarSenhaNova("senha-nova-bem-comprida", "atual", "senha-nova-bem-comprida"), null);
});

test("validarLogin: sem @, 3 a 40, minúsculo", () => {
  assert.match(validarLogin("a@b.com")!, /login/i);
  assert.match(validarLogin("ab")!, /login/i);
  assert.match(validarLogin("Maria")!, /login/i);
  assert.equal(validarLogin("maria.2"), null);
});

test("validarTokenForm: token de 20 a 512 sem espaço e dias de 1 a 60 (vazio = 60)", () => {
  assert.match(validarTokenForm("curto", "60").erro!, /token/i);
  assert.match(validarTokenForm("t".repeat(30), "0").erro!, /dias/i);
  assert.match(validarTokenForm("t".repeat(30), "61").erro!, /dias/i);
  assert.match(validarTokenForm("t".repeat(30), "1,5").erro!, /dias/i);
  assert.match(validarTokenForm(`${"t".repeat(15)} ${"t".repeat(15)}`, "60").erro!, /token/i);
  assert.deepEqual(validarTokenForm(`  ${"t".repeat(30)}  `, ""), { erro: null, token: "t".repeat(30), dias: 60 });
  assert.deepEqual(validarTokenForm("t".repeat(30), "49"), { erro: null, token: "t".repeat(30), dias: 49 });
});

test("validarContaNova: id, nome e cor", () => {
  assert.match(validarContaNova("A", "Minha Loja", "#112233")!, /id/i);
  assert.match(validarContaNova("minhaloja", "  ", "#112233")!, /nome/i);
  assert.match(validarContaNova("minhaloja", "Minha Loja", "azul")!, /cor/i);
  assert.equal(validarContaNova("minhaloja", "Minha Loja", "#1A2B3C"), null);
});

test("gerarSenha: 24 caracteres do alfabeto sem ambíguos, e não repete", () => {
  const a = gerarSenha();
  assert.equal(a.length, 24);
  assert.match(a, /^[A-HJ-NP-Za-km-z2-9]{24}$/);
  assert.notEqual(a, gerarSenha());
});

test("gerarSenha descarta bytes que enviesariam o sorteio", () => {
  // 56 símbolos: limite = 256 - (256 % 56) = 224; bytes >= 224 são descartados.
  // 255 % 56 = 31 ('f'): se não fosse descartado, a senha não começaria com 'A'.
  const entrada = new Uint8Array(48).fill(255);
  entrada.set(new Uint8Array(24), 24); // 24 zeros aceitos -> 'A'
  let chamadas = 0;
  const s = gerarSenha(() => {
    chamadas++;
    return chamadas === 1 ? entrada : new Uint8Array(48).fill(1);
  }, 24);
  assert.equal(s, "A".repeat(24));
  assert.equal(chamadas, 1);
});
