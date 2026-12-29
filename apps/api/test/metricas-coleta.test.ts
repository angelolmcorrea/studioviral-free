import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { ErroIg } from "../src/instagram/cliente.js";
import { diaSP } from "../src/lib/datas.js";
import { IgFalso, depsTeste, postFalso, prepararToken } from "./ig-falso.js";
import {
  coletarConta, coletarPosts, executarColetaConta, executarColetaPosts, reivindicarColetas,
} from "../src/metricas/coleta.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
  await prepararToken("outraconta");
});

const MIN = 60_000;
// 10/11/2026 09:00 em São Paulo.
const AGORA = new Date("2026-11-10T12:00:00Z");

test("reivindica só conta com token; posts de hora em hora", async () => {
  const r1 = await reivindicarColetas(AGORA);
  assert.deepEqual(r1.posts, ["outraconta"], "lojaexemplo não tem token");
  assert.deepEqual((await reivindicarColetas(new Date(AGORA.getTime() + 59 * MIN))).posts, []);
  assert.deepEqual((await reivindicarColetas(new Date(AGORA.getTime() + 60 * MIN))).posts, ["outraconta"]);
});

test("conta: só a partir das 06:00 de SP, uma vez por dia concluída, retenta em 1 h", async () => {
  assert.deepEqual((await reivindicarColetas(new Date("2026-11-10T08:59:00Z"))).conta, [], "05:59 em SP");
  assert.deepEqual((await reivindicarColetas(new Date("2026-11-10T09:00:00Z"))).conta, ["outraconta"]);
  assert.deepEqual((await reivindicarColetas(new Date("2026-11-10T09:30:00Z"))).conta, [], "tentou há 30 min");
  assert.deepEqual((await reivindicarColetas(new Date("2026-11-10T10:00:00Z"))).conta, ["outraconta"], "não concluiu: retenta");
  await pool.query("UPDATE conta SET metricas_conta_dia = '2026-11-10' WHERE id = 'outraconta'");
  assert.deepEqual((await reivindicarColetas(new Date("2026-11-10T20:00:00Z"))).conta, [], "concluída hoje");
  assert.deepEqual((await reivindicarColetas(new Date("2026-11-11T09:00:00Z"))).conta, ["outraconta"], "dia seguinte");
});

test("conta inválida ou inativa não é reivindicada", async () => {
  await pool.query("UPDATE conta SET token_estado = 'invalido' WHERE id = 'outraconta'");
  assert.deepEqual(await reivindicarColetas(AGORA), { conta: [], posts: [] });
});

test("coletarPosts grava só os posts da janela, com o retrato do dia de SP", async () => {
  const ig = new IgFalso();
  ig.posts = [postFalso("novo", 2, AGORA), postFalso("tres-dias", 72, AGORA), postFalso("oito-dias", 192, AGORA), postFalso("velho", 960, AGORA)];
  ig.numerosPost.set("novo", { alcance: 40, curtidas: 3, comentarios: 1, salvos: 0, compartilhamentos: 2, views: 90 });
  const r = await coletarPosts("outraconta", AGORA, depsTeste(ig), { deDias: 0, ateDias: 7 });
  assert.deepEqual(r, { posts: 2, falhas: [] });
  assert.deepEqual(ig.postsConsultados, ["novo", "tres-dias"]);
  const m = await pool.query("SELECT media_id, to_char(dia, 'YYYY-MM-DD') AS dia, alcance, views, origem FROM metrica_post ORDER BY media_id");
  assert.deepEqual(m.rows, [
    { media_id: "novo", dia: "2026-11-10", alcance: 40, views: 90, origem: "api" },
    { media_id: "tres-dias", dia: "2026-11-10", alcance: 1, views: 1, origem: "api" },
  ]);
  const p = (await pool.query("SELECT conta_id, tipo, legenda FROM post_ig WHERE media_id = 'novo'")).rows[0];
  assert.deepEqual(p, { conta_id: "outraconta", tipo: "REELS", legenda: "Legenda de novo" });
});

test("coletarPosts: falha num post não para os outros; 190 aborta", async () => {
  const ig = new IgFalso();
  ig.posts = [postFalso("a", 1, AGORA), postFalso("b", 2, AGORA)];
  ig.falhar("insightsPost", new ErroIg("Instagram API [insights post]: métrica indisponível (código 100)", 100, 400));
  const r = await coletarPosts("outraconta", AGORA, depsTeste(ig), { deDias: 0, ateDias: 7 });
  assert.equal(r.posts, 1);
  assert.equal(r.falhas.length, 1);
  assert.match(r.falhas[0]!, /^a: /);
  ig.falhar("insightsPost", new ErroIg("token expirado (código 190)", 190, 400));
  await assert.rejects(coletarPosts("outraconta", AGORA, depsTeste(ig), { deDias: 0, ateDias: 7 }), (e) => e instanceof ErroIg && e.tokenInvalido);
});

test("coletarConta grava seguidores hoje, ontem e anteontem, posts de 7 a 30 dias e marca o dia", async () => {
  await pool.query("UPDATE conta SET metricas_conta_dia = '2026-11-09' WHERE id = 'outraconta'");
  const ig = new IgFalso();
  ig.seguidoresAgora = 70;
  ig.contaPorDia.set("2026-11-09", { alcance: 300, views: 400, visitasPerfil: 5, contasEngajadas: 7 });
  ig.tipoPorDia.set("2026-11-09", { seguidores: 30, naoSeguidores: 270 });
  ig.posts = [postFalso("novo", 2, AGORA), postFalso("dez-dias", 240, AGORA), postFalso("velho", 960, AGORA)];
  const r = await coletarConta("outraconta", AGORA, depsTeste(ig));
  assert.deepEqual(r, { dias: 2, posts: 1, falhas: [] });
  assert.deepEqual(ig.diasPedidos, ["2026-11-09", "2026-11-08"]);
  assert.deepEqual(ig.postsConsultados, ["dez-dias"]);
  const l = await pool.query(
    `SELECT to_char(dia, 'YYYY-MM-DD') AS dia, seguidores, alcance, alcance_seguidores, alcance_nao_seguidores, views, visitas_perfil, contas_engajadas
       FROM metrica_conta_dia WHERE conta_id = 'outraconta' ORDER BY dia`,
  );
  assert.deepEqual(l.rows, [
    { dia: "2026-11-08", seguidores: null, alcance: 0, alcance_seguidores: 0, alcance_nao_seguidores: 0, views: 0, visitas_perfil: 0, contas_engajadas: 0 },
    { dia: "2026-11-09", seguidores: null, alcance: 300, alcance_seguidores: 30, alcance_nao_seguidores: 270, views: 400, visitas_perfil: 5, contas_engajadas: 7 },
    { dia: "2026-11-10", seguidores: 70, alcance: null, alcance_seguidores: null, alcance_nao_seguidores: null, views: null, visitas_perfil: null, contas_engajadas: null },
  ]);
  const c = (await pool.query("SELECT to_char(metricas_conta_dia, 'YYYY-MM-DD') AS d FROM conta WHERE id = 'outraconta'")).rows[0];
  assert.equal(c.d, "2026-11-10");
});

test("coletarConta: conta nova recupera 28 dias", async () => {
  const ig = new IgFalso();
  const r = await coletarConta("outraconta", AGORA, depsTeste(ig));
  assert.equal(r.dias, 28);
  assert.equal(ig.diasPedidos.length, 28);
  assert.equal(ig.diasPedidos[0], "2026-11-09");
  assert.equal(ig.diasPedidos[27], "2026-10-13");
});

test("coletarConta: última coleta há 5 dias recupera 5 dias; 40 dias atrás limita em 28", async () => {
  await pool.query("UPDATE conta SET metricas_conta_dia = '2026-11-05' WHERE id = 'outraconta'");
  const ig = new IgFalso();
  const r = await coletarConta("outraconta", AGORA, depsTeste(ig));
  assert.equal(r.dias, 5);
  assert.deepEqual(ig.diasPedidos, ["2026-11-09", "2026-11-08", "2026-11-07", "2026-11-06", "2026-11-05"]);
  await pool.query("UPDATE conta SET metricas_conta_dia = '2026-10-01' WHERE id = 'outraconta'");
  const ig2 = new IgFalso();
  assert.equal((await coletarConta("outraconta", AGORA, depsTeste(ig2))).dias, 28);
});

test("coletarConta que falha no meio não marca o dia", async () => {
  const ig = new IgFalso();
  ig.falhar("insightsConta", new ErroIg("Instagram API [insights conta]: sem resposta", null, null));
  await assert.rejects(coletarConta("outraconta", AGORA, depsTeste(ig)));
  const c = (await pool.query("SELECT metricas_conta_dia FROM conta WHERE id = 'outraconta'")).rows[0];
  assert.equal(c.metricas_conta_dia, null);
});

test("executar: 190 marca o token inválido; outra falha vira um aviso só a cada 24 h; nunca lança", async () => {
  const ig = new IgFalso();
  ig.falhar("listarPosts", new ErroIg("Instagram API [media lista]: sem resposta", null, null), 2);
  await executarColetaPosts("outraconta", AGORA, depsTeste(ig));
  await executarColetaPosts("outraconta", AGORA, depsTeste(ig));
  const av = await pool.query("SELECT nivel, mensagem FROM evento WHERE tipo = 'metricas_falhou' AND conta_id = 'outraconta'");
  assert.equal(av.rowCount, 1);
  assert.equal(av.rows[0].nivel, "aviso");
  assert.match(av.rows[0].mensagem, /posts/);
  ig.falhar("seguidores", new ErroIg("token inválido (código 190)", 190, 400));
  await executarColetaConta("outraconta", AGORA, depsTeste(ig));
  const c = (await pool.query("SELECT token_estado FROM conta WHERE id = 'outraconta'")).rows[0];
  assert.equal(c.token_estado, "invalido");
});

test("executar: aviso parcial e falha total não se escondem (tipos separados)", async () => {
  const ig = new IgFalso();
  ig.posts = [postFalso("a", 1, AGORA)];
  ig.falhar("insightsPost", new ErroIg("Instagram API [insights post]: erro (código 100)", 100, 400));
  await executarColetaPosts("outraconta", AGORA, depsTeste(ig));
  const ig2 = new IgFalso();
  ig2.falhar("listarPosts", new ErroIg("Instagram API [media lista]: sem resposta", null, null));
  await executarColetaPosts("outraconta", AGORA, depsTeste(ig2));
  const ev = await pool.query("SELECT tipo FROM evento WHERE conta_id = 'outraconta' AND tipo LIKE 'metricas_%' ORDER BY tipo");
  assert.deepEqual(ev.rows.map((x) => x.tipo), ["metricas_falhou", "metricas_posts_parcial"]);
});

test("executar: coleta diária falhando há 3+ dias escala para erro, uma vez por 24 h; ontem não escala", async () => {
  const falha = () => {
    const ig = new IgFalso();
    ig.falhar("seguidores", new ErroIg("Instagram API [seguidores]: sem resposta", null, null));
    return depsTeste(ig);
  };
  await pool.query("UPDATE conta SET metricas_conta_dia = '2026-11-09' WHERE id = 'outraconta'");
  await executarColetaConta("outraconta", AGORA, falha());
  assert.equal((await pool.query("SELECT 1 FROM evento WHERE tipo = 'metricas_paradas'")).rowCount, 0, "último sucesso ontem");
  await pool.query("UPDATE conta SET metricas_conta_dia = '2026-11-06' WHERE id = 'outraconta'");
  await executarColetaConta("outraconta", AGORA, falha());
  await executarColetaConta("outraconta", AGORA, falha());
  const p = await pool.query("SELECT nivel, mensagem FROM evento WHERE tipo = 'metricas_paradas' AND conta_id = 'outraconta'");
  assert.equal(p.rowCount, 1);
  assert.equal(p.rows[0].nivel, "erro");
  assert.equal(p.rows[0].mensagem, "A coleta diária de métricas de @outraconta_1 está falhando; último sucesso em 06/11/2026.");
});

test("executar: coleta diária que nunca deu certo escala quando falha há mais de 48 h; há 1 dia não escala", async () => {
  const falha = () => {
    const ig = new IgFalso();
    ig.falhar("seguidores", new ErroIg("Instagram API [seguidores]: sem resposta", null, null));
    return depsTeste(ig);
  };
  await pool.query(
    "INSERT INTO evento (nivel, tipo, conta_id, mensagem, em) VALUES ('aviso', 'metricas_falhou', 'outraconta', 'falhou', now() - interval '1 day')",
  );
  await executarColetaConta("outraconta", AGORA, falha());
  assert.equal((await pool.query("SELECT 1 FROM evento WHERE tipo = 'metricas_paradas'")).rowCount, 0, "falhando há só 1 dia");

  await pool.query("DELETE FROM evento WHERE conta_id = 'outraconta'");
  const ins = await pool.query<{ em: Date }>(
    "INSERT INTO evento (nivel, tipo, conta_id, mensagem, em) VALUES ('aviso', 'metricas_falhou', 'outraconta', 'falhou', now() - interval '3 days') RETURNING em",
  );
  const [a, m, d] = diaSP(ins.rows[0]!.em).split("-");
  await executarColetaConta("outraconta", AGORA, falha());
  await executarColetaConta("outraconta", AGORA, falha());
  const p = await pool.query("SELECT nivel, mensagem FROM evento WHERE tipo = 'metricas_paradas' AND conta_id = 'outraconta'");
  assert.equal(p.rowCount, 1);
  assert.equal(p.rows[0].nivel, "erro");
  assert.equal(
    p.rows[0].mensagem,
    `A coleta diária de métricas de @outraconta_1 nunca deu certo desde ${d}/${m}/${a} (permissão de insights do token?).`,
  );
});

test("executar: posts sem números viram aviso, mas a coleta conta como feita", async () => {
  const ig = new IgFalso();
  ig.posts = [postFalso("a", 1, AGORA)];
  ig.falhar("insightsPost", new ErroIg("Instagram API [insights post]: erro (código 100)", 100, 400));
  await executarColetaPosts("outraconta", AGORA, depsTeste(ig));
  const av = await pool.query("SELECT mensagem FROM evento WHERE tipo = 'metricas_posts_parcial'");
  assert.equal(av.rowCount, 1);
  assert.match(av.rows[0].mensagem, /1 post\(s\) sem números/);
});
