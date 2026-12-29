import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, pecaPronta, resetar, semear, vencer } from "./helpers.js";
import { prepararToken } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  await prepararToken("outraconta");
});

const peca = async (id: string) =>
  (await pool.query<{ estado: string; erro: string | null; publicando_ate: Date | null }>(
    "SELECT estado, erro, publicando_ate FROM peca WHERE id = $1", [id],
  )).rows[0]!;

test("peça vencida vira publicando com lease; peça futura fica programada", async () => {
  const vencida = await pecaPronta(app, "Ter-1900");
  const futura = await pecaPronta(app, "Qua-1900");
  await vencer(vencida.pecaId);
  const ids = await reivindicarPublicacoes(new Date());
  assert.deepEqual(ids, [vencida.pecaId]);
  const p = await peca(vencida.pecaId);
  assert.equal(p.estado, "publicando");
  assert.ok(p.publicando_ate!.getTime() > Date.now() + 19 * 60_000);
  assert.equal((await peca(futura.pecaId)).estado, "programada");
  assert.deepEqual(await reivindicarPublicacoes(new Date()), [], "não reivindica duas vezes");
});

test("publicar_em da peça vence o horário da ocorrência", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET publicar_em = now() - interval '1 minute' WHERE id = $1", [pecaId]);
  assert.deepEqual(await reivindicarPublicacoes(new Date()), [pecaId]);
});

test("atraso de 59 min publica; de 61 min falha e avisa", async () => {
  const a = await pecaPronta(app, "Ter-1900");
  const b = await pecaPronta(app, "Qua-1900");
  const agora = new Date(); // fixo: os horários e a reivindicação partem do mesmo instante
  await vencer(a.pecaId, 59, agora);
  await vencer(b.pecaId, 61, agora);
  assert.deepEqual(await reivindicarPublicacoes(agora), [a.pecaId]);
  const pb = await peca(b.pecaId);
  assert.equal(pb.estado, "falhou");
  assert.match(pb.erro!, /atraso de 61 min/);
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'publicacao_falhou' AND peca_id = $1", [b.pecaId]);
  assert.equal(ev.rows[0]!.nivel, "erro");
});

test("conta que deixou de publicar, modo aprovar e token inválido não publicam", async () => {
  const casos: [string, string, RegExp][] = [
    ["UPDATE conta SET modo = 'ensaio' WHERE id = 'outraconta'", "aviso", /modo ensaio/],
    ["UPDATE conta SET ativa = false WHERE id = 'outraconta'", "aviso", /inativa/],
    ["UPDATE conta SET modo = 'aprovar' WHERE id = 'outraconta'", "aviso", /aprovação chega na fase 3/],
    ["UPDATE conta SET token_estado = 'invalido' WHERE id = 'outraconta'", "erro", /token do Instagram está invalido/],
  ];
  for (const [sql, nivel, motivo] of casos) {
    await resetar();
    await semear();
    await prepararToken("outraconta");
    const { pecaId } = await pecaPronta(app);
    await vencer(pecaId);
    await pool.query(sql);
    assert.deepEqual(await reivindicarPublicacoes(new Date()), [], sql);
    const p = await peca(pecaId);
    assert.equal(p.estado, "falhou", sql);
    assert.match(p.erro!, motivo, sql);
    const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'publicacao_falhou' AND peca_id = $1", [pecaId]);
    assert.equal(ev.rows[0]!.nivel, nivel, sql);
  }
});

test("modo veto publica; peça vetada não; vetar depois de reivindicada responde 409", async () => {
  await pool.query("UPDATE conta SET modo = 'veto' WHERE id = 'outraconta'");
  const vetada = await pecaPronta(app, "Ter-1900");
  const segue = await pecaPronta(app, "Qua-1900");
  const cookie = await entrar(app);
  assert.equal((await app.inject({ method: "POST", url: `/api/pecas/${vetada.pecaId}/vetar`, headers: { cookie } })).statusCode, 200);
  await vencer(vetada.pecaId);
  await vencer(segue.pecaId);
  assert.deepEqual(await reivindicarPublicacoes(new Date()), [segue.pecaId]);
  assert.equal((await peca(vetada.pecaId)).estado, "vetada");
  const tarde = await app.inject({ method: "POST", url: `/api/pecas/${segue.pecaId}/vetar`, headers: { cookie } });
  assert.equal(tarde.statusCode, 409);
});

test("atraso de 60 min + 1 s já falha (comparação em ms, não em minutos inteiros)", async () => {
  const { pecaId } = await pecaPronta(app);
  const agora = new Date();
  await pool.query(
    `UPDATE ocorrencia o SET horario = $2::timestamptz - interval '60 minutes 1 second'
       FROM peca pc WHERE pc.ocorrencia_id = o.id AND pc.id = $1`,
    [pecaId, agora],
  );
  assert.deepEqual(await reivindicarPublicacoes(agora), []);
  const p = await peca(pecaId);
  assert.equal(p.estado, "falhou");
  assert.match(p.erro!, /atraso de 60 min/);
});

test("peça com conferir_a_mao não é reivindicada", async () => {
  const { pecaId } = await pecaPronta(app);
  await vencer(pecaId);
  await pool.query("UPDATE peca SET conferir_a_mao = true WHERE id = $1", [pecaId]);
  assert.deepEqual(await reivindicarPublicacoes(new Date()), []);
  assert.equal((await peca(pecaId)).estado, "programada");
});
