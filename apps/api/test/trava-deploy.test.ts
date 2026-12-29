import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, pecaPronta, resetar, semear } from "./helpers.js";
import { publicando } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { motivoParaNaoDeployar } from "../src/db/trava-deploy.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

test("sem peça nenhuma, o deploy está livre", async () => {
  assert.equal(await motivoParaNaoDeployar(new Date()), null);
});

test("peça em publicação bloqueia", async () => {
  await publicando(app, "carrossel");
  assert.match((await motivoParaNaoDeployar(new Date()))!, /em publicação/);
});

test("peça programada para daqui a 10 min bloqueia", async () => {
  const { ocorrenciaId } = await pecaPronta(app);
  await pool.query("UPDATE ocorrencia SET horario = now() + interval '10 minutes' WHERE id = $1", [ocorrenciaId]);
  assert.match((await motivoParaNaoDeployar(new Date()))!, /daqui a (9|10) min/);
});

test("peça programada para daqui a 60 min não bloqueia", async () => {
  const { ocorrenciaId } = await pecaPronta(app);
  await pool.query("UPDATE ocorrencia SET horario = now() + interval '60 minutes' WHERE id = $1", [ocorrenciaId]);
  assert.equal(await motivoParaNaoDeployar(new Date()), null);
});

test("peça programada com o horário já vencido (ainda não publicada) bloqueia", async () => {
  const { ocorrenciaId } = await pecaPronta(app);
  await pool.query("UPDATE ocorrencia SET horario = now() - interval '3 minutes' WHERE id = $1", [ocorrenciaId]);
  assert.match((await motivoParaNaoDeployar(new Date()))!, /há 3 min/);
});

test("peça em ensaio (não publica) não bloqueia", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET estado = 'ensaio' WHERE id = $1", [pecaId]);
  await pool.query("UPDATE ocorrencia SET horario = now() + interval '5 minutes' WHERE id = $1", [ocorrenciaId]);
  assert.equal(await motivoParaNaoDeployar(new Date()), null);
});

test("peça marcada para conferir à mão não bloqueia (o relógio não a publica)", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET conferir_a_mao = true WHERE id = $1", [pecaId]);
  await pool.query("UPDATE ocorrencia SET horario = now() + interval '5 minutes' WHERE id = $1", [ocorrenciaId]);
  assert.equal(await motivoParaNaoDeployar(new Date()), null);
});
