import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel, USUARIO } from "./helpers.js";
import { pool } from "../src/db/pool.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

async function cookie(app: Awaited<ReturnType<typeof novoApp>>): Promise<string> {
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { login: USUARIO.login, senha: USUARIO.senha } });
  return String(r.headers["set-cookie"]).split(";")[0]!;
}

test("exige login e valida conta e dias", async () => {
  const app = await novoApp();
  assert.equal((await app.inject({ method: "GET", url: "/api/metricas/youtube?conta=outraconta" })).statusCode, 401);
  const h = { cookie: await cookie(app) };
  assert.equal((await app.inject({ method: "GET", url: "/api/metricas/youtube?conta=outraconta&dias=0", headers: h })).statusCode, 422);
  assert.equal((await app.inject({ method: "GET", url: "/api/metricas/youtube?conta=outraconta&dias=abc", headers: h })).statusCode, 422);
  assert.equal((await app.inject({ method: "GET", url: "/api/metricas/youtube?dias=7", headers: h })).statusCode, 422);
  assert.equal((await app.inject({ method: "GET", url: "/api/metricas/youtube?conta=nao-existe", headers: h })).statusCode, 404);
  await app.close();
});

test("lista só os publicados da conta, com o retrato mais recente ou null", async () => {
  const app = await novoApp();
  const h = { cookie: await cookie(app) };
  const a = (await pecaDeReel(app, "Qua-1900")).pecaId;
  const b = (await pecaDeReel(app, "Qui-1900")).pecaId;
  const c = (await pecaDeReel(app, "Sex-1900")).pecaId;
  await pool.query("INSERT INTO publicacao_youtube (peca_id, conta_id, estado, video_id, privacidade) VALUES ($1, 'outraconta', 'publicada', 'VID-A', 'private'), ($2, 'outraconta', 'publicada', 'VID-B', 'public'), ($3, 'outraconta', 'falhou', NULL, NULL)", [a, b, c]);
  await pool.query("INSERT INTO metrica_youtube (peca_id, dia, views, curtidas, comentarios, coletado_em) VALUES ($1, '2026-11-25', 5, 1, 0, now()), ($1, '2026-11-26', 9, 2, 1, now())", [a]);
  const r = await app.inject({ method: "GET", url: "/api/metricas/youtube?conta=outraconta&dias=30", headers: h });
  assert.equal(r.statusCode, 200);
  const v = r.json().videos as Array<{ pecaId: string; videoId: string; views: number | null; curtidas: number | null; comentarios: number | null; privacidade: string }>;
  assert.equal(v.length, 2);
  const va = v.find((x) => x.videoId === "VID-A")!;
  assert.deepEqual([va.views, va.curtidas, va.comentarios, va.privacidade], [9, 2, 1, "private"]);
  const vb = v.find((x) => x.videoId === "VID-B")!;
  assert.deepEqual([vb.views, vb.curtidas, vb.comentarios], [null, null, null]);
  await app.close();
});
