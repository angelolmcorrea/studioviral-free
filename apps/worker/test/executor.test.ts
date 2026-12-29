import { test } from "node:test";
import assert from "node:assert/strict";
import { truncate } from "node:fs/promises";
import { executarPedido, type Motor, type ResultadoMotor } from "../src/loop/executor.js";
import { PEDIDO, apiFalsa, arquivos, ok, semEspera } from "./fixtures.js";

const motorQue = (r: ResultadoMotor): Motor => ({ gerar: async () => r });
const opcoes = { log: () => undefined, esperar: semEspera };

test("sucesso: sobe as mídias na ordem e conclui com o total", async () => {
  const api = apiFalsa();
  const arqs = await arquivos(["a_01.png", "a_02.png", "a_03.png"]);
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "Tema", legenda: "Legenda", post: { tema: "Tema" }, arquivos: arqs }), PEDIDO, opcoes);
  assert.equal(r, "concluido");
  assert.deepEqual(
    api.doMetodo("subirMidia").map((a) => [a[2], a[3], a[4]]),
    [[1, arqs[0], "image/png"], [2, arqs[1], "image/png"], [3, arqs[2], "image/png"]],
  );
  const [id, tentativa, dados] = api.doMetodo("concluir")[0]!;
  assert.equal(id, PEDIDO.id);
  assert.equal(tentativa, 1);
  assert.deepEqual(dados, { titulo: "Tema", legenda: "Legenda", post: { tema: "Tema" }, midias: 3 });
  assert.equal(api.doMetodo("falhar").length, 0);
});

test("motor que falha de vez avisa a API com definitivo", async () => {
  const api = apiFalsa();
  const r = await executarPedido(api, motorQue({ ok: false, erro: "limite de uso", definitivo: true }), PEDIDO, opcoes);
  assert.equal(r, "falhou");
  assert.deepEqual(api.doMetodo("falhar"), [[PEDIDO.id, 1, "limite de uso", true]]);
  assert.equal(api.doMetodo("subirMidia").length, 0);
});

test("renovar com 409 aborta o motor e descarta, sem falhar nem concluir", { timeout: 5000 }, async () => {
  const api = apiFalsa({ renovar: () => ({ tipo: "conflito", erro: "outra tentativa" }) });
  const motor: Motor = {
    gerar: (_p, ctx) => new Promise((_ok, erro) => ctx.signal.addEventListener("abort", () => erro(new Error("abortado")))),
  };
  const r = await executarPedido(api, motor, PEDIDO, { ...opcoes, renovarCadaMs: 10 });
  assert.equal(r, "descartado");
  assert.equal(api.doMetodo("falhar").length, 0);
  assert.equal(api.doMetodo("concluir").length, 0);
});

test("upload que cai na rede não é repetido: falha o pedido", async () => {
  const api = apiFalsa({ subirMidia: () => ({ tipo: "instavel", erro: "rede: ECONNRESET", rede: true }) });
  const arqs = await arquivos(["r.mp4"]);
  const pedido = { ...PEDIDO, slot: { ...PEDIDO.slot, formato: "reel" as const } };
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), pedido, opcoes);
  assert.equal(r, "falhou");
  assert.equal(api.doMetodo("subirMidia").length, 1);
  assert.match(String(api.doMetodo("falhar")[0]![2]), /caiu/);
  assert.equal(api.doMetodo("falhar")[0]![3], false);
});

// Espera falsa que soma o tempo "esperado".
function relogio() {
  const r = { total: 0, esperar: async (ms: number): Promise<void> => { r.total += ms; }, agora: () => r.total };
  return r;
}

test("upload com 5xx é repetido por até 10 min de espera e depois falha", async () => {
  const api = apiFalsa({ subirMidia: () => ({ tipo: "instavel", erro: "HTTP 502: bad gateway", rede: false }) });
  const arqs = await arquivos(["a.png", "b.png"]);
  const rel = relogio();
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, { log: () => undefined, esperar: rel.esperar, agora: rel.agora });
  assert.equal(r, "falhou");
  // 2+5+10+20 s e depois 30 s fixos até passar de 10 min: 23 esperas, 24 tentativas.
  assert.equal(api.doMetodo("subirMidia").length, 24);
  assert.ok(rel.total >= 600_000 && rel.total < 630_000, `espera somada ${rel.total}`);
});

test("concluir sempre instável: para depois de 10 min de espera e devolve incerto", async () => {
  const api = apiFalsa({ concluir: () => ({ tipo: "instavel", erro: "rede: timeout", rede: true }) });
  const arqs = await arquivos(["a.png", "b.png"]);
  const rel = relogio();
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, { log: () => undefined, esperar: rel.esperar, agora: rel.agora });
  assert.equal(r, "incerto");
  assert.equal(api.doMetodo("concluir").length, 24);
  assert.ok(rel.total >= 600_000 && rel.total < 630_000, `espera somada ${rel.total}`);
  assert.equal(api.doMetodo("falhar").length, 0);
});

test("falhar sempre instável: para depois de 10 min e devolve incerto", async () => {
  const api = apiFalsa({ falhar: () => ({ tipo: "instavel", erro: "HTTP 503: x", rede: false }) });
  const rel = relogio();
  const r = await executarPedido(api, motorQue({ ok: false, erro: "x", definitivo: false }), PEDIDO, { log: () => undefined, esperar: rel.esperar, agora: rel.agora });
  assert.equal(r, "incerto");
  assert.equal(api.doMetodo("falhar").length, 24);
  assert.ok(rel.total >= 600_000 && rel.total < 630_000, `espera somada ${rel.total}`);
});

test("exceção depois do motor (arquivo inexistente) vira falha, não escapa", async () => {
  const api = apiFalsa();
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: ["C:/nao/existe/x.png"] }), PEDIDO, opcoes);
  assert.equal(r, "falhou");
  assert.match(String(api.doMetodo("falhar")[0]![2]), /^erro no executor: /);
  assert.equal(api.doMetodo("falhar")[0]![3], false);
});

test("renovar que rejeita não derruba o executor", async () => {
  const api = apiFalsa({ renovar: () => { throw new Error("boom"); } });
  const arqs = await arquivos(["a.png", "b.png"]);
  const motor: Motor = {
    gerar: async () => {
      await new Promise((ok) => setTimeout(ok, 60));
      return { ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs };
    },
  };
  const r = await executarPedido(api, motor, PEDIDO, { log: () => { throw new Error("log quebrado"); }, esperar: semEspera, renovarCadaMs: 5 });
  assert.equal(r, "concluido");
  assert.ok(api.doMetodo("renovar").length >= 1);
});

test("renovar 409 não loga depois de encerrado nem renova de novo", async () => {
  const api = apiFalsa({ renovar: () => ({ tipo: "conflito", erro: "x" }) });
  const motor: Motor = {
    gerar: (_p, ctx) => new Promise((_ok, erro) => ctx.signal.addEventListener("abort", () => erro(new Error("abortado")))),
  };
  await executarPedido(api, motor, PEDIDO, { ...opcoes, renovarCadaMs: 5 });
  await new Promise((ok) => setTimeout(ok, 40));
  assert.equal(api.doMetodo("renovar").length, 1);
});

test("concluir instável e depois 422: incerto, sem falhar (a 1ª pode ter sido aplicada)", async () => {
  let n = 0;
  const api = apiFalsa({
    concluir: () => (++n === 1 ? { tipo: "instavel", erro: "rede: timeout", rede: true } : { tipo: "recusado", status: 422, erro: "já concluído" }),
  });
  const arqs = await arquivos(["a.png", "b.png"]);
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, opcoes);
  assert.equal(r, "incerto");
  assert.equal(api.doMetodo("falhar").length, 0);
});

test("concluir 409 'já tem peça' falha o pedido como definitivo e descarta", async () => {
  const api = apiFalsa({ concluir: () => ({ tipo: "conflito", erro: "a ocorrência já tem peça" }) });
  const arqs = await arquivos(["a.png", "b.png"]);
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, opcoes);
  assert.equal(r, "descartado");
  const f = api.doMetodo("falhar");
  assert.equal(f.length, 1);
  assert.match(String(f[0]![2]), /recusou a conclusão \(409: a ocorrência já tem peça\)/);
  assert.equal(f[0]![3], true);
});

test("concluir 409 de ocorrência pulada ou de outra tentativa só descarta", async () => {
  for (const erro of ["a ocorrência foi pulada", "pedido não está em execução nesta tentativa"]) {
    const api = apiFalsa({ concluir: () => ({ tipo: "conflito", erro }) });
    const arqs = await arquivos(["a.png", "b.png"]);
    const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, opcoes);
    assert.equal(r, "descartado");
    assert.equal(api.doMetodo("falhar").length, 0, erro);
  }
});

// concluir lento e instável na 1ª; o renovar leva 409 enquanto ele está em voo (a 1ª conclusão pode ter sido aplicada).
function concluirComRenovar409(depois: (n: number) => any) {
  let n = 0;
  let concluirIniciou = false;
  return apiFalsa({
    // o 409 só liga depois de o 1º concluir começar
    renovar: () => (concluirIniciou ? { tipo: "conflito", erro: "x" } : ok({ leaseAte: "2026-11-10T13:30:00.000Z" })),
    concluir: async () => {
      n++;
      concluirIniciou = true;
      if (n === 1) {
        await new Promise((ok) => setTimeout(ok, 40));
        return { tipo: "instavel", erro: "rede: timeout", rede: true };
      }
      return depois(n);
    },
  });
}
const lento = { log: () => undefined, esperar: semEspera, renovarCadaMs: 10 };

test("renovar 409 durante o concluir: mais uma chamada; ok vira concluido", async () => {
  const api = concluirComRenovar409(() => ok({ pecaId: "p", estado: "ensaio" }));
  const arqs = await arquivos(["a.png", "b.png"]);
  const motor: Motor = { gerar: async () => ({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }) };
  const r = await executarPedido(api, motor, PEDIDO, lento);
  assert.equal(r, "concluido");
  assert.equal(api.doMetodo("concluir").length, 2);
});

test("renovar 409 durante o concluir: a chamada extra com 409 descarta sem falhar", async () => {
  const api = concluirComRenovar409(() => ({ tipo: "conflito", erro: "a ocorrência já tem peça" }));
  const arqs = await arquivos(["a.png", "b.png"]);
  const motor: Motor = { gerar: async () => ({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }) };
  const r = await executarPedido(api, motor, PEDIDO, lento);
  assert.equal(r, "descartado");
  assert.equal(api.doMetodo("falhar").length, 0);
});

test("renovar 409 durante o concluir: se a chamada extra também falha, incerto", async () => {
  const api = concluirComRenovar409(() => ({ tipo: "instavel", erro: "x", rede: true }));
  const arqs = await arquivos(["a.png", "b.png"]);
  const motor: Motor = { gerar: async () => ({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }) };
  const r = await executarPedido(api, motor, PEDIDO, lento);
  assert.equal(r, "incerto");
  assert.equal(api.doMetodo("concluir").length, 2);
  assert.equal(api.doMetodo("falhar").length, 0);
});

test("o teto de 10 min vale pelo relógio, não só pela soma das esperas", async () => {
  const api = apiFalsa({ concluir: () => ({ tipo: "instavel", erro: "x", rede: true }) });
  const arqs = await arquivos(["a.png", "b.png"]);
  let t = 0;
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, {
    log: () => undefined,
    esperar: async () => { t += 100_000; }, // cada espera custa 100 s de relógio (chamadas lentas)
    agora: () => t,
  });
  assert.equal(r, "incerto");
  assert.ok(api.doMetodo("concluir").length <= 7, `chamadas ${api.doMetodo("concluir").length}`);
});

test("upload 409 só descarta, sem falhar", async () => {
  const api = apiFalsa({ subirMidia: () => ({ tipo: "conflito", erro: "x" }) });
  const arqs = await arquivos(["a.png", "b.png"]);
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, opcoes);
  assert.equal(r, "descartado");
  assert.equal(api.doMetodo("falhar").length, 0);
});

test("concluir sem resposta é repetido (é idempotente) até dar certo", async () => {
  let n = 0;
  const api = apiFalsa({
    concluir: () => (++n < 3 ? { tipo: "instavel", erro: "rede: timeout", rede: true } : ok({ pecaId: "p9", estado: "ensaio" })),
  });
  const arqs = await arquivos(["a.png", "b.png"]);
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, opcoes);
  assert.equal(r, "concluido");
  assert.equal(api.doMetodo("concluir").length, 3);
});

test("concluir recusado (422) vira falha do pedido", async () => {
  const api = apiFalsa({ concluir: () => ({ tipo: "recusado", status: 422, erro: "carrossel precisa de 2 a 10 imagens" }) });
  const arqs = await arquivos(["a.png"]);
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: arqs }), PEDIDO, opcoes);
  assert.equal(r, "falhou");
  assert.match(String(api.doMetodo("falhar")[0]![2]), /recusou a conclusão.*422/);
});

test("arquivo acima do limite falha antes de subir", async () => {
  const [grande] = await arquivos(["grande.png"]);
  await truncate(grande!, 31 * 1024 * 1024);
  const api = apiFalsa();
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "t", legenda: "l", post: {}, arquivos: [grande!] }), PEDIDO, opcoes);
  assert.equal(r, "falhou");
  assert.equal(api.doMetodo("subirMidia").length, 0);
  assert.match(String(api.doMetodo("falhar")[0]![2]), /31 MB/);
});

test("exceção no motor vira falha não definitiva", async () => {
  const api = apiFalsa();
  const motor: Motor = { gerar: async () => { throw new Error("disco cheio"); } };
  const r = await executarPedido(api, motor, PEDIDO, opcoes);
  assert.equal(r, "falhou");
  assert.deepEqual(api.doMetodo("falhar")[0]!.slice(2), ["erro no motor: disco cheio", false]);
});

test("renovar com 409 durante o envio corta o upload em andamento e descarta", { timeout: 5000 }, async () => {
  let sinalDoEnvio: AbortSignal | undefined;
  const api = apiFalsa({
    renovar: () => ({ tipo: "conflito", erro: "outra tentativa" }),
    // upload que só termina quando o envio é abortado
    subirMidia: (...args: unknown[]) => {
      sinalDoEnvio = args[6] as AbortSignal;
      return new Promise((ok) => sinalDoEnvio!.addEventListener("abort", () => ok({ tipo: "conflito", erro: "envio abortado" })));
    },
  });
  const arqs = await arquivos(["a_01.png", "a_02.png"]);
  const r = await executarPedido(api, motorQue({ ok: true, titulo: "T", legenda: "L", post: {}, arquivos: arqs }), PEDIDO, { ...opcoes, renovarCadaMs: 10 });
  assert.equal(r, "descartado");
  assert.equal(sinalDoEnvio?.aborted, true);
  assert.equal(api.doMetodo("subirMidia").length, 1);
  assert.equal(api.doMetodo("concluir").length + api.doMetodo("falhar").length, 0);
});
