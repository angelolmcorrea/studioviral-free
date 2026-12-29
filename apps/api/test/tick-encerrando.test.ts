import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, pecaPronta, resetar, semear, vencer } from "./helpers.js";
import { IgFalso, depsTeste, prepararToken } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { tick, type DepsTick } from "../src/relogio/tick.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  await prepararToken("outraconta");
});

function deps(pausado: boolean) {
  const tarefas: Promise<unknown>[] = [];
  const d: DepsTick = {
    ...depsTeste(new IgFalso()),
    avisar: null,
    despachar: (t) => { tarefas.push(t()); },
    pausado: () => pausado,
  };
  return { d, tarefas };
}

async function estado(id: string): Promise<string> {
  const r = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [id]);
  return r.rows[0]!.estado;
}

test("pausado: a peça vencida segue programada para o próximo processo", async () => {
  const { pecaId } = await pecaPronta(app);
  await vencer(pecaId);
  const { d, tarefas } = deps(true);
  const r = await tick(new Date(), d);
  assert.equal(r.publicacoes, 0);
  assert.equal(tarefas.length, 0);
  assert.equal(await estado(pecaId), "programada");
});

test("não pausado: a mesma peça é reivindicada", async () => {
  const { pecaId } = await pecaPronta(app);
  await vencer(pecaId);
  const { d, tarefas } = deps(false);
  const r = await tick(new Date(), d);
  assert.equal(r.publicacoes, 1);
  await Promise.all(tarefas);
  assert.notEqual(await estado(pecaId), "programada");
});

test("pausado: a recuperação não é reivindicada", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query(
    "UPDATE peca SET estado = 'publicando', publicando_ate = now() - interval '1 minute', publicacao_iniciada_em = now() - interval '25 minutes' WHERE id = $1",
    [pecaId],
  );
  const { d, tarefas } = deps(true);
  const r = await tick(new Date(), d);
  assert.equal(r.recuperadas, 0);
  assert.equal(r.coletas, 0);
  assert.equal(tarefas.length, 0);
  assert.equal(await estado(pecaId), "publicando");
});
