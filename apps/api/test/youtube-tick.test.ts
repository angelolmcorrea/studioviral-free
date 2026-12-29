import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel, vencer } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { IgFalso, depsTeste, prepararToken } from "./ig-falso.js";
import { prepararTikTok, TikTokFalso, depsTikTokTeste } from "./tiktok-falso.js";
import { prepararYoutube, YoutubeFalso, depsYoutubeTeste } from "./youtube-falso.js";
import { ErroYoutube } from "../src/youtube/cliente.js";
import { tick, type DepsTick } from "../src/relogio/tick.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

function depsDoTick(ig: IgFalso, yt: YoutubeFalso | null, tt: TikTokFalso | null = null): DepsTick & { tarefas: Promise<unknown>[] } {
  const tarefas: Promise<unknown>[] = [];
  return {
    ...depsTeste(ig), avisar: null, despachar: (t) => { tarefas.push(t()); },
    tiktok: tt ? depsTikTokTeste(tt) : undefined, youtube: yt ? depsYoutubeTeste(yt) : undefined, tarefas,
  };
}

test("uma volta publica o reel no Instagram, no TikTok e no YouTube, cada um no seu passo", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await prepararYoutube("outraconta");
  await vencer(pecaId);
  const yt = new YoutubeFalso();
  const d = depsDoTick(new IgFalso(), yt, new TikTokFalso());
  await tick(new Date(), d);
  await Promise.all(d.tarefas);
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId])).rows[0]!.estado, "publicada");
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM publicacao_tiktok WHERE peca_id = $1", [pecaId])).rows[0]!.estado, "publicada");
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM publicacao_youtube WHERE peca_id = $1", [pecaId])).rows[0]!.estado, "publicada");
  assert.equal(yt.vezes("abrirSessao"), 1);
  await app.close();
});

test("YouTube quebrado não derruba o Instagram nem o TikTok", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await prepararYoutube("outraconta");
  await vencer(pecaId);
  const yt = new YoutubeFalso();
  yt.falhar("abrirSessao", new ErroYoutube("YouTube fora do ar", null, 503));
  const d = depsDoTick(new IgFalso(), yt, new TikTokFalso());
  await tick(new Date(), d);
  await Promise.all(d.tarefas);
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId])).rows[0]!.estado, "publicada");
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM publicacao_tiktok WHERE peca_id = $1", [pecaId])).rows[0]!.estado, "publicada");
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM publicacao_youtube WHERE peca_id = $1", [pecaId])).rows[0]!.estado, "falhou");
  await app.close();
});

test("conta sem YouTube conectado não ganha linha; sem deps.youtube o relógio segue igual", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await vencer(pecaId);
  const d = depsDoTick(new IgFalso(), null);
  await tick(new Date(), d);
  await Promise.all(d.tarefas);
  assert.equal((await pool.query("SELECT 1 FROM publicacao_youtube")).rowCount, 0);
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId])).rows[0]!.estado, "publicada");
  await app.close();
});
