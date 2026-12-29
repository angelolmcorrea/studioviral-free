import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, pecaPronta, resetar, semear, vencer } from "./helpers.js";
import { IgFalso, depsTeste, prepararToken } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { registrarEvento } from "../src/db/eventos.js";
import { tick, type DepsTick } from "../src/relogio/tick.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  await prepararToken("outraconta");
});

function deps(ig: IgFalso) {
  const tarefas: Promise<unknown>[] = [];
  const avisos: string[] = [];
  const d: DepsTick = {
    ...depsTeste(ig),
    avisar: async (_t, m) => { avisos.push(m); },
    despachar: (t) => { tarefas.push(t()); },
  };
  return { d, tarefas, avisos };
}

test("o tick reivindica, despacha e a peça sai publicada", async () => {
  const { pecaId } = await pecaPronta(app);
  await vencer(pecaId);
  const ig = new IgFalso();
  const { d, tarefas } = deps(ig);
  const r = await tick(new Date(), d);
  assert.equal(r.publicacoes, 1);
  await Promise.all(tarefas);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId]);
  assert.equal(p.rows[0]!.estado, "publicada");
});

test("o tick recupera a publicação com lease vencido", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query(
    "UPDATE peca SET estado = 'publicando', publicando_ate = now() - interval '1 minute', publicacao_iniciada_em = now() - interval '25 minutes' WHERE id = $1",
    [pecaId],
  );
  const { d, tarefas } = deps(new IgFalso());
  const r = await tick(new Date(), d);
  assert.equal(r.recuperadas, 1);
  await Promise.all(tarefas);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId]);
  assert.equal(p.rows[0]!.estado, "programada", "sem contêiner: volta para a fila da próxima volta");
});

test("o tick manda os erros para o ntfy", async () => {
  await registrarEvento({ nivel: "erro", tipo: "x", mensagem: "algo quebrou" });
  const { d, avisos } = deps(new IgFalso());
  const r = await tick(new Date(), d);
  // A volta também materializa a grade de verdade e pode gerar outros erros conforme a hora em que roda.
  assert.ok(r.notificados >= 1);
  assert.ok(avisos.includes("algo quebrou"));
});

// Estraga só a materialização da grade: todo INSERT em ocorrencia estoura.
async function quebrarGrade(): Promise<void> {
  await pool.query(`CREATE OR REPLACE FUNCTION falha_teste() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'grade quebrada de propósito'; END $$ LANGUAGE plpgsql`);
  await pool.query("CREATE TRIGGER falha_teste BEFORE INSERT ON ocorrencia FOR EACH ROW EXECUTE FUNCTION falha_teste()");
}
const consertarGrade = (): Promise<unknown> => pool.query("DROP TRIGGER IF EXISTS falha_teste ON ocorrencia");

test("um passo da grade (ocorrencias) que falha não impede a publicação nem os avisos", async () => {
  const { pecaId } = await pecaPronta(app);
  await vencer(pecaId);
  await registrarEvento({ nivel: "erro", tipo: "x", mensagem: "algo quebrou" });
  const { d, tarefas, avisos } = deps(new IgFalso());
  await quebrarGrade();
  try {
    const r = await tick(new Date(), d);
    assert.equal(r.publicacoes, 1, "a peça vencida ainda é reivindicada");
    await Promise.all(tarefas);
    const p = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId]);
    assert.equal(p.rows[0]!.estado, "publicada");
    assert.ok(avisos.includes("algo quebrou"), "enviarAvisos roda mesmo assim");
    assert.ok(avisos.some((m) => m.startsWith("Passo ocorrencias do relógio falhou")), "a própria falha vai ao celular");
  } finally {
    await consertarGrade();
  }
});

test("a falha persistente de um passo registra um evento só, não um por volta", async () => {
  const { d } = deps(new IgFalso());
  await quebrarGrade();
  try {
    await tick(new Date(), d);
    await tick(new Date(), d);
  } finally {
    await consertarGrade();
  }
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'relogio_passo_falhou' AND mensagem LIKE 'Passo ocorrencias%'");
  assert.equal(ev.rowCount, 1);
  assert.equal(ev.rows[0]!.nivel, "erro");
});

test("passosFalhos conta os passos do relógio que falharam; volta sã dá zero", async () => {
  const { d } = deps(new IgFalso());
  assert.equal((await tick(new Date(), d)).passosFalhos, 0);
  await quebrarGrade();
  try {
    assert.ok((await tick(new Date(), d)).passosFalhos >= 1);
  } finally {
    await consertarGrade();
  }
});
