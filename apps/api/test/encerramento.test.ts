import { test } from "node:test";
import assert from "node:assert/strict";
import { Rastreador, encerrarComCalma } from "../src/lib/encerramento.js";

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function deps(rastreador: Rastreador, timeoutMs: number, ordem: string[], falhaHttp = false) {
  return {
    parar: () => void ordem.push("parar"),
    fecharHttp: async () => {
      ordem.push("http");
      if (falhaHttp) throw new Error("http não fechou");
    },
    rastreador,
    fecharBanco: async () => void ordem.push("banco"),
    timeoutMs,
    log: (m: string) => void ordem.push(`log:${m.slice(0, 12)}`),
  };
}

test("sem tarefas: para, fecha o http, fecha o banco, código 0", async () => {
  const ordem: string[] = [];
  const codigo = await encerrarComCalma(deps(new Rastreador(), 1000, ordem));
  assert.equal(codigo, 0);
  assert.deepEqual(ordem, ["parar", "http", "banco"]);
});

test("espera a tarefa em curso antes de fechar o banco", async () => {
  const ordem: string[] = [];
  const r = new Rastreador();
  void r.rastrear(dormir(60).then(() => void ordem.push("tarefa")));
  const codigo = await encerrarComCalma(deps(r, 2000, ordem));
  assert.equal(codigo, 0);
  assert.deepEqual(ordem, ["parar", "tarefa", "http", "banco"]);
});

test("tarefa que passa do limite: avisa, fecha o banco mesmo assim e devolve código 1", async () => {
  const ordem: string[] = [];
  const r = new Rastreador();
  void r.rastrear(dormir(500));
  const codigo = await encerrarComCalma(deps(r, 50, ordem));
  assert.equal(codigo, 1);
  assert.deepEqual(ordem.filter((x) => !x.startsWith("log:")), ["parar", "http", "banco"]);
  const iLog = ordem.findIndex((x) => x.startsWith("log:"));
  assert.ok(iLog >= 0);
  assert.ok(iLog < ordem.indexOf("http"));
});

test("o http que falha ao fechar não impede de fechar o banco", async () => {
  const ordem: string[] = [];
  const codigo = await encerrarComCalma(deps(new Rastreador(), 1000, ordem, true));
  assert.equal(codigo, 0);
  assert.ok(ordem.includes("banco"));
});

test("tarefa que rejeita sai da lista e não trava o encerramento", async () => {
  const r = new Rastreador();
  void r.rastrear(Promise.reject(new Error("x"))).catch(() => {});
  assert.equal(await r.aguardar(500), true);
  assert.equal(r.pendentes, 0);
});

test("tarefa rastreada que cria outra: aguardar só resolve depois da segunda", async () => {
  const r = new Rastreador();
  const ordem: string[] = [];
  void r.rastrear(
    dormir(20).then(() => {
      void r.rastrear(dormir(60).then(() => void ordem.push("segunda")));
    }),
  );
  assert.equal(await r.aguardar(2000), true);
  assert.deepEqual(ordem, ["segunda"]);
  assert.equal(r.pendentes, 0);
});
