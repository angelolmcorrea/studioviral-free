import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, pecaPronta, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { diaSP, somarDias } from "../src/lib/datas.js";
import { gravarContaDia, gravarPost, gravarRetratoPost } from "../src/metricas/gravar.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  cookie = await entrar(app);
});

const get = (url: string, comCookie = true) => app.inject({ method: "GET", url, headers: comCookie ? { cookie } : {} });

test("resumo: soma o período, compara com o anterior; padrão 7 dias", async () => {
  const ontem = somarDias(diaSP(new Date()), -1);
  await gravarContaDia("outraconta", ontem, { alcance: 12, contasEngajadas: 3 }, "api", new Date());
  const r = await get("/api/metricas/resumo?conta=outraconta");
  assert.equal(r.statusCode, 200);
  const j = r.json();
  assert.equal(j.dias, 7);
  assert.equal(j.periodo.ate, ontem);
  assert.equal(j.periodo.totais.alcance, 12);
  assert.equal(j.periodo.totais.contasEngajadas, 3);
  assert.equal(j.anterior.totais.alcance, null);
  assert.deepEqual(j.periodo.totais.diasComDado, { alcance: 1, views: 0, visitasPerfil: 0, contasEngajadas: 1 });
  assert.deepEqual(j.anterior.totais.diasComDado, { alcance: 0, views: 0, visitasPerfil: 0, contasEngajadas: 0 });
});

test("resumo e posts aceitam dias válidos", async () => {
  const r14 = await get("/api/metricas/resumo?conta=outraconta&dias=14");
  assert.equal(r14.statusCode, 200);
  assert.equal(r14.json().dias, 14);
  const r30 = await get("/api/metricas/resumo?conta=outraconta&dias=30");
  assert.equal(r30.statusCode, 200);
  assert.equal(r30.json().dias, 30);
  const p = await get("/api/metricas/posts?conta=outraconta&dias=7");
  assert.equal(p.statusCode, 200);
  assert.deepEqual(p.json().posts, []);
});

test("resumo: dias fora de 7/14/30 é 422; conta inválida 422; conta inexistente 404; sem sessão 401", async () => {
  assert.equal((await get("/api/metricas/resumo?conta=outraconta&dias=10")).statusCode, 422);
  for (const d of ["7.0", "%207", "0x1E", "1e1"]) {
    assert.equal((await get(`/api/metricas/resumo?conta=outraconta&dias=${d}`)).statusCode, 422, `resumo dias=${d}`);
    assert.equal((await get(`/api/metricas/posts?conta=outraconta&dias=${d}`)).statusCode, 422, `posts dias=${d}`);
  }
  assert.equal((await get("/api/metricas/resumo?conta=A%20B")).statusCode, 422);
  assert.equal((await get("/api/metricas/resumo")).statusCode, 422);
  assert.equal((await get("/api/metricas/resumo?conta=nao-existe")).statusCode, 404);
  assert.equal((await get("/api/metricas/resumo?conta=outraconta", false)).statusCode, 401);
});

test("diário: um item por dia; intervalo inválido é 422", async () => {
  const r = await get("/api/metricas/diario?conta=outraconta&de=2026-11-01&ate=2026-11-03");
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().dias.length, 3);
  assert.equal((await get("/api/metricas/diario?conta=outraconta&de=2026-11-03&ate=2026-11-01")).statusCode, 422);
  assert.equal((await get("/api/metricas/diario?conta=outraconta&de=2026-01-01&ate=2026-06-01")).statusCode, 422, "mais de 120 dias");
  assert.equal((await get("/api/metricas/diario?conta=outraconta&de=ontem&ate=2026-06-01")).statusCode, 422);
  assert.equal((await get("/api/metricas/diario?conta=outraconta&de=2026-02-30&ate=2026-03-01")).statusCode, 422, "data impossível");
  for (const d of ["2026-13-01", "2026-02-32", "2026-01-00", "0000-01-01"]) {
    assert.equal((await get(`/api/metricas/diario?conta=outraconta&de=${d}&ate=2026-03-01`)).statusCode, 422, `de=${d}`);
    assert.equal((await get(`/api/metricas/diario?conta=outraconta&de=2026-02-01&ate=${d}`)).statusCode, 422, `ate=${d}`);
  }
});

test("posts: lista com o vínculo da peça; dias inválido é 422", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET ig_media_id = 'm1' WHERE id = $1", [pecaId]);
  await gravarPost({ mediaId: "m1", contaId: "outraconta", tipo: "FEED", publicadoEm: new Date(Date.now() - 3_600_000), permalink: null, legenda: "x" }, "api");
  await gravarRetratoPost("m1", diaSP(new Date()), { alcance: 9, curtidas: 1, comentarios: 0, salvos: 0, compartilhamentos: 0, views: 20 }, "api", new Date());
  const r = await get("/api/metricas/posts?conta=outraconta");
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().posts.map((p: { mediaId: string; pecaId: string; alcance: number }) => [p.mediaId, p.pecaId, p.alcance]), [["m1", pecaId, 9]]);
  assert.equal((await get("/api/metricas/posts?conta=outraconta&dias=0")).statusCode, 422);
  assert.equal((await get("/api/metricas/posts?conta=outraconta&dias=121")).statusCode, 422);
});
