import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PedidoWorker } from "../src/api/cliente.js";
import type { OpcoesClaude, ResultadoClaude } from "../src/motor/claude.js";
import { criarMotorCarrosselEditorial, type DepsCarrosselEditorial } from "../src/motor/carrossel-editorial.js";
import { PECA_EXEMPLO, PEDIDO } from "./fixtures.js";
import { pastaTemp } from "./tmp.js";

const MOTOR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "motor");
const AGORA = new Date("2026-11-10T13:00:00Z");


const DESIGN: PedidoWorker["design"] = {
  ...PEDIDO.design!, nome: "Carrossel editorial", motor: "carrossel", cores: "conta", fontes: "conta",
};
const PERFIL: NonNullable<PedidoWorker["perfil"]> = {
  identidade: { corFundo: "#101820", corTexto: "#FAFAFA", corDestaque: "#E0B040", corDestaque2: "#C0C0C0", corNeutro: "#808080", fonteTitulo: "Oswald", fonteCorpo: "Playfair Display" },
  ficha: { publico: "cristãos adultos", tom: "sereno", proibido: "polêmica", cta: "comente", idioma: "pt-BR", assinatura: "Terceira Conta" },
  documentos: [{ titulo: "Guia de tom", conteudoMd: "# tom" }],
  assets: [],
  completo: true,
};
const pedido = (x: Partial<PedidoWorker> = {}): PedidoWorker => ({
  ...PEDIDO, conta: { id: "terceiraconta", nome: "Terceira Conta", handle: "terceiraconta", modo: "ensaio" }, design: DESIGN, perfil: PERFIL, ...x,
});

interface Falsos {
  etapa1?: unknown; // o que a etapa 1 grava (objeto) ou string crua
  correcao?: unknown; // o que a correção grava; ausente = não mexe
  revisao?: { saida: string; grava?: unknown };
  renderReprova?: number;
}

async function montar(f: Falsos = {}) {
  const saidaDir = await pastaTemp("carrossel-ed");
  const claudes: OpcoesClaude[] = [];
  const web: string[] = [];
  const assets: string[] = [];
  let renders = 0;
  const htmlsPorRender: Record<number, string[]> = {};
  const grava = async (o: OpcoesClaude, v: unknown) =>
    writeFile(path.join(o.workDir, "carrossel.json"), typeof v === "string" ? v : JSON.stringify(v));
  const deps: DepsCarrosselEditorial = {
    dadosMotor: MOTOR,
    saidaDir,
    agora: () => AGORA,
    claude: async (o): Promise<ResultadoClaude> => {
      claudes.push(o);
      if (o.nome === "etapa1") await grava(o, f.etapa1 ?? PECA_EXEMPLO);
      if (o.nome === "correcao" && f.correcao !== undefined) await grava(o, f.correcao);
      if (o.nome === "revisao") {
        if (f.revisao?.grava !== undefined) await grava(o, f.revisao.grava);
        return { ok: true, saida: f.revisao?.saida ?? "OK" };
      }
      return { ok: true, saida: "OK" };
    },
    buscarWeb: async (url) => {
      web.push(url);
      if (!url.includes("api.php")) return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
      return new Response(JSON.stringify({ query: { pages: { 1: { title: "File:Igreja.jpg", index: 1, imageinfo: [{
        width: 1200, height: 1500, mime: "image/jpeg", thumburl: "https://upload.wikimedia.org/igreja.jpg",
        extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "Fulano" } },
      }] } } } }));
    },
    renderCarrossel: async (a) => {
      renders++;
      const htmls = (await readdir(path.join(a.postDir, "carrossel"))).sort();
      htmlsPorRender[renders] = htmls;
      const imagens: string[] = [];
      for (let i = 1; i <= htmls.length; i++) {
        const arq = path.join(a.entrega, `${a.prefixo}_carrossel_${a.slug}_0${i}.png`);
        await writeFile(arq, `r${renders}`);
        imagens.push(arq);
      }
      if (f.renderReprova === renders) return { ok: false, motivo: "quase vazia", imagens, log: "" };
      return { ok: true, motivo: "", imagens, log: path.join(a.postDir, "render.log") };
    },
    baixarAsset: async (_conta, id) => {
      assets.push(id);
      return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);
    },
  };
  return { deps, claudes, web, assets, renders: () => renders, htmlsPorRender, saidaDir };
}

const ctx = () => ({ signal: new AbortController().signal, log: () => undefined, historico: async () => [] });
const pastaPeca = (o: OpcoesClaude) => o.workDir;

test("caminho feliz: HTMLs preenchidos, Commons sem fundos, crédito na legenda, entrega", async () => {
  const m = await montar();
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(r.ok, true, !r.ok ? r.erro : "");
  if (!r.ok) return;
  assert.equal(r.titulo, PECA_EXEMPLO.titulo);
  assert.match(r.legenda, /^Amadurecer na fé/);
  assert.match(r.legenda, /Fulano \(CC BY-SA 4\.0\), Wikimedia Commons/);
  assert.equal(r.arquivos.length, 5);
  const postDir = pastaPeca(m.claudes[0]!);
  const htmls = (await readdir(path.join(postDir, "carrossel"))).sort();
  assert.deepEqual(htmls, ["01-capa.html", "02-miolo.html", "03-lista.html", "04-impacto.html", "05-final.html"]);
  for (const h of htmls) {
    const t = await readFile(path.join(postDir, "carrossel", h), "utf8");
    assert.doesNotMatch(t, /\{\{/);
    assert.doesNotMatch(t, /file:/);
  }
  const capa = await readFile(path.join(postDir, "carrossel", "01-capa.html"), "utf8");
  assert.match(capa, /url\('\.\.\/imagens\/s01-1\.jpg'\)/);
  assert.match(capa, /<span class="d">não grita<\/span>/);
  assert.match(capa, /Terceira Conta/);
  assert.match(capa, /--fundo:#101820/);
  // busca no Commons só com os termos dos slides com imagem
  assert.equal(m.web.filter((u) => u.includes("api.php")).length, 2);
  // sessão: só a pasta da peça, sem diretórios extras, sem Bash
  const e1 = m.claudes[0]!;
  assert.deepEqual(e1.addDirs, []);
  assert.doesNotMatch(e1.tools, /Bash/);
  const prompt = await readFile(e1.promptArq, "utf8");
  assert.match(prompt, /cristãos adultos/);
  assert.match(prompt, /Dica no escritório/);
  assert.match(prompt, /capa/);
  assert.doesNotMatch(prompt, /\{\{/);
  assert.ok(existsSync(path.join(postDir, "conta", "guia-de-tom.md")));
  assert.equal(m.claudes.at(-1)!.nome, "revisao");
  assert.deepEqual(m.claudes.at(-1)!.addDirs, []);
  assert.equal(m.renders(), 1);
});

test("design.fontes = conta injeta as fontes da identidade; design usa Bebas Neue/Montserrat", async () => {
  const m = await montar();
  await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  const postDir = pastaPeca(m.claudes[0]!);
  const miolo = await readFile(path.join(postDir, "carrossel", "02-miolo.html"), "utf8");
  assert.match(miolo, /--fonte-titulo:"Oswald"/);
  assert.match(miolo, /--fonte-corpo:"Playfair Display"/);
  assert.match(miolo, /url\("\.\.\/fontes\/Oswald\.ttf"\)/);
  assert.ok(existsSync(path.join(postDir, "fontes", "Oswald.ttf")));

  const m2 = await montar();
  await criarMotorCarrosselEditorial(m2.deps).gerar(pedido({ design: { ...DESIGN, fontes: "design", cores: "so_destaque" } }), ctx());
  const miolo2 = await readFile(path.join(pastaPeca(m2.claudes[0]!), "carrossel", "02-miolo.html"), "utf8");
  assert.match(miolo2, /--fonte-titulo:"Bebas Neue"/);
  assert.match(miolo2, /--fonte-corpo:"Montserrat"/);
  assert.match(miolo2, /--destaque:#E0B040/);
  assert.doesNotMatch(miolo2, /#101820/); // so_destaque: o fundo fica o padrão do modelo
});

test("JSON inválido: uma correção e segue", async () => {
  const m = await montar({ etapa1: { ...PECA_EXEMPLO, slides: PECA_EXEMPLO.slides.slice(1) }, correcao: PECA_EXEMPLO });
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(r.ok, true, !r.ok ? r.erro : "");
  const cr = m.claudes.find((c) => c.nome === "correcao")!;
  assert.ok(cr);
  assert.match(await readFile(cr.promptArq, "utf8"), /primeiro slide deve ser "capa"/);
});

test("JSON inválido duas vezes: falha não definitiva", async () => {
  const m = await montar({ etapa1: "{ nao é json", correcao: { titulo: "x" } });
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.definitivo, false);
  assert.match(r.erro, /carrossel\.json/);
  assert.equal(m.renders(), 0);
});

test("conta com fundos: baixa os assets, não busca no Commons, legenda sem crédito", async () => {
  const m = await montar();
  const perfil = { ...PERFIL, assets: [
    { id: "f1", tipo: "fundo" as const, mime: "image/jpeg", largura: 1080, altura: 1350 },
    { id: "f2", tipo: "fundo" as const, mime: "image/png", largura: 1080, altura: 1350 },
    { id: "lg", tipo: "logo" as const, mime: "image/png", largura: 200, altura: 200 },
  ] };
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido({ perfil }), ctx());
  assert.equal(r.ok, true, !r.ok ? r.erro : "");
  if (!r.ok) return;
  assert.equal(m.web.length, 0);
  assert.doesNotMatch(r.legenda, /Wikimedia/);
  assert.deepEqual(m.assets.sort(), ["f1", "f2", "lg"]);
  const postDir = pastaPeca(m.claudes[0]!);
  const capa = await readFile(path.join(postDir, "carrossel", "01-capa.html"), "utf8");
  assert.match(capa, /url\('\.\.\/fundos\/f1\.jpg'\)/);
  assert.match(capa, /src="\.\.\/conta-logo\.png"/);
  const estado = JSON.parse(await readFile(path.join(m.saidaDir, "fundos", "terceiraconta.json"), "utf8")) as { usos: { fundo: string }[] };
  assert.deepEqual(estado.usos.map((u) => u.fundo).sort(), ["f1", "f2"]);
});

test("revisão que ajusta: revalida e renderiza a 2ª rodada com o JSON novo", async () => {
  const novo = { ...PECA_EXEMPLO, legenda: "Legenda revisada." };
  const m = await montar({ revisao: { saida: "AJUSTOU", grava: novo } });
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(r.ok, true, !r.ok ? r.erro : "");
  if (!r.ok) return;
  assert.equal(m.renders(), 2);
  assert.match(r.legenda, /^Legenda revisada\./);
  assert.ok(r.arquivos.every((a) => a.includes("entrega-r2")));
});

test("revisão que deixa JSON inválido: vale a 1ª rodada", async () => {
  const m = await montar({ revisao: { saida: "AJUSTOU", grava: { titulo: "quebrado" } } });
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(r.ok, true, !r.ok ? r.erro : "");
  if (!r.ok) return;
  assert.equal(m.renders(), 1);
  assert.match(r.legenda, /^Amadurecer/);
  assert.ok(r.arquivos.every((a) => /[\\/]entrega[\\/]/.test(a)));
});

test("legenda longa: corta a legenda e mantém o crédito inteiro", async () => {
  const m = await montar({ etapa1: { ...PECA_EXEMPLO, legenda: "a".repeat(2200) } });
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(r.ok, true, !r.ok ? r.erro : "");
  if (!r.ok) return;
  assert.ok(r.legenda.length <= 2200);
  assert.match(r.legenda, /Fulano \(CC BY-SA 4\.0\), Wikimedia Commons$/);
});

test("formato reel com o design carrossel: falha definitiva", async () => {
  const m = await montar();
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido({ slot: { ...PEDIDO.slot, formato: "reel" } }), ctx());
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.definitivo, true);
});

test("revisão que falha (claude não ok) com a 1ª rodada reprovada: não faz a 2ª rodada", async () => {
  const m = await montar({ renderReprova: 1, revisao: { saida: "AJUSTOU", grava: { ...PECA_EXEMPLO, legenda: "Nova." } } });
  const base = m.deps.claude;
  m.deps.claude = async (o) => (o.nome === "revisao" ? (await base(o), { ok: false, motivo: "caiu", saida: "", limite: false } satisfies ResultadoClaude) : base(o));
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(m.renders(), 1);
  assert.equal(r.ok, false);
});

test("legenda só de notas internas: falha mesmo havendo créditos do Commons", async () => {
  const m = await montar({ etapa1: { ...PECA_EXEMPLO, legenda: "--- NOTAS INTERNAS ---\nnada" } });
  const r = await criarMotorCarrosselEditorial(m.deps).gerar(pedido(), ctx());
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.erro, /legenda vazia/);
});
