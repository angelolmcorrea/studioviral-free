import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { executarTurno, SISTEMA_CHAT } from "../src/chat/turno.js";
import type { TurnoChat } from "../src/chat/prompt.js";
import type { OpcoesClaude, ResultadoClaude } from "../src/motor/claude.js";

const TURNO: TurnoChat = {
  id: 9, tentativa: 1, leaseAte: "2030-03-04T15:02:00Z",
  conta: { id: "lojaexemplo", nome: "Loja Exemplo", handle: "lojaexemplo", modo: "ensaio" },
  agora: "2030-03-04T15:00:00Z", ocupados: [], historico: [{ papel: "usuario", texto: "Quero um carrossel" }],
};

function apiFalsa(resposta: { tipo: string } = { tipo: "ok" }) {
  const chamadas: { metodo: string; args: unknown[] }[] = [];
  return {
    chamadas,
    api: {
      responderChat: async (...args: unknown[]) => { chamadas.push({ metodo: "responder", args }); return resposta; },
      falharChat: async (...args: unknown[]) => { chamadas.push({ metodo: "falhar", args }); return resposta; },
    } as never,
  };
}

async function rodar(saida: ResultadoClaude, resposta?: { tipo: string }) {
  const saidaDir = await mkdtemp(path.join(tmpdir(), "chat-turno-"));
  const f = apiFalsa(resposta);
  let opcoes: OpcoesClaude | null = null;
  let promptLido = "";
  const resultado = await executarTurno({
    api: f.api, saidaDir, log: () => undefined,
    claude: async (o) => { opcoes = o; promptLido = await readFile(o.promptArq, "utf8"); return saida; },
  }, TURNO);
  return { resultado, chamadas: f.chamadas, opcoes: opcoes as OpcoesClaude | null, promptLido, saidaDir };
}

test("sessão ok: responde com o texto e o pedido, só lê o prompt e apaga a pasta do turno", async () => {
  const j = '{"formato":"carrossel","dia":"2030-03-05","hora":"15:30","tema":"Golpe do boleto"}';
  const r = await rodar({ ok: true, saida: "Combinado.\n```pedido_pronto\n" + j + "\n```" });
  assert.equal(r.resultado, "respondido");
  assert.equal(r.chamadas.length, 1);
  assert.deepEqual(r.chamadas[0], {
    metodo: "responder",
    args: [9, 1, "Combinado.", { formato: "carrossel", dia: "2030-03-05", hora: "15:30", tema: "Golpe do boleto" }],
  });
  assert.equal(r.opcoes!.tools, "Read");
  assert.equal(r.opcoes!.sistema, SISTEMA_CHAT);
  assert.ok(!/nunca faca perguntas/i.test(SISTEMA_CHAT));
  assert.deepEqual(r.opcoes!.addDirs, []);
  assert.ok(r.opcoes!.timeoutMs <= 120_000);
  assert.equal(r.opcoes!.ate, null);
  assert.match(r.promptLido, /@lojaexemplo/);
  assert.deepEqual(await readdir(path.join(r.saidaDir, "chat")), []);
});

test("sessão que falha: avisa a API com o motivo e não responde", async () => {
  const r = await rodar({ ok: false, motivo: "exit 1: boom", saida: "", limite: false });
  assert.equal(r.resultado, "falhou");
  assert.equal(r.chamadas[0]!.metodo, "falhar");
  assert.match(String(r.chamadas[0]!.args[2]), /boom/);
});

test("limite de uso do Claude: falha com o motivo claro", async () => {
  const r = await rodar({ ok: false, motivo: "exit 1", saida: "", limite: true });
  assert.equal(r.resultado, "falhou");
  assert.match(String(r.chamadas[0]!.args[2]), /limite de uso/i);
});

test("resposta vazia conta como falha", async () => {
  const r = await rodar({ ok: true, saida: "   " });
  assert.equal(r.resultado, "falhou");
  assert.match(String(r.chamadas[0]!.args[2]), /vazia/i);
});

test("409 da API (turno já não é desta tentativa): descartado, sem chamar falhar", async () => {
  const r = await rodar({ ok: true, saida: "oi" }, { tipo: "conflito" });
  assert.equal(r.resultado, "descartado");
  assert.equal(r.chamadas.length, 1);
});
