import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { gravarContaDia, gravarPost, gravarRetratoPost } from "../src/metricas/gravar.js";
import { contaExiste, diario, postsRecentes, resumo } from "../src/metricas/leitura.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const AGORA = new Date("2026-11-10T12:00:00Z"); // hoje em SP = 10/11

test("resumo de 7 dias contra os 7 anteriores, sem o dia de hoje", async () => {
  // Período: 03/11 a 09/11. Anterior: 27/10 a 02/11.
  await gravarContaDia("outraconta", "2026-11-10", { alcance: 1000, seguidores: 80 }, "api", AGORA); // hoje: fora
  await gravarContaDia("outraconta", "2026-11-09", { alcance: 10, views: 20, visitasPerfil: 1, contasEngajadas: 2 }, "api", AGORA);
  await gravarContaDia("outraconta", "2026-11-03", { alcance: 5, views: 5, visitasPerfil: 0, contasEngajadas: 1, seguidores: 70 }, "api", AGORA);
  await gravarContaDia("outraconta", "2026-11-02", { alcance: 7, views: 9, seguidores: 60 }, "agente", AGORA);
  await gravarContaDia("outraconta", "2026-10-26", { alcance: 999 }, "api", AGORA); // antes do anterior: fora
  const r = await resumo("outraconta", 7, AGORA);
  assert.deepEqual(r, {
    conta: "outraconta", dias: 7,
    periodo: { de: "2026-11-03", ate: "2026-11-09", totais: { alcance: 15, views: 25, visitasPerfil: 1, contasEngajadas: 3, diasComDado: { alcance: 2, views: 2, visitasPerfil: 2, contasEngajadas: 2 } } },
    anterior: { de: "2026-10-27", ate: "2026-11-02", totais: { alcance: 7, views: 9, visitasPerfil: null, contasEngajadas: null, diasComDado: { alcance: 1, views: 1, visitasPerfil: 0, contasEngajadas: 0 } } },
    seguidores: { atual: 80, antes: 60 },
  });
});

test("resumo sem nenhum dado devolve nulos, não zeros", async () => {
  const r = await resumo("outraconta", 14, AGORA);
  assert.deepEqual(r.periodo.totais, { alcance: null, views: null, visitasPerfil: null, contasEngajadas: null, diasComDado: { alcance: 0, views: 0, visitasPerfil: 0, contasEngajadas: 0 } });
  assert.deepEqual(r.seguidores, { atual: null, antes: null });
});

test("diário preenche os dias sem linha com null", async () => {
  await gravarContaDia("outraconta", "2026-11-02", { alcance: 7, seguidores: 60 }, "agente", AGORA);
  const d = await diario("outraconta", "2026-11-01", "2026-11-03");
  assert.deepEqual(d.map((x) => [x.dia, x.alcance, x.seguidores]), [["2026-11-01", null, null], ["2026-11-02", 7, 60], ["2026-11-03", null, null]]);
});

test("posts do período com o retrato mais recente e o vínculo com a peça", async () => {
  const novo = { mediaId: "m-novo", contaId: "outraconta", tipo: "REELS", publicadoEm: new Date("2026-11-09T22:00:00Z"), permalink: "https://www.instagram.com/reel/a/", legenda: "Sabiá" };
  await gravarPost(novo, "api");
  await gravarPost({ ...novo, mediaId: "m-velho", publicadoEm: new Date("2026-10-01T22:00:00Z") }, "api");
  const n = { alcance: 10, curtidas: 1, comentarios: 0, salvos: 0, compartilhamentos: 0, views: 30 };
  await gravarRetratoPost("m-novo", "2026-11-09", n, "api", AGORA);
  await gravarRetratoPost("m-novo", "2026-11-10", { ...n, alcance: 25 }, "api", AGORA);
  const ps = await postsRecentes("outraconta", 30, AGORA);
  assert.equal(ps.length, 1);
  assert.equal(ps[0]!.mediaId, "m-novo");
  assert.equal(ps[0]!.alcance, 25);
  assert.equal(ps[0]!.publicadoEm, "2026-11-09T22:00:00.000Z");
  assert.equal(ps[0]!.pecaId, null);
});

test("contaExiste", async () => {
  assert.equal(await contaExiste("outraconta"), true);
  assert.equal(await contaExiste("nao-existe"), false);
});
