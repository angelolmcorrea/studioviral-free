import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { WORKER, encerrar, novoApp, pecaPronta, resetar, semear, vencer } from "./helpers.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

const historico = (q: string) => app.inject({ method: "GET", url: `/api/worker/historico${q}`, headers: WORKER });

test("histórico lista as peças da conta, mais recentes primeiro, com tema e slug do post", async () => {
  const a = await pecaPronta(app, "Ter-1200");
  await pecaPronta(app, "Qua-1800");
  await vencer(a.pecaId, 60 * 24); // a primeira fica um dia no passado
  const r = await historico("?conta=lojaexemplo&dias=60");
  assert.equal(r.statusCode, 200);
  const pecas = r.json().pecas as { horario: string; titulo: string; tema: string | null; slug: string | null; formato: string; estado: string }[];
  assert.equal(pecas.length, 2);
  assert.ok(new Date(pecas[0]!.horario) > new Date(pecas[1]!.horario));
  assert.equal(pecas[0]!.titulo, "Visita pediu o Wi-Fi?");
  assert.equal(pecas[0]!.tema, "wifi");
  assert.equal(pecas[0]!.slug, null);
  assert.equal(pecas[0]!.formato, "carrossel");
  assert.equal(pecas[0]!.estado, "ensaio");
});

test("histórico deixa de fora outra conta e peça mais antiga que a janela", async () => {
  const velha = await pecaPronta(app, "Ter-1200");
  await vencer(velha.pecaId, 61 * 24 * 60);
  await pecaPronta(app, "Ter-1900"); // Outra Conta
  const r = await historico("?conta=lojaexemplo&dias=60");
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().pecas, []);
  const outraconta = await historico("?conta=outraconta");
  assert.equal(outraconta.statusCode, 200);
  assert.equal(outraconta.json().pecas.length, 1);
});

test("histórico recusa conta ou dias inválidos e conta que não existe", async () => {
  for (const q of ["", "?conta=", "?conta=Corr%C3%AAa", "?conta=lojaexemplo&dias=0", "?conta=lojaexemplo&dias=121", "?conta=lojaexemplo&dias=abc"]) {
    assert.equal((await historico(q)).statusCode, 422, q);
  }
  assert.equal((await historico("?conta=nao-existe")).statusCode, 404);
});
