import { test } from "node:test";
import assert from "node:assert/strict";
import { contaEfetiva, hrefDe, lerRota } from "./rotas.js";

test("contaEfetiva: o Início sempre tem conta; as outras telas aceitam todas", () => {
  const contas = [{ id: "velha", ativa: false }, { id: "outraconta", ativa: true }, { id: "lojaexemplo", ativa: true }];
  const inicio = { tela: "inicio" } as const;
  const crono = { tela: "cronograma", mes: null } as const;
  assert.equal(contaEfetiva(inicio, null, contas), "outraconta");
  assert.equal(contaEfetiva(inicio, "inexistente", contas), "outraconta");
  assert.equal(contaEfetiva(inicio, "lojaexemplo", contas), "lojaexemplo");
  assert.equal(contaEfetiva(inicio, null, [{ id: "so", ativa: false }]), "so");
  assert.equal(contaEfetiva(inicio, null, []), null);
  assert.equal(contaEfetiva(crono, null, contas), null);
  assert.equal(contaEfetiva(crono, "inexistente", contas), null);
  assert.equal(contaEfetiva(crono, "outraconta", contas), "outraconta");
});

test("lê as rotas do painel e a conta da URL", () => {
  assert.deepEqual(lerRota("/", ""), { rota: { tela: "inicio", dia: null }, conta: null });
  assert.deepEqual(lerRota("/cronograma", "?conta=outraconta&mes=2026-12"), { rota: { tela: "cronograma", mes: "2026-12" }, conta: "outraconta" });
  assert.deepEqual(lerRota("/cronograma/", ""), { rota: { tela: "cronograma", mes: null }, conta: null });
  assert.deepEqual(
    lerRota("/peca/2ba31711-83b7-473a-b2ee-02ef22abcb3e", "?conta=lojaexemplo"),
    { rota: { tela: "peca", id: "2ba31711-83b7-473a-b2ee-02ef22abcb3e" }, conta: "lojaexemplo" },
  );
});

test("rota /designs", () => {
  assert.deepEqual(lerRota("/designs", ""), { rota: { tela: "designs" }, conta: null });
  assert.equal(hrefDe({ tela: "designs" }, null), "/designs");
});

test("valores inválidos não passam", () => {
  assert.deepEqual(lerRota("/cronograma", "?conta=OUTRA!&mes=2026-13"), { rota: { tela: "cronograma", mes: null }, conta: null });
  assert.deepEqual(lerRota("/peca/nao-e-uuid", ""), { rota: { tela: "nao-encontrada" }, conta: null });
  assert.deepEqual(lerRota("/qualquer", ""), { rota: { tela: "nao-encontrada" }, conta: null });
});

test("hrefDe monta a URL e preserva a conta", () => {
  assert.equal(hrefDe({ tela: "inicio" }, null), "/");
  assert.equal(hrefDe({ tela: "inicio" }, "outraconta"), "/?conta=outraconta");
  assert.equal(hrefDe({ tela: "cronograma", mes: "2026-12" }, "outraconta"), "/cronograma?conta=outraconta&mes=2026-12");
  assert.equal(hrefDe({ tela: "cronograma", mes: null }, null), "/cronograma");
  assert.equal(hrefDe({ tela: "peca", id: "abc" }, null), "/peca/abc");
});

test("rotas da 1e-2", () => {
  assert.deepEqual(lerRota("/analytics", "?conta=outraconta"), { rota: { tela: "analytics" }, conta: "outraconta" });
  assert.deepEqual(lerRota("/contas", ""), { rota: { tela: "contas" }, conta: null });
  assert.deepEqual(lerRota("/sistema/", ""), { rota: { tela: "sistema" }, conta: null });
  assert.equal(hrefDe({ tela: "analytics" }, "outraconta"), "/analytics?conta=outraconta");
  assert.equal(hrefDe({ tela: "contas" }, null), "/contas");
  assert.equal(hrefDe({ tela: "sistema" }, null), "/sistema");
});

test("usuarios e senha: leitura e href", () => {
  assert.deepEqual(lerRota("/usuarios", "?conta=outraconta"), { rota: { tela: "usuarios" }, conta: "outraconta" });
  assert.deepEqual(lerRota("/senha", ""), { rota: { tela: "senha" }, conta: null });
  assert.equal(hrefDe({ tela: "usuarios" }, "outraconta"), "/usuarios?conta=outraconta");
  assert.equal(hrefDe({ tela: "senha" }, "outraconta"), "/senha?conta=outraconta");
  assert.equal(hrefDe({ tela: "senha" }, null), "/senha");
});

test("o Início aceita ?dia=AAAA-MM-DD válido e ignora o inválido", () => {
  assert.deepEqual(lerRota("/", "?conta=lojaexemplo&dia=2030-03-05").rota, { tela: "inicio", dia: "2030-03-05" });
  assert.deepEqual(lerRota("/", "?dia=amanha").rota, { tela: "inicio", dia: null });
  assert.deepEqual(lerRota("/", "").rota, { tela: "inicio", dia: null });
});

test("hrefDe do Início leva conta e dia", () => {
  assert.equal(hrefDe({ tela: "inicio", dia: "2030-03-05" }, "lojaexemplo"), "/?conta=lojaexemplo&dia=2030-03-05");
  assert.equal(hrefDe({ tela: "inicio" }, "lojaexemplo"), "/?conta=lojaexemplo");
  assert.equal(hrefDe({ tela: "inicio" }, null), "/");
});
