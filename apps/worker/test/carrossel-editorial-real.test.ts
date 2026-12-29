import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { PedidoWorker } from "../src/api/cliente.js";
import { criarMotorCarrosselEditorial } from "../src/motor/carrossel-editorial.js";
import { executarReal } from "../src/motor/processo.js";
import { renderizarCarrossel } from "../src/motor/render-carrossel.js";
import { PECA_EXEMPLO, PEDIDO } from "./fixtures.js";

// Teste real (marcado): Chrome de verdade nos 5 modelos. Pula sem CHROME_EXE (variável ou a linha do worker.env).
// Os PNGs ficam em <tmp>/sv-carrossel-editorial-real/<cenário>/ para olhar (não são apagados).
function chrome(): string | null {
  if (process.env.CHROME_EXE) return process.env.CHROME_EXE;
  try {
    const linha = readFileSync(path.join(os.homedir(), ".studioviral", "worker.env"), "utf8").split(/\r?\n/).find((l) => l.startsWith("CHROME_EXE="));
    return linha ? linha.slice("CHROME_EXE=".length).trim() : null;
  } catch {
    return null;
  }
}
const CHROME = chrome();
const pular = !CHROME || !existsSync(CHROME) ? "sem CHROME_EXE" : false;
const MOTOR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "motor");
export const SAIDA_REAL = path.join(os.tmpdir(), "sv-carrossel-editorial-real");

const PERFIL: NonNullable<PedidoWorker["perfil"]> = {
  identidade: { corFundo: "#0B1A2B", corTexto: "#F5F1E8", corDestaque: "#E3A43B", corDestaque2: "#9FC3E7", corNeutro: "#8A94A0", fonteTitulo: "Oswald", fonteCorpo: "Montserrat" },
  ficha: { publico: "cristãos", tom: "sereno", proibido: "", cta: "comente", idioma: "pt-BR", assinatura: "Terceira Conta" },
  documentos: [],
  assets: [],
  completo: true,
};

async function rodar(cenario: string, p: PedidoWorker, assets: Record<string, string>) {
  const saidaDir = path.join(SAIDA_REAL, cenario);
  await rm(saidaDir, { recursive: true, force: true });
  await mkdir(saidaDir, { recursive: true });
  const motor = criarMotorCarrosselEditorial({
    dadosMotor: MOTOR, saidaDir, buscarWeb: async () => new Response("", { status: 503 }),
    agora: () => new Date("2026-11-10T13:00:00Z"),
    claude: async (o) => {
      if (o.nome === "etapa1") await writeFile(path.join(o.workDir, "carrossel.json"), JSON.stringify(PECA_EXEMPLO));
      return { ok: true, saida: "OK" };
    },
    renderCarrossel: (a) => renderizarCarrossel({ exec: executarReal, chromeExe: CHROME!, ...a, ate: null }),
    baixarAsset: async (_c, id) => readFile(assets[id]!),
  });
  const logs: string[] = [];
  const r = await motor.gerar(p, { signal: new AbortController().signal, log: (m) => logs.push(m), historico: async () => [] });
  assert.equal(r.ok, true, !r.ok ? `${r.erro}\n${logs.join("\n")}` : "");
  if (!r.ok) return;
  assert.equal(r.arquivos.length, 5);
  for (const a of r.arquivos) {
    const m = await sharp(a).metadata();
    assert.equal(m.width, 1080, a);
    assert.equal(m.height, 1350, a);
  }
}

test("real: 5 modelos com fundos e logo da conta, cores e fontes da conta", { skip: pular, timeout: 300_000 }, async () => {
  // Fundos e logo de teste desenhados na hora: nenhuma imagem de terceiros no repo.
  const dir = path.join(SAIDA_REAL, "_assets");
  await mkdir(dir, { recursive: true });
  const desenhar = async (nome: string, w: number, h: number, cor: string) => {
    const arq = path.join(dir, `${nome}.png`);
    await sharp({ create: { width: w, height: h, channels: 3, background: cor } }).png().toFile(arq);
    return arq;
  };
  const [azul, verde, marca] = [await desenhar("azul", 1080, 1350, "#24507a"), await desenhar("verde", 1080, 1350, "#2f6b4f"), await desenhar("logo", 200, 200, "#e3a43b")];
  const perfil = { ...PERFIL, assets: [
    { id: "azul", tipo: "fundo" as const, mime: "image/png", largura: 1080, altura: 1350 },
    { id: "verde", tipo: "fundo" as const, mime: "image/png", largura: 1080, altura: 1350 },
    { id: "logo", tipo: "logo" as const, mime: "image/png", largura: 200, altura: 200 },
  ] };
  await rodar("com-fundos", {
    ...PEDIDO, conta: { id: "terceiraconta", nome: "Terceira Conta", handle: "terceiraconta", modo: "ensaio" },
    design: { ...PEDIDO.design!, motor: "carrossel", cores: "conta", fontes: "conta" }, perfil,
  }, {
    azul, verde, logo: marca,
  });
});

test("real: 5 modelos sem fundos (tipográfico), cores e fontes do design", { skip: pular, timeout: 300_000 }, async () => {
  await rodar("sem-fundos", {
    ...PEDIDO, conta: { id: "terceiraconta", nome: "Terceira Conta", handle: "terceiraconta", modo: "ensaio" },
    design: { ...PEDIDO.design!, motor: "carrossel", cores: "design", fontes: "design" }, perfil: { ...PERFIL, ficha: { ...PERFIL.ficha!, assinatura: "" } },
  }, {});
});
