import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { renderizarCarrossel } from "../src/motor/render-carrossel.js";
import type { Execucao, OpcoesExec } from "../src/motor/processo.js";
import { pastaTemp } from "./tmp.js";
import { pngRuido, pngSolido } from "./util-imagem.js";

async function postComSlides(n: number) {
  const postDir = await pastaTemp("car");
  await mkdir(path.join(postDir, "carrossel"));
  for (let i = 1; i <= n; i++) await writeFile(path.join(postDir, "carrossel", `0${i}-s.html`), "<html></html>");
  const entrega = path.join(postDir, "entrega");
  await mkdir(entrega);
  return { postDir, entrega };
}

// Chrome falso: grava a imagem pedida em --screenshot=.
function chromeFalso(desenhar: (arq: string, chamada: number) => Promise<void>) {
  const chamadas: string[][] = [];
  const timeouts: number[] = [];
  const exec = async (_exe: string, args: string[], o: OpcoesExec): Promise<Execucao> => {
    chamadas.push(args);
    timeouts.push(o.timeoutMs);
    const alvo = args.find((a) => a.startsWith("--screenshot="))!.slice("--screenshot=".length);
    await desenhar(alvo, chamadas.length);
    return { codigo: 0, stdout: "", stderr: "", estourou: false, abortado: false };
  };
  return { exec, chamadas, timeouts };
}

test("renderiza um PNG por slide com o nome do agente", async () => {
  const { postDir, entrega } = await postComSlides(3);
  const c = chromeFalso((arq) => pngRuido(arq));
  const r = await renderizarCarrossel({ exec: c.exec, chromeExe: "chrome.exe", postDir, entrega, prefixo: "2026-11-10_12h00", slug: "wifi" });
  assert.equal(r.ok, true, r.motivo);
  assert.deepEqual(r.imagens.map((i) => path.basename(i)), [
    "2026-11-10_12h00_carrossel_wifi_01.png", "2026-11-10_12h00_carrossel_wifi_02.png", "2026-11-10_12h00_carrossel_wifi_03.png",
  ]);
  assert.ok(c.chamadas[0]!.includes("--window-size=1080,1350"));
  // por http local, nunca file://
  assert.match(c.chamadas[0]!.at(-1)!, /^http:\/\/127\.0\.0\.1:\d+\/carrossel\/01-s\.html$/);
  assert.ok(!c.chamadas.some((a) => a.some((x) => x.startsWith("file:"))));
});

test("Chrome que não gera na primeira vez é chamado de novo", async () => {
  const { postDir, entrega } = await postComSlides(3);
  const c = chromeFalso(async (arq, n) => { if (n !== 1) await pngRuido(arq); });
  const r = await renderizarCarrossel({ exec: c.exec, chromeExe: "chrome.exe", postDir, entrega, prefixo: "p", slug: "s" });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(c.chamadas.length, 4);
});

test("slide em branco reprova o render", async () => {
  const { postDir, entrega } = await postComSlides(3);
  const c = chromeFalso((arq, n) => (n === 2 ? pngSolido(arq) : pngRuido(arq)));
  const r = await renderizarCarrossel({ exec: c.exec, chromeExe: "chrome.exe", postDir, entrega, prefixo: "p", slug: "s" });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /quase vazia/);
  assert.equal(r.imagens.length, 2);
});

const T0 = new Date("2026-11-10T14:00:00Z");

test("prazo: sem o mínimo até o limite nem abre o Chrome", async () => {
  const { postDir, entrega } = await postComSlides(3);
  const c = chromeFalso((arq) => pngRuido(arq));
  const r = await renderizarCarrossel({
    exec: c.exec, chromeExe: "chrome.exe", postDir, entrega, prefixo: "p", slug: "s",
    ate: new Date(T0.getTime() + 30_000), agora: () => T0,
  });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /sem tempo para o render/);
  assert.equal(c.chamadas.length, 0);
});

test("prazo: o timeout do Chrome é o menor entre o próprio e o que resta; estourou no meio, para", async () => {
  const { postDir, entrega } = await postComSlides(3);
  let t = T0.getTime();
  const ate = new Date(T0.getTime() + 150_000);
  // cada chamada gasta 80 s do relógio falso
  const c = chromeFalso(async (arq) => { t += 80_000; await pngRuido(arq); });
  const r = await renderizarCarrossel({ exec: c.exec, chromeExe: "chrome.exe", postDir, entrega, prefixo: "p", slug: "s", ate, agora: () => new Date(t) });
  assert.deepEqual(c.timeouts, [90_000, 70_000]);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /prazo estourou no slide 3/);
});
