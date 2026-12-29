import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import http from "node:http";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { renderizarCarrossel } from "../src/motor/render-carrossel.js";
import { executarReal } from "../src/motor/processo.js";
import { CSP, servirPasta } from "../src/motor/servidor-pasta.js";
import { pastaTemp } from "./tmp.js";

async function montar() {
  const raiz = await pastaTemp("srv");
  const peca = path.join(raiz, "peca");
  await mkdir(path.join(peca, "carrossel"), { recursive: true });
  await writeFile(path.join(peca, "carrossel", "01.html"), "<html>ok</html>");
  await writeFile(path.join(raiz, "segredo.txt"), "SEGREDO");
  return { raiz, peca };
}

test("serve arquivo de dentro da pasta com CSP e nosniff", async () => {
  const { peca } = await montar();
  const s = await servirPasta(peca);
  try {
    const r = await fetch(`${s.url}/carrossel/01.html`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "<html>ok</html>");
    assert.equal(r.headers.get("content-security-policy"), CSP);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("content-type")!, /text\/html/);
    assert.doesNotMatch(CSP, /file:/);
  } finally {
    await s.fechar();
  }
});

test("recusa travessia, caminho absoluto, barra invertida e link que sai da pasta", async () => {
  const { raiz, peca } = await montar();
  // junção (não pede privilégio no Windows) apontando para fora da pasta
  await symlink(raiz, path.join(peca, "fuga"), "junction");
  const s = await servirPasta(peca);
  try {
    const raizUrl = raiz.replace(/\\/g, "/");
    for (const p of [
      "/../segredo.txt", "/carrossel/../../segredo.txt", "/%2e%2e/segredo.txt", "/carrossel/..%2f..%2fsegredo.txt",
      "/..%5csegredo.txt", "/carrossel%5c..%5c..%5csegredo.txt", `/${raizUrl}/segredo.txt`, `//${raizUrl}/segredo.txt`,
      "/C:/Windows/win.ini", "/fuga/segredo.txt", "/carrossel", "/nao-existe.html", "/%00",
    ]) {
      // node:http não normaliza; fetch normalizaria "..", então vai cru por http.request
      const status = await new Promise<number>((ok, erro) => {
        const req = http.request(`${s.url}${p}`, (res) => { res.resume(); ok(res.statusCode ?? 0); });
        req.on("error", erro);
        req.end();
      });
      assert.equal(status, 404, p);
    }
    assert.ok(s.log.every((l) => !l.startsWith("200 ")));
  } finally {
    await s.fechar();
  }
});

// Chrome de verdade: o HTML que tenta mostrar arquivos locais (img e iframe file://, vermelhos) não pode
// trazer o vermelho para o PNG. Controle: aberto direto por file://, o mesmo HTML traz.
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
test("carrossel por http não mostra arquivo local no PNG (Chrome real)", { skip: !existsSync(CHROME) && "Chrome não encontrado", timeout: 180_000 }, async () => {
  const { raiz, peca } = await montar();
  const fora = path.join(raiz, "fora");
  await mkdir(fora);
  await sharp({ create: { width: 400, height: 400, channels: 3, background: "#FF0000" } }).png().toFile(path.join(fora, "vermelho.png"));
  await writeFile(path.join(fora, "vermelho.html"), "<html><body style='margin:0;background:#FF0000'></body></html>");
  const u = (n: string) => `file:///${path.join(fora, n).replace(/\\/g, "/")}`;
  const blocos = ["#1F3A93", "#2ECC71", "#F1C40F", "#8E44AD", "#16A085", "#34495E", "#E67E22"]
    .map((c, i) => `<div style="position:absolute;left:${i * 150}px;top:900px;width:150px;height:400px;background:${c}"></div>`).join("");
  const mau = `<html><body style="margin:0;background:#F9F9FA">${blocos}` +
    `<img src="${u("vermelho.png")}" style="position:absolute;left:0;top:0;width:500px;height:400px">` +
    `<iframe src="${u("vermelho.html")}" style="position:absolute;left:540px;top:0;width:500px;height:400px;border:0"></iframe></body></html>`;
  for (const n of ["01-a.html", "02-b.html", "03-c.html"]) await writeFile(path.join(peca, "carrossel", n), mau);
  await mkdir(path.join(peca, "entrega"));
  const r = await renderizarCarrossel({
    exec: executarReal, chromeExe: CHROME, postDir: peca, entrega: path.join(peca, "entrega"), prefixo: "p", slug: "s",
  });
  assert.equal(r.imagens.length, 3, r.motivo);
  const vermelhos = async (png: string) => {
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let n = 0;
    for (let i = 0; i < data.length; i += info.channels) if (data[i]! > 200 && data[i + 1]! < 60 && data[i + 2]! < 60) n++;
    return n;
  };
  for (const png of r.imagens) assert.equal(await vermelhos(png), 0, `${path.basename(png)} mostrou arquivo local`);
  assert.doesNotMatch(await readFile(r.log, "utf8"), /segredo/i);
  // controle: por file://, o mesmo HTML mostra o vermelho (o teste enxerga o vazamento)
  const controle = path.join(raiz, "controle.png");
  await executarReal(CHROME, [
    "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--user-data-dir=${path.join(raiz, "perfil-controle")}`,
    "--window-size=1080,1350", "--virtual-time-budget=3000", `--screenshot=${controle}`, `file:///${path.join(peca, "carrossel", "01-a.html").replace(/\\/g, "/")}`,
  ], { cwd: raiz, timeoutMs: 90_000 });
  assert.ok((await vermelhos(controle)) > 10_000, "o controle por file:// devia mostrar o vermelho");
});
