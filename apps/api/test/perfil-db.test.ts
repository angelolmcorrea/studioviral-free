import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { criarDocumento, editarDocumento, gravarPerfil, lerPerfil, perfilParaWorker, removerDocumento } from "../src/db/perfil.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => { await resetar(); await semear(); });

const IDENT = { corFundo: "#ffffff", corTexto: "#111111", corDestaque: "#c0392b", corDestaque2: "#1f5fa8", corNeutro: "#888888", fonteTitulo: "Archivo" as const, fonteCorpo: "Archivo" as const };
const FICHA = { publico: "PMEs", tom: "Direto", proibido: "Política", cta: "WhatsApp", idioma: "pt-BR" };

test("conta sem perfil: vazio e incompleto, com o que falta", async () => {
  const p = await lerPerfil("lojaexemplo");
  assert.equal(p.identidade, null);
  assert.equal(p.ficha, null);
  assert.equal(p.completo, false);
  assert.deepEqual(p.faltando, ["ficha", "identidade", "logo"]);
});

test("conta inexistente: 404", async () => {
  await assert.rejects(lerPerfil("nao-existe"), { statusCode: 404 });
});

test("gravar perfil e ler de volta; segunda gravação substitui", async () => {
  await gravarPerfil("lojaexemplo", IDENT, FICHA);
  await gravarPerfil("lojaexemplo", { ...IDENT, corNeutro: "#777777" }, { ...FICHA, tom: "Sóbrio" });
  const p = await lerPerfil("lojaexemplo");
  assert.equal(p.identidade?.corNeutro, "#777777");
  assert.equal(p.ficha?.tom, "Sóbrio");
  assert.deepEqual(p.faltando, ["logo"]);
});

test("documentos: cria, título repetido 409, edita, remove", async () => {
  const d = await criarDocumento("lojaexemplo", { titulo: "Guia", conteudoMd: "# Guia" });
  await assert.rejects(criarDocumento("lojaexemplo", { titulo: "Guia", conteudoMd: "x" }), { statusCode: 409 });
  await editarDocumento("lojaexemplo", d.id, { titulo: "Guia v2", conteudoMd: "# Novo", ordem: 3 });
  const p = await lerPerfil("lojaexemplo");
  assert.deepEqual(p.documentos.map((x) => [x.titulo, x.ordem, x.bytes]), [["Guia v2", 3, 6]]);
  await removerDocumento("lojaexemplo", d.id);
  assert.equal((await lerPerfil("lojaexemplo")).documentos.length, 0);
  await assert.rejects(removerDocumento("lojaexemplo", d.id), { statusCode: 404 });
});

test("documento de outra conta não é editável por esta (404)", async () => {
  const d = await criarDocumento("lojaexemplo", { titulo: "Guia", conteudoMd: "x" });
  await assert.rejects(editarDocumento("outraconta", d.id, { titulo: "y", conteudoMd: "y", ordem: 0 }), { statusCode: 404 });
});

test("teto de 64 KB por documento e de 256 KB somados por conta", async () => {
  await assert.rejects(criarDocumento("lojaexemplo", { titulo: "big", conteudoMd: "x".repeat(65537) }), { statusCode: 422 });
  for (let i = 0; i < 4; i++) await criarDocumento("lojaexemplo", { titulo: `d${i}`, conteudoMd: "x".repeat(65536) });
  await assert.rejects(criarDocumento("lojaexemplo", { titulo: "d4", conteudoMd: "x" }), { statusCode: 409, message: /256 KB/ });
});

test("perfilParaWorker traz ficha, identidade, documentos com conteúdo e lista de imagens", async () => {
  await gravarPerfil("lojaexemplo", IDENT, FICHA);
  await criarDocumento("lojaexemplo", { titulo: "Guia", conteudoMd: "# Guia" });
  await pool.query("INSERT INTO conta_asset (conta_id, tipo, ext, mime, bytes, largura, altura) VALUES ('lojaexemplo', 'logo', 'png', 'image/png', 10, 2, 3)");
  const w = await perfilParaWorker(pool, "lojaexemplo");
  assert.equal(w.ficha?.cta, "WhatsApp");
  assert.equal(w.documentos[0]!.conteudoMd, "# Guia");
  assert.equal(w.assets[0]!.tipo, "logo");
  assert.equal(w.completo, true);
});
