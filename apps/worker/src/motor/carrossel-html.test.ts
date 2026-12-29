import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { escapar, preencherSlide, type DadosSlide } from "./carrossel-html.js";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../motor/carrossel/editorial");
const modelo = (n: string) => readFile(path.join(DIR, `${n}.html`), "utf8");

const base = (slide: DadosSlide["slide"]): DadosSlide => ({
  conta: { nome: "Conta & Cia", arroba: "@conta", assinatura: "Pense forte" },
  num: 2,
  total: 5,
  slide,
  fundoUrl: "file:///C:/fundos/a%20b.png",
  logoUrl: "file:///C:/logo.png",
  css: { vars: "--fundo:#111;--texto:#eee;--destaque:#d90;--destaque2:#09d;--neutro:#999;--fonte-titulo:\"Bebas Neue\";--fonte-corpo:\"Montserrat\";", fontFace: "@font-face{}" },
});

test("escapar cobre & < > aspas", () => {
  assert.equal(escapar(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
});

test("os 5 modelos existem e não têm cor, fonte ou Google Fonts fixos", async () => {
  const nomes = (await readdir(DIR)).sort();
  assert.deepEqual(nomes, ["capa.html", "final.html", "impacto.html", "lista.html", "miolo.html"]);
  for (const n of nomes) {
    const h = await readFile(path.join(DIR, n), "utf8");
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(h), `${n}: cor fixa`);
    assert.ok(!/rgba?\(/i.test(h), `${n}: rgb fixo`);
    assert.ok(!/googleapis|gstatic/.test(h), `${n}: google fonts`);
    assert.ok(h.includes("data-shrink"), n);
  }
});

test("texto com script sai escapado", async () => {
  const h = preencherSlide(await modelo("miolo"), base({ modelo: "miolo", titulo: "t", texto: "<script>alert(1)</script>", destaques: [] }));
  assert.ok(!h.includes("<script>alert"));
  assert.ok(h.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("nome, assinatura e titulo da conta também são escapados", async () => {
  const d = base({ modelo: "miolo", titulo: "<img src=x onerror=1>", texto: "ok", destaques: [] });
  d.conta.nome = "<b>x</b>";
  d.conta.assinatura = "\"><svg onload=1>";
  const h = preencherSlide(await modelo("miolo"), d);
  assert.ok(!h.includes("<b>x"));
  assert.ok(!h.includes("<svg"));
  assert.ok(!h.includes("<img src=x"));
});

test("destaque vira span.d só na primeira ocorrência, com o destaque escapado", async () => {
  const h = preencherSlide(await modelo("impacto"), base({ modelo: "impacto", texto: "Amor & fé: amor sempre", destaques: ["amor", "&"] }));
  assert.ok(h.includes('<span class="d">amor</span> sempre'), h);
  assert.equal(h.split('<span class="d">amor</span>').length - 1, 1);
  assert.ok(h.includes('<span class="d">&amp;</span>'));
});

test("destaque não quebra entidade já escapada", async () => {
  const h = preencherSlide(await modelo("impacto"), base({ modelo: "impacto", texto: "a < b", destaques: ["lt"] }));
  assert.ok(!h.includes("&<span"));
  assert.ok(h.includes("a &lt; b"));
});

test("nenhum {{ sobra e a lista renderiza os itens", async () => {
  const h = preencherSlide(await modelo("lista"), base({ modelo: "lista", itens: [{ titulo: "Um", texto: "a" }, { titulo: "Dois", texto: "b" }], destaques: ["Dois"] }));
  assert.ok(!h.includes("{{"));
  assert.equal(h.split('class="item"').length - 1, 2);
  assert.ok(h.includes('<span class="d">Dois</span>'));
});

test("sem fundo: classe sem-fundo e sem o .bg; com fundo, url no .bg", async () => {
  const d = base({ modelo: "capa", titulo: "Oi", destaques: [] });
  const com = preencherSlide(await modelo("capa"), d);
  assert.ok(com.includes('class="bg"') && com.includes("a%20b.png") && !com.includes('class="card sem-fundo"'));
  const sem = preencherSlide(await modelo("capa"), { ...d, fundoUrl: null });
  assert.ok(sem.includes('class="card sem-fundo"'));
  assert.ok(!sem.includes('class="bg"'));
});

test("sem logo remove o img do topo", async () => {
  const h = preencherSlide(await modelo("miolo"), { ...base({ modelo: "miolo", texto: "x", destaques: [] }), logoUrl: null });
  assert.ok(!h.includes("<img"));
});

test("título opcional do miolo e apoio do final somem quando vazios", async () => {
  const m = preencherSlide(await modelo("miolo"), base({ modelo: "miolo", texto: "x", destaques: [] }));
  assert.ok(!m.includes('class="titulo"'));
  const f = preencherSlide(await modelo("final"), base({ modelo: "final", titulo: "Siga", destaques: [] }));
  assert.ok(!f.includes('class="apoio"'));
});

test("assinatura vazia cai no @ da conta", async () => {
  const d = base({ modelo: "miolo", texto: "x", destaques: [] });
  d.conta.assinatura = "";
  assert.ok(preencherSlide(await modelo("miolo"), d).includes("@conta"));
});

test("placeholder desconhecido no modelo é erro", () => {
  assert.throws(() => preencherSlide('<div class="card">{{OUTRO}}</div>', base({ modelo: "miolo", texto: "x", destaques: [] })), /OUTRO/);
});

test("placeholder obrigatório sem dado é erro (lista sem itens)", () => {
  assert.throws(() => preencherSlide('<div class="card">{{ITENS}}</div>', base({ modelo: "lista", destaques: [] })), /ITENS/);
});

test("{{ digitado pela sessão não vira placeholder nem erro", async () => {
  const h = preencherSlide(await modelo("miolo"), base({ modelo: "miolo", texto: "veja {{TITULO}}", destaques: [] }));
  assert.ok(h.includes("veja {{TITULO}}"));
});
