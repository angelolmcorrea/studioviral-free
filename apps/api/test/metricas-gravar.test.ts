import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { gravarContaDia, gravarPost, gravarRetratoPost } from "../src/metricas/gravar.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const T = new Date("2026-11-09T12:00:00Z");
const linha = async (dia: string) =>
  (await pool.query("SELECT seguidores, alcance, views, origem FROM metrica_conta_dia WHERE conta_id = 'outraconta' AND dia = $1", [dia])).rows[0];

test("conta: agente grava sobre agente; api sobrescreve agente; agente não toca api", async () => {
  await gravarContaDia("outraconta", "2026-11-08", { alcance: 10, views: 20 }, "agente", T);
  await gravarContaDia("outraconta", "2026-11-08", { alcance: 11 }, "agente", T);
  assert.deepEqual(await linha("2026-11-08"), { seguidores: null, alcance: 11, views: 20, origem: "agente" });
  await gravarContaDia("outraconta", "2026-11-08", { alcance: 15, views: null }, "api", T);
  assert.deepEqual(await linha("2026-11-08"), { seguidores: null, alcance: 15, views: 20, origem: "api" }, "nulo não apaga");
  await gravarContaDia("outraconta", "2026-11-08", { alcance: 99, views: 99 }, "agente", T);
  assert.deepEqual(await linha("2026-11-08"), { seguidores: null, alcance: 15, views: 20, origem: "api" });
});

test("conta: gravar só seguidores mantém os demais números", async () => {
  await gravarContaDia("outraconta", "2026-11-09", { alcance: 3 }, "api", T);
  await gravarContaDia("outraconta", "2026-11-09", { seguidores: 64 }, "api", T);
  assert.deepEqual(await linha("2026-11-09"), { seguidores: 64, alcance: 3, views: null, origem: "api" });
});

test("post: api sobrescreve metadados; agente só insere o que falta", async () => {
  const base = { mediaId: "m1", contaId: "outraconta", tipo: "REELS", publicadoEm: new Date("2026-11-08T22:00:00Z"), permalink: null, legenda: "curta" };
  await gravarPost(base, "agente");
  await gravarPost({ ...base, legenda: "legenda inteira da Meta", permalink: "https://www.instagram.com/reel/m1/" }, "api");
  await gravarPost({ ...base, legenda: "outra do CSV" }, "agente");
  const p = (await pool.query("SELECT legenda, permalink FROM post_ig WHERE media_id = 'm1'")).rows[0];
  assert.deepEqual(p, { legenda: "legenda inteira da Meta", permalink: "https://www.instagram.com/reel/m1/" });
});

test("retrato do post: um por dia, mesma precedência", async () => {
  await gravarPost({ mediaId: "m1", contaId: "outraconta", tipo: "FEED", publicadoEm: T, permalink: null, legenda: null }, "api");
  const n = { alcance: 5, curtidas: 1, comentarios: 0, salvos: 0, compartilhamentos: 0, views: 9 };
  await gravarRetratoPost("m1", "2026-11-09", n, "api", T);
  await gravarRetratoPost("m1", "2026-11-09", { ...n, alcance: 7, views: null }, "api", T);
  await gravarRetratoPost("m1", "2026-11-09", { ...n, alcance: 1 }, "agente", T);
  const r = await pool.query("SELECT alcance, views, origem FROM metrica_post WHERE media_id = 'm1'");
  assert.deepEqual(r.rows, [{ alcance: 7, views: 9, origem: "api" }]);
});

test("conta: o CSV do agente preenche o que a api deixou nulo e não troca o resto", async () => {
  await gravarContaDia("outraconta", "2026-11-07", { alcance: 15 }, "api", T);
  await gravarContaDia("outraconta", "2026-11-07", { seguidores: 64, alcance: 99 }, "agente", T);
  assert.deepEqual(await linha("2026-11-07"), { seguidores: 64, alcance: 15, views: null, origem: "api" });
});

test("retrato do post: o CSV do agente preenche o nulo da api e mantém a origem", async () => {
  await gravarPost({ mediaId: "m2", contaId: "outraconta", tipo: "FEED", publicadoEm: T, permalink: null, legenda: null }, "api");
  const n = { alcance: 5, curtidas: 1, comentarios: 2, salvos: 3, compartilhamentos: 4, views: null };
  await gravarRetratoPost("m2", "2026-11-09", n, "api", T);
  await gravarRetratoPost("m2", "2026-11-09", { ...n, alcance: 99, views: 50 }, "agente", T);
  const r = await pool.query("SELECT alcance, curtidas, comentarios, salvos, compartilhamentos, views, origem FROM metrica_post WHERE media_id = 'm2'");
  assert.deepEqual(r.rows, [{ alcance: 5, curtidas: 1, comentarios: 2, salvos: 3, compartilhamentos: 4, views: 50, origem: "api" }]);
});
