import { test } from "node:test";
import assert from "node:assert/strict";
import { instanteSP } from "../src/lib/datas.js";
import { criarLogDeErro, umaVolta, rodar } from "../src/loop/laco.js";
import type { Motor } from "../src/loop/executor.js";
import { PEDIDO, apiFalsa, arquivos, ok, semEspera } from "./fixtures.js";

const motorOk = (arqs: string[]): Motor => ({ gerar: async () => ({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }) });
const base = { log: () => undefined, esperar: semEspera };

test("fila vazia volta 'vazio'", async () => {
  const api = apiFalsa();
  const r = await umaVolta({ ...base, api, motor: motorOk([]), agora: () => instanteSP("2026-11-10", 8, 30) });
  assert.equal(r, "vazio");
  assert.equal(api.doMetodo("pegar").length, 1);
});

test("pedido pego vai para o motor e é concluído", async () => {
  const api = apiFalsa({ pegar: () => ok({ pedido: PEDIDO }) });
  const arqs = await arquivos(["a.png", "b.png"]);
  const r = await umaVolta({ ...base, api, motor: motorOk(arqs), agora: () => instanteSP("2026-11-10", 10, 30) });
  assert.equal(r, "concluido");
  assert.equal(api.doMetodo("concluir").length, 1);
});

test("sinal que rejeita (e log que lança) não derruba o rodar", { timeout: 5000 }, async () => {
  const api = apiFalsa({ sinal: () => { throw new Error("rede morta"); } });
  const parar = new AbortController();
  setTimeout(() => parar.abort(), 60);
  await rodar({
    api, motor: motorOk([]), log: () => { throw new Error("log quebrado"); }, agora: () => instanteSP("2026-11-10", 8, 30),
    versao: "t", parar: parar.signal, intervaloMs: 10, sinalMs: 10,
  });
  assert.ok(api.doMetodo("sinal").length >= 2);
});

test("log que lança dentro da volta não deixa o pedido órfão", async () => {
  const api = apiFalsa({ pegar: () => ok({ pedido: PEDIDO }) });
  const arqs = await arquivos(["a.png", "b.png"]);
  const r = await umaVolta({
    api, motor: motorOk(arqs), esperar: semEspera, agora: () => instanteSP("2026-11-10", 10, 30),
    log: () => { throw new Error("log quebrado"); },
  });
  assert.equal(r, "concluido");
  assert.equal(api.doMetodo("concluir").length, 1);
});

test("erro repetido do pegar: avisa na 1ª vez, quando muda e a cada 10 min, e quando volta", () => {
  const linhas: string[] = [];
  let t = 0;
  const e = criarLogDeErro((m) => linhas.push(m), () => t);
  e.erro("pegar falhou (recusado): token inválido");
  for (let i = 0; i < 39; i++) {
    t += 15_000;
    e.erro("pegar falhou (recusado): token inválido");
  }
  assert.deepEqual(linhas, ["pegar falhou (recusado): token inválido"]);
  t += 15_000; // 10 min depois do 1º aviso
  e.erro("pegar falhou (recusado): token inválido");
  assert.equal(linhas.at(-1), "pegar falhou (recusado): token inválido (repetiu 39 vez(es) desde o último aviso)");
  e.erro("pegar falhou (instavel): rede: fetch failed");
  assert.equal(linhas.at(-1), "pegar falhou (instavel): rede: fetch failed");
  e.ok();
  e.ok();
  assert.equal(linhas.at(-1), "voltou ao normal depois de: pegar falhou (instavel): rede: fetch failed");
  assert.equal(linhas.length, 4);
});

test("o laço não repete no log o mesmo erro do pegar a cada volta", async () => {
  const linhas: string[] = [];
  const parar = new AbortController();
  let voltas = 0;
  const api = apiFalsa({
    pegar: () => {
      if (++voltas >= 5) parar.abort();
      return { tipo: "recusado", status: 401, erro: "token inválido" };
    },
  });
  await rodar({
    ...base, log: (m) => linhas.push(m), api, motor: motorOk([]), agora: () => instanteSP("2026-11-10", 10, 30),
    versao: "t", parar: parar.signal, intervaloMs: 1,
  });
  assert.equal(voltas, 5);
  assert.equal(linhas.filter((l) => l.startsWith("pegar falhou")).length, 1);
});

test("rodar: sem pedido chama a faixa de miniatura; com pedido não chama", { timeout: 5000 }, async () => {
  for (const [pedido, esperado] of [[false, true], [true, false]] as const) {
    const api = apiFalsa(pedido ? { pegar: () => ok({ pedido: PEDIDO }) } : {});
    const arqs = await arquivos(["a.png", "b.png"]);
    const parar = new AbortController();
    let chamadas = 0;
    const miniaturas = async () => { chamadas++; parar.abort(); };
    await rodar({
      api, motor: pedido ? { gerar: async () => { parar.abort(); return { ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }; } } : motorOk([]),
      log: () => undefined, esperar: semEspera, agora: () => instanteSP("2026-11-10", 10, 30),
      versao: "t", parar: parar.signal, intervaloMs: 10, sinalMs: 60_000, miniaturas,
    });
    assert.equal(chamadas > 0, esperado, pedido ? "com pedido não chama" : "sem pedido chama");
  }
});

test("rodar: miniatura que lança não derruba o laço", { timeout: 5000 }, async () => {
  const api = apiFalsa();
  const parar = new AbortController();
  let n = 0;
  await rodar({
    api, motor: motorOk([]), log: () => undefined, esperar: semEspera, agora: () => instanteSP("2026-11-10", 10, 30),
    versao: "t", parar: parar.signal, intervaloMs: 5, sinalMs: 60_000,
    miniaturas: async () => { if (++n >= 2) parar.abort(); throw new Error("boom"); },
  });
  assert.ok(n >= 2);
});
