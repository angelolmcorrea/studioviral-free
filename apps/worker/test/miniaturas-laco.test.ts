import { test } from "node:test";
import assert from "node:assert/strict";
import { umaVoltaMiniatura } from "../src/loop/miniaturas.js";
import { apiFalsa, ok } from "./fixtures.js";
import { criarLogDeErro } from "../src/loop/laco.js";

const design = { id: "e".repeat(8) + "-1111-4111-8111-111111111111", nome: "Seco", motor: "carrossel" as const, formato: "carrossel" as const, instrucoesMd: "" };
const PNG = Buffer.from("png");

test("sem pendente: não faz nada", async () => {
  const api = apiFalsa();
  assert.equal(await umaVoltaMiniatura({ api, gerar: async () => PNG, log: () => {} }), "vazio");
  assert.deepEqual(api.chamadas.map((c) => c.metodo), ["pegarMiniatura"]);
});

test("gera e envia o PNG", async () => {
  const api = apiFalsa({ pegarMiniatura: () => ok({ design }) });
  assert.equal(await umaVoltaMiniatura({ api, gerar: async () => PNG, log: () => {} }), "enviada");
  assert.deepEqual(api.doMetodo("enviarMiniatura")[0], [design.id, PNG]);
});

test("erro na geração vira falharMiniatura com o motivo, sem derrubar a volta", async () => {
  const api = apiFalsa({ pegarMiniatura: () => ok({ design }) });
  const r = await umaVoltaMiniatura({ api, gerar: async () => { throw new Error("chrome não abriu"); }, log: () => {} });
  assert.equal(r, "falhou");
  assert.deepEqual(api.doMetodo("falharMiniatura")[0], [design.id, "chrome não abriu"]);
});

test("409 no envio: miniatura obsoleta, descartada sem contar como falha", async () => {
  const api = apiFalsa({ pegarMiniatura: () => ok({ design }), enviarMiniatura: () => ({ tipo: "conflito", erro: "o design mudou" }) });
  assert.equal(await umaVoltaMiniatura({ api, gerar: async () => PNG, log: () => {} }), "descartada");
  assert.equal(api.doMetodo("falharMiniatura").length, 0);
});

test("falha ao pegar vira 'erro' sem gerar", async () => {
  let gerou = false;
  const api = apiFalsa({ pegarMiniatura: () => ({ tipo: "instavel", erro: "fora", rede: true }) });
  assert.equal(await umaVoltaMiniatura({ api, gerar: async () => { gerou = true; return PNG; }, log: () => {} }), "erro");
  assert.equal(gerou, false);
});

test("envio instável vira 'erro' e não chama falharMiniatura (o design volta sozinho após o lease)", async () => {
  const api = apiFalsa({ pegarMiniatura: () => ok({ design }), enviarMiniatura: () => ({ tipo: "instavel", erro: "x", rede: false }) });
  assert.equal(await umaVoltaMiniatura({ api, gerar: async () => PNG, log: () => {} }), "erro");
  assert.equal(api.doMetodo("falharMiniatura").length, 0);
});

test("parada pedida durante a geração: não chama falharMiniatura (o design volta para a fila)", async () => {
  const parar = new AbortController();
  const api = apiFalsa({ pegarMiniatura: () => ok({ design }) });
  const r = await umaVoltaMiniatura({
    api, parar: parar.signal, log: () => {},
    gerar: async () => { parar.abort(); throw new Error("abortado"); },
  });
  assert.equal(r, "erro");
  assert.equal(api.doMetodo("falharMiniatura").length, 0);
});

test("API fora em voltas seguidas: o log de 'pegar miniatura falhou' não se repete", async () => {
  const linhas: string[] = [];
  const log = (m: string) => linhas.push(m);
  const erros = criarLogDeErro(log);
  const api = apiFalsa({ pegarMiniatura: () => ({ tipo: "instavel", erro: "fora", rede: true }) });
  for (let i = 0; i < 3; i++) await umaVoltaMiniatura({ api, gerar: async () => PNG, log, erros });
  assert.equal(linhas.filter((l) => l.includes("pegar miniatura falhou")).length, 1);
});
