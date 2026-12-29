import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { baixarImagensCommons, creditoDe, lerCandidatas, licencaPermitida, textoSimples, type Buscador } from "../src/motor/commons.js";
import { pastaTemp } from "./tmp.js";

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
const pagina = (n: number, x: Record<string, unknown> = {}) => ({
  title: `File:Foto ${n}.jpg`, index: n,
  imageinfo: [{ width: 2000, height: 1500, mime: "image/jpeg", thumburl: `https://upload.wikimedia.org/f${n}.jpg`,
    extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: `<a href="x">Fulano ${n}</a>` } }, ...x }],
});
const resposta = (paginas: unknown[]) => new Response(JSON.stringify({ query: { pages: Object.fromEntries(paginas.map((p, i) => [i, p])) } }));
const base = async (buscar: Buscador) => ({
  buscar, imagensDir: path.join(await pastaTemp("commons"), "imagens"), slide: 0, termos: ["coffee"], signal: new AbortController().signal, timeoutMs: 1000,
});

test("licença: só domínio público, CC0, CC BY e CC BY-SA", () => {
  for (const l of ["Public domain", "PD-old", "CC0", "CC BY 2.0", "CC-BY-SA-4.0", "CC BY-SA 3.0 de"]) assert.ok(licencaPermitida(l), l);
  for (const l of ["", "CC BY-NC 2.0", "CC BY-ND 4.0", "CC BY-NC-SA 3.0", "GFDL", "Fair use", "Copyrighted"]) assert.ok(!licencaPermitida(l), l);
});

test("lerCandidatas filtra tipo, tamanho e licença e segue a ordem da busca", () => {
  const c = lerCandidatas({ query: { pages: {
    a: pagina(3), b: pagina(1), c: pagina(2, { width: 300 }), d: pagina(4, { mime: "image/svg+xml" }),
    e: pagina(5, { extmetadata: { LicenseShortName: { value: "CC BY-NC 2.0" } } }),
  } } });
  assert.deepEqual(c.map((x) => x.titulo), ["File:Foto 1.jpg", "File:Foto 3.jpg"]);
  assert.deepEqual(lerCandidatas(null), []);
  assert.deepEqual(lerCandidatas({ batchcomplete: "" }), []);
});

test("crédito sem HTML, com entidade decodificada e cortado", () => {
  assert.equal(creditoDe({ autor: "<b>Ana &amp; Cia</b>", licenca: "CC BY 4.0" }), "Ana & Cia (CC BY 4.0), Wikimedia Commons");
  assert.equal(creditoDe({ autor: "Unknown author", licenca: "Public domain" }), "autor desconhecido (Public domain), Wikimedia Commons");
  assert.ok(textoSimples("palavra ".repeat(30), 60).length <= 60);
});

test("baixa até 3 fotos, com nome próprio e crédito", async () => {
  const urls: string[] = [];
  const d = await base(async (u) => { urls.push(u); return u.includes("api.php") ? resposta([1, 2, 3, 4].map((n) => pagina(n))) : new Response(JPG); });
  const r = await baixarImagensCommons(d);
  assert.deepEqual(r.map((x) => x.arquivo), ["imagens/s01-1.jpg", "imagens/s01-2.jpg", "imagens/s01-3.jpg"]);
  assert.equal(r[0]!.credito, "Fulano 1 (CC BY-SA 4.0), Wikimedia Commons");
  assert.ok(existsSync(path.join(d.imagensDir, "s01-3.jpg")));
  assert.match(urls[0]!, /gsrsearch=coffee/);
  assert.equal(urls.length, 4);
});

test("não baixa de outro endereço nem grava o que não é imagem", async () => {
  const urls: string[] = [];
  const d = await base(async (u) => {
    urls.push(u);
    if (u.includes("api.php")) return resposta([pagina(1, { thumburl: "https://outro.exemplo/f.jpg" }), pagina(2)]);
    return new Response("<html>");
  });
  assert.deepEqual(await baixarImagensCommons(d), []);
  assert.ok(!urls.some((u) => u.includes("outro.exemplo")));
});

test("rede fora ou ocupada: desiste depois de 2 falhas seguidas, sem lançar", async () => {
  let n = 0;
  const d = await base(async () => { n++; return new Response("", { status: 429 }); });
  assert.deepEqual(await baixarImagensCommons({ ...d, termos: ["a", "b", "c"] }), []);
  assert.equal(n, 2);
  assert.deepEqual(await baixarImagensCommons({ ...d, restanteMs: () => 0 }), []);
  assert.equal(n, 2);
});
