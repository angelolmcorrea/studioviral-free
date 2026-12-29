import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel, vencer } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { IgFalso, depsTeste, prepararToken } from "./ig-falso.js";
import { prepararTikTok, TikTokFalso, depsTikTokTeste } from "./tiktok-falso.js";
import { tick, type DepsTick } from "../src/relogio/tick.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

function depsDoTick(ig: IgFalso, tt: TikTokFalso | null): DepsTick & { tarefas: Promise<unknown>[] } {
  const tarefas: Promise<unknown>[] = [];
  return { ...depsTeste(ig), avisar: null, despachar: (t) => { tarefas.push(t()); }, tiktok: tt ? depsTikTokTeste(tt) : undefined, tarefas };
}

test("uma volta publica o reel no Instagram e no TikTok, cada um no seu passo", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await vencer(pecaId);
  const ig = new IgFalso();
  const tt = new TikTokFalso();
  const d = depsDoTick(ig, tt);
  await tick(new Date(), d);
  await Promise.all(d.tarefas);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId]);
  assert.equal(p.rows[0]!.estado, "publicada");
  const t = await pool.query<{ estado: string }>("SELECT estado FROM publicacao_tiktok WHERE peca_id = $1", [pecaId]);
  assert.equal(t.rows[0]!.estado, "publicada");
  assert.equal(tt.vezes("iniciarVideo"), 1);
  await app.close();
});

test("TikTok quebrado não derruba o Instagram", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await vencer(pecaId);
  const tt = new TikTokFalso();
  tt.falhar("creatorInfo", new Error("TikTok fora do ar"));
  const d = depsDoTick(new IgFalso(), tt);
  await tick(new Date(), d);
  await Promise.all(d.tarefas);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId]);
  assert.equal(p.rows[0]!.estado, "publicada");
  const t = await pool.query<{ estado: string }>("SELECT estado FROM publicacao_tiktok WHERE peca_id = $1", [pecaId]);
  assert.equal(t.rows[0]!.estado, "falhou");
  await app.close();
});

test("sem deps de TikTok no tick, nada do TikTok roda e a linha fica pendente", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await vencer(pecaId);
  const d = depsDoTick(new IgFalso(), null);
  await tick(new Date(), d);
  await Promise.all(d.tarefas);
  const t = await pool.query<{ estado: string }>("SELECT estado FROM publicacao_tiktok WHERE peca_id = $1", [pecaId]);
  assert.equal(t.rows[0]!.estado, "pendente");
  await app.close();
});

test("a volta renova o token do TikTok que vence em menos de 6 h", async () => {
  await prepararTikTok("outraconta", new Date(Date.now() - 20 * 3_600_000)); // emitido há 20 h: faltam 4 h
  const tt = new TikTokFalso();
  const d = depsDoTick(new IgFalso(), tt);
  await tick(new Date(), d);
  assert.equal(tt.vezes("renovar"), 1);
});
