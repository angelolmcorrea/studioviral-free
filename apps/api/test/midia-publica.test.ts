import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { encerrar, novoApp, pecaDeReel, pecaPronta, resetar, semear, JPEG, MP4 } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { dirPeca } from "../src/fila/deposito.js";
import { converterParaJpeg, prepararMidias, revogarLinks } from "../src/publicacao/midia-publica.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

const copiar = (o: string, d: string): Promise<void> => copyFile(o, d);
const caminho = (url: string): string => new URL(url).pathname;

test("converterParaJpeg transforma PNG de verdade em JPEG", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "sv-jpeg-"));
  const png = path.join(dir, "a.png");
  await sharp({ create: { width: 40, height: 50, channels: 4, background: { r: 0, g: 163, b: 196, alpha: 0.5 } } }).png().toFile(png);
  const jpg = path.join(dir, "a.ig.jpeg");
  await converterParaJpeg(png, jpg);
  const b = await readFile(jpg);
  assert.deepEqual([...b.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  const meta = await sharp(jpg).metadata();
  assert.equal(meta.format, "jpeg");
  assert.equal(meta.width, 40);
});

test("carrossel: cada PNG ganha um link .jpg público que serve JPEG sem login", async () => {
  const { pecaId } = await pecaPronta(app);
  const midias = await prepararMidias(pecaId, new Date(), copiar);
  assert.equal(midias.length, 2);
  for (const m of midias) {
    assert.match(m.url, /^https:\/\/sv\.teste\/api\/publico\/midia\/[A-Za-z0-9_-]{43}\.jpg$/);
    const r = await app.inject({ method: "GET", url: caminho(m.url) });
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers["content-type"], "image/jpeg");
    assert.equal(r.headers["cache-control"], "no-store");
    assert.equal(Number(r.headers["content-length"]), r.rawPayload.length);
  }
  const { rows } = await pool.query("SELECT token_sha256 FROM link_midia WHERE peca_id = $1", [pecaId]);
  assert.equal(rows.length, 2);
  assert.ok(!midias.some((m) => m.url.includes(rows[0]!.token_sha256)), "o banco guarda só o hash");
});

test("reel: o link é .mp4 e serve o vídeo", async () => {
  const { pecaId } = await pecaDeReel(app);
  const [m] = await prepararMidias(pecaId, new Date(), copiar);
  assert.match(m!.url, /\.mp4$/);
  const r = await app.inject({ method: "GET", url: caminho(m!.url) });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers["content-type"], "video/mp4");
  assert.deepEqual(r.rawPayload, MP4);
});

test("link vencido, revogado, com extensão trocada ou inventado responde 404", async () => {
  const { pecaId } = await pecaPronta(app);
  const [m] = await prepararMidias(pecaId, new Date(Date.now() - 3 * 60 * 60 * 1000), copiar); // criado há 3 h
  assert.equal((await app.inject({ method: "GET", url: caminho(m!.url) })).statusCode, 404);

  const [n] = await prepararMidias(pecaId, new Date(), copiar);
  assert.equal((await app.inject({ method: "GET", url: caminho(n!.url).replace(/\.jpg$/, ".mp4") })).statusCode, 404);
  await revogarLinks(pecaId);
  assert.equal((await app.inject({ method: "GET", url: caminho(n!.url) })).statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: "/api/publico/midia/nada.jpg" })).statusCode, 404);
});

test("peça já em JPEG não é convertida", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE midia SET tipo = 'jpeg' WHERE peca_id = $1", [pecaId]);
  for (const o of [1, 2]) await writeFile(path.join(dirPeca(pecaId), `${o}.jpeg`), JPEG);
  let chamadas = 0;
  await prepararMidias(pecaId, new Date(), async () => { chamadas++; });
  assert.equal(chamadas, 0);
});
