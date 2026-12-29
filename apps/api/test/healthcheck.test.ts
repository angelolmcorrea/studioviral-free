import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { criarPing } from "../src/avisos/healthcheck.js";

const URL_SEGREDA = "https://hc-ping.com/11111111-2222-3333-4444-555555555555";

function silenciarErro(): { chamadas: string[]; restaurar: () => void } {
  const chamadas: string[] = [];
  const m = mock.method(console, "error", (...a: unknown[]) => void chamadas.push(a.map(String).join(" ")));
  return { chamadas, restaurar: () => m.mock.restore() };
}

test("com a URL, faz um GET nela com timeout", async () => {
  const vistas: { url: string; signal: unknown }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    vistas.push({ url, signal: init?.signal });
    return new Response("OK", { status: 200 });
  }) as unknown as typeof fetch;
  await criarPing(URL_SEGREDA, f)();
  assert.equal(vistas.length, 1);
  assert.equal(vistas[0]!.url, URL_SEGREDA);
  assert.ok(vistas[0]!.signal instanceof AbortSignal);
});

test("sem URL não chama nada", async () => {
  let n = 0;
  const f = (async () => void n++) as unknown as typeof fetch;
  await criarPing("", f)();
  assert.equal(n, 0);
});

test("resposta de erro não lança e o log não repete a URL", async () => {
  const s = silenciarErro();
  try {
    const f = (async () => new Response("no", { status: 502 })) as unknown as typeof fetch;
    await criarPing(URL_SEGREDA, f)();
    assert.equal(s.chamadas.length, 1);
    assert.match(s.chamadas[0]!, /502/);
    assert.ok(!s.chamadas[0]!.includes("11111111"));
  } finally {
    s.restaurar();
  }
});

test("rede caída não lança e o log não repete a URL", async () => {
  const s = silenciarErro();
  try {
    const f = (async () => {
      throw new Error(`fetch failed ${URL_SEGREDA}`);
    }) as unknown as typeof fetch;
    await criarPing(URL_SEGREDA, f)();
    assert.equal(s.chamadas.length, 1);
    assert.ok(!s.chamadas[0]!.includes("11111111"));
  } finally {
    s.restaurar();
  }
});
