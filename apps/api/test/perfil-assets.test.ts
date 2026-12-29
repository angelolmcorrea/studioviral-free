import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { utimes, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { encerrar, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { arquivoDoAsset, dirAssets, gravarAsset, limparOrfaosDaConta, removerAsset } from "../src/db/perfil-assets.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => { await resetar(); await semear(); });

const png = (w = 4, h = 3) => sharp({ create: { width: w, height: h, channels: 4, background: "#ff0000" } }).png().toBuffer();

test("grava logo: linha com dimensões e arquivo no disco", async () => {
  const a = await gravarAsset("lojaexemplo", "logo", await png(8, 5));
  assert.equal(a.largura, 8);
  assert.equal(a.altura, 5);
  assert.equal(a.mime, "image/png");
  assert.ok(existsSync(arquivoDoAsset("lojaexemplo", a.id, "png")));
});

test("segundo logo substitui o primeiro e apaga o arquivo antigo", async () => {
  const a = await gravarAsset("lojaexemplo", "logo", await png());
  const b = await gravarAsset("lojaexemplo", "logo", await png(6, 6));
  assert.notEqual(a.id, b.id);
  assert.equal((await pool.query("SELECT 1 FROM conta_asset WHERE tipo = 'logo'")).rowCount, 1);
  assert.equal(existsSync(arquivoDoAsset("lojaexemplo", a.id, "png")), false);
});

test("recusa bytes que não são imagem (415) e imagem corrompida (422)", async () => {
  await assert.rejects(gravarAsset("lojaexemplo", "fundo", Buffer.from("GIF89a....")), { statusCode: 415 });
  const quebrado = Buffer.concat([(await png()).subarray(0, 16), Buffer.alloc(10)]);
  await assert.rejects(gravarAsset("lojaexemplo", "fundo", quebrado), { statusCode: 422 });
});

test("teto de 60 fundos (409)", async () => {
  const img = await png();
  for (let i = 0; i < 60; i++) await gravarAsset("lojaexemplo", "fundo", img);
  await assert.rejects(gravarAsset("lojaexemplo", "fundo", img), { statusCode: 409 });
});

test("remover apaga linha e arquivo; de outra conta dá 404", async () => {
  const a = await gravarAsset("lojaexemplo", "fundo", await png());
  await assert.rejects(removerAsset("outraconta", a.id), { statusCode: 404 });
  await removerAsset("lojaexemplo", a.id);
  assert.equal(existsSync(arquivoDoAsset("lojaexemplo", a.id, "png")), false);
});

test("lado maior que 8000 px é recusado (422)", async () => {
  const largo = await sharp({ create: { width: 8001, height: 10, channels: 3, background: "#000" } }).png().toBuffer();
  await assert.rejects(gravarAsset("lojaexemplo", "fundo", largo), { statusCode: 422 });
});

test("limparOrfaosDaConta: apaga só órfão com mais de 1 h; o gravarAsset chama a limpeza", async () => {
  const a = await gravarAsset("lojaexemplo", "fundo", await png());
  const dir = dirAssets("lojaexemplo");
  const velho = `${dir}/00000000-0000-0000-0000-000000000001.png`;
  const novo = `${dir}/00000000-0000-0000-0000-000000000002.png`;
  await writeFile(velho, "x");
  await writeFile(novo, "x");
  const antes = new Date(Date.now() - 2 * 3600_000);
  await utimes(velho, antes, antes);
  await utimes(arquivoDoAsset("lojaexemplo", a.id, "png"), antes, antes); // com linha: fica, mesmo velho
  await limparOrfaosDaConta("lojaexemplo");
  assert.equal(existsSync(velho), false);
  assert.equal(existsSync(novo), true);
  assert.ok(existsSync(arquivoDoAsset("lojaexemplo", a.id, "png")));
  const velho2 = `${dir}/00000000-0000-0000-0000-000000000003.jpeg`;
  await writeFile(velho2, "x");
  await utimes(velho2, antes, antes);
  await gravarAsset("lojaexemplo", "fundo", await png());
  assert.equal(existsSync(velho2), false);
});

test("limparOrfaosDaConta: pasta inexistente não falha", async () => {
  await limparOrfaosDaConta("sem-pasta-nenhuma");
});
