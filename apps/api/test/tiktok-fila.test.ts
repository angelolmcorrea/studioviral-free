import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel, pecaPronta, vencer } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { prepararToken } from "./ig-falso.js";
import { prepararTikTok } from "./tiktok-falso.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const linhas = async () => (await pool.query<{ peca_id: string; estado: string; conta_id: string }>("SELECT peca_id, estado, conta_id FROM publicacao_tiktok")).rows;

test("reel de conta com TikTok conectado nasce com linha pendente", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  assert.deepEqual(await linhas(), [{ peca_id: pecaId, estado: "pendente", conta_id: "outraconta" }]);
  await app.close();
});

test("conta sem TikTok conectado não gera linha", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  assert.deepEqual(await linhas(), []);
  await app.close();
});

test("carrossel não gera linha (TikTok só recebe reel)", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaPronta(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  assert.deepEqual(await linhas(), []);
  await app.close();
});

test("peça que o Instagram não publica (token do Instagram inválido) não gera linha", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararTikTok("outraconta"); // sem token do Instagram: a reivindicação falha a peça
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  assert.deepEqual(await linhas(), []);
  await app.close();
});

test("segunda reivindicação reabre uma linha 'falhou', mas não mexe em 'conferir_a_mao'", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  await pool.query("UPDATE publicacao_tiktok SET estado = 'falhou', erro = 'x' WHERE peca_id = $1", [pecaId]);
  await pool.query("UPDATE peca SET estado = 'programada' WHERE id = $1", [pecaId]);
  await reivindicarPublicacoes(new Date());
  assert.equal((await linhas())[0]!.estado, "pendente");
  await pool.query("UPDATE publicacao_tiktok SET estado = 'conferir_a_mao' WHERE peca_id = $1", [pecaId]);
  await pool.query("UPDATE peca SET estado = 'programada' WHERE id = $1", [pecaId]);
  await reivindicarPublicacoes(new Date());
  assert.equal((await linhas())[0]!.estado, "conferir_a_mao");
  await app.close();
});
