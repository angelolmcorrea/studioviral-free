import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { tick, type DepsTick } from "../src/relogio/tick.js";
import { IgFalso, depsTeste, postFalso, prepararToken } from "./ig-falso.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
  await prepararToken("outraconta");
});

function deps(ig: IgFalso) {
  const tarefas: Promise<unknown>[] = [];
  const d: DepsTick = { ...depsTeste(ig), avisar: null, despachar: (t) => { tarefas.push(t()); } };
  return { d, tarefas };
}

const H = 3_600_000;
const AGORA = new Date("2026-11-10T12:00:00Z"); // 09:00 em SP

test("o tick despacha a coleta da conta 1x por dia e a dos posts de hora em hora", async () => {
  const ig = new IgFalso();
  ig.posts = [postFalso("m1", 3, AGORA)];
  const { d, tarefas } = deps(ig);

  const r1 = await tick(AGORA, d);
  assert.equal(r1.coletas, 2, "conta + posts do Outra Conta");
  await Promise.all(tarefas);
  assert.equal(ig.vezes("seguidores"), 1);
  const linhas = await pool.query("SELECT 1 FROM metrica_post WHERE media_id = 'm1'");
  assert.equal(linhas.rowCount, 1);

  assert.equal((await tick(new Date(AGORA.getTime() + 60_000), d)).coletas, 0, "um minuto depois");
  const r3 = await tick(new Date(AGORA.getTime() + H), d);
  assert.equal(r3.coletas, 1, "só os posts: a conta já foi coletada hoje");
  await Promise.all(tarefas);
  assert.equal(ig.vezes("seguidores"), 1);

  assert.equal((await tick(new Date("2026-11-11T08:30:00Z"), d)).coletas, 1, "05:30 do dia seguinte: só posts");
  await Promise.all(tarefas);
  assert.equal((await tick(new Date("2026-11-11T09:00:00Z"), d)).coletas, 1, "06:00: a conta do dia novo");
  await Promise.all(tarefas);
  assert.equal(ig.vezes("seguidores"), 2);
});
