import { test } from "node:test";
import assert from "node:assert/strict";
import { rodarChat } from "../src/chat/laco.js";
import type { TurnoChat } from "../src/chat/prompt.js";

const TURNO: TurnoChat = {
  id: 1, tentativa: 1, leaseAte: "2030-03-04T15:02:00Z",
  conta: { id: "lojaexemplo", nome: "Loja Exemplo", handle: "lojaexemplo", modo: "ensaio" },
  agora: "2030-03-04T15:00:00Z", ocupados: [], historico: [{ papel: "usuario", texto: "oi" }],
};

function montar(respostas: unknown[]) {
  const parar = new AbortController();
  const fila = [...respostas];
  const logs: string[] = [];
  const estado = { pegadas: 0, esperas: [] as number[], claude: 0, responder: 0 };
  const api = {
    pegarChat: async () => {
      estado.pegadas++;
      const r = fila.shift();
      if (r === undefined) { parar.abort(); return { tipo: "vazio" }; }
      if (r instanceof Error) throw r;
      return r;
    },
    responderChat: async () => { estado.responder++; return { tipo: "ok", corpo: { ok: true } }; },
    falharChat: async () => ({ tipo: "ok", corpo: { estado: "x" } }),
  };
  return {
    parar, estado, logs,
    deps: {
      api: api as never, saidaDir: "", log: (m: string) => logs.push(m), agora: () => new Date(), parar: parar.signal,
      claude: async () => { estado.claude++; return { ok: true as const, saida: "oi" }; },
      esperar: async (ms: number) => { estado.esperas.push(ms); },
      intervaloMs: 1234,
    },
  };
}

test("vazio duas vezes, um turno, depois aborta: um turno só, espera o intervalo e termina", async () => {
  const { deps, estado } = montar([{ tipo: "vazio" }, { tipo: "vazio" }, { tipo: "ok", corpo: { turno: TURNO } }]);
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  deps.saidaDir = await mkdtemp(path.join(tmpdir(), "chat-laco-"));
  await rodarChat(deps);
  assert.equal(estado.claude, 1);
  assert.equal(estado.responder, 1);
  assert.equal(estado.pegadas, 4);
  // espera após cada vazio (2) e após a volta final vazia; turno executado não espera
  assert.deepEqual(estado.esperas, [1234, 1234, 1234]);
});

test("erro de rede em pegarChat não derruba o laço", async () => {
  const { deps, estado } = montar([new Error("ECONNRESET"), { tipo: "instavel", erro: "x", rede: true }]);
  await rodarChat(deps);
  assert.equal(estado.pegadas, 3);
  assert.equal(estado.claude, 0);
  assert.equal(estado.esperas.length, 3);
});

test("backoff: erros seguidos dobram a espera até 30 s e o primeiro vazio volta ao intervalo", async () => {
  const erro = { tipo: "instavel", erro: "x", rede: true };
  const { deps, estado } = montar([erro, erro, erro, erro, erro, erro, erro, { tipo: "vazio" }, erro]);
  await rodarChat({ ...deps, intervaloMs: undefined });
  assert.deepEqual(estado.esperas.slice(0, 9), [2000, 4000, 8000, 16000, 30000, 30000, 30000, 2000, 2000]);
});

test("parar abortado antes de começar: não pega nada", async () => {
  const { deps, estado, parar } = montar([]);
  parar.abort();
  await rodarChat(deps);
  assert.equal(estado.pegadas, 0);
});
