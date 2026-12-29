import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FONTES_PERMITIDAS } from "./fontes.js";

test("FONTES_PERMITIDAS do worker é igual à da API", async () => {
  const aqui = path.dirname(fileURLToPath(import.meta.url));
  const fonte = await readFile(path.resolve(aqui, "../../../api/src/lib/perfil-regras.ts"), "utf8");
  const m = fonte.match(/export const FONTES_PERMITIDAS = \[([^\]]*)\]/);
  assert.ok(m, "FONTES_PERMITIDAS não encontrada na API");
  const daApi = [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  assert.deepEqual([...FONTES_PERMITIDAS], daApi);
});

import path2 from "node:path";
import { existsSync } from "node:fs";
import { ARQUIVOS_FONTES, cssFontFace } from "./fontes.js";

const DIR = path2.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../motor/fontes");

test("toda fonte permitida tem arquivo existente", () => {
  for (const nome of FONTES_PERMITIDAS) {
    const arqs = ARQUIVOS_FONTES[nome];
    assert.ok(arqs.length >= 1, nome);
    for (const a of arqs) assert.ok(existsSync(path2.join(DIR, a.arquivo)), `${nome}: ${a.arquivo}`);
  }
});

test("cssFontFace tem um @font-face por arquivo, com o nome da lista", () => {
  const css = cssFontFace(DIR);
  const total = FONTES_PERMITIDAS.reduce((s, n) => s + ARQUIVOS_FONTES[n].length, 0);
  assert.equal(css.split("@font-face").length - 1, total);
  for (const n of FONTES_PERMITIDAS) assert.ok(css.includes(`font-family:"${n}"`), n);
  assert.ok(css.includes('url("file:///'));
});

test("caminho com espaço é escapado na url", () => {
  const css = cssFontFace("C:/pasta com espaço/fontes");
  assert.ok(css.includes("pasta%20com%20espa"));
  assert.ok(!/url\("[^"]* [^"]*"\)/.test(css));
});

test("Montserrat cobre o peso 400 (texto corrido)", () => {
  const cobre = ARQUIVOS_FONTES.Montserrat.some((f) => {
    const [a, b] = (f.peso ?? "400").split(" ").map(Number);
    return (f.estilo ?? "normal") === "normal" && a! <= 400 && 400 <= (b ?? a)!;
  });
  assert.ok(cobre);
});

test("cssFontFace com urlBase e nomes: só as fontes pedidas, por caminho relativo", () => {
  const css = cssFontFace(DIR, { urlBase: "../fontes", nomes: ["Bebas Neue", "Montserrat"] });
  assert.ok(!css.includes("file:"));
  assert.ok(css.includes('url("../fontes/BebasNeue-Regular.ttf")'));
  assert.ok(css.includes('font-family:"Montserrat"'));
  assert.ok(!css.includes('font-family:"Archivo"'));
  assert.equal(css.split("@font-face").length - 1, 1 + ARQUIVOS_FONTES.Montserrat.length);
});
