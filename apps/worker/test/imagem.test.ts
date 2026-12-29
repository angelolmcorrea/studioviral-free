import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import sharp from "sharp";
import path from "node:path";
import { conferirImagem } from "../src/motor/imagem.js";
import { pastaTemp } from "./tmp.js";
import { pngRuido, pngSolido } from "./util-imagem.js";

const tmp = async (n: string) => path.join(await pastaTemp("img"), n);

test("imagem com conteúdo e tamanho certo passa", async () => {
  const a = await tmp("ok.png");
  await pngRuido(a);
  assert.equal(await conferirImagem(a, 1080, 1350), "");
});

test("imagem de uma cor só é 'quase vazia'", async () => {
  const a = await tmp("vazia.png");
  await pngSolido(a);
  assert.match(await conferirImagem(a, 1080, 1350), /quase vazia/);
});

// Regressão de 22/11: slide de texto curto sobre fundo liso foi reprovado ("só 5 cores") duas vezes.
test("slide de fundo liso com texto curto passa", async () => {
  const a = await tmp("texto.png");
  const barra = (w: number, h: number, cor: string) => sharp({ create: { width: w, height: h, channels: 3, background: cor } }).png().toBuffer();
  await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#181818" } })
    .composite([
      { input: await barra(600, 50, "#F4F4F4"), left: 210, top: 620 },
      { input: await barra(500, 40, "#D9A441"), left: 210, top: 700 },
    ])
    .png().toFile(a);
  assert.equal(await conferirImagem(a, 1080, 1350), "");
});

test("tamanho errado e arquivo ausente reprovam", async () => {
  const a = await tmp("quadrada.png");
  await pngRuido(a, 1080, 1080);
  assert.match(await conferirImagem(a, 1080, 1350), /tamanho 1080x1080/);
  assert.match(await conferirImagem(path.join(path.dirname(a), "nao-existe.png"), 1080, 1350), /não gerou/);
});

// Entre rodadas o Chrome regrava o mesmo PNG e o motor apaga a entrega: o sharp não pode segurar
// o arquivo nem devolver o resultado da versão anterior (cache do libvips por nome de arquivo).
test("depois de conferir, o mesmo arquivo pode ser regravado, relido de verdade e apagado", async () => {
  const a = await tmp("rodada.png");
  await pngRuido(a);
  assert.equal(await conferirImagem(a, 1080, 1350), "");
  // regrava por fora do sharp, como o Chrome faz
  const solido = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#F9F9FA" } }).png().toBuffer();
  await writeFile(a, solido);
  assert.match(await conferirImagem(a, 1080, 1350), /quase vazia/);
  await rm(a);
  assert.equal(existsSync(a), false);
});

test("o módulo desliga o cache do sharp (no Windows ele segura o arquivo aberto)", () => {
  const c = sharp.cache();
  assert.deepEqual([c.files.max, c.items.max], [0, 0]);
});
