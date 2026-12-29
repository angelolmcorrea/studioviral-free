import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resetar, semear, novoApp, USUARIO } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { lerTokensTikTok } from "../src/tiktok/tokens.js";
import { TikTokFalso } from "./tiktok-falso.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

async function cookie(app: Awaited<ReturnType<typeof novoApp>>): Promise<string> {
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { login: USUARIO.login, senha: USUARIO.senha } });
  return String(r.headers["set-cookie"]).split(";")[0]!;
}

test("conectar exige login", async () => {
  const app = await novoApp({ tiktok: new TikTokFalso() });
  const r = await app.inject({ method: "POST", url: "/api/contas/outraconta/tiktok/conectar" });
  assert.equal(r.statusCode, 401);
  await app.close();
});

test("conectar devolve a URL com um state que fica guardado só como sha256", async () => {
  const app = await novoApp({ tiktok: new TikTokFalso() });
  const r = await app.inject({ method: "POST", url: "/api/contas/outraconta/tiktok/conectar", headers: { cookie: await cookie(app) } });
  assert.equal(r.statusCode, 200);
  const state = new URL(r.json().url).searchParams.get("state")!;
  assert.ok(state.length >= 32);
  const c = await pool.query<{ tiktok_state_sha256: string }>("SELECT tiktok_state_sha256 FROM conta WHERE id = 'outraconta'");
  assert.equal(c.rows[0]!.tiktok_state_sha256, createHash("sha256").update(state).digest("hex"));
  await app.close();
});

test("conectar com conta inexistente dá 404", async () => {
  const app = await novoApp({ tiktok: new TikTokFalso() });
  const r = await app.inject({ method: "POST", url: "/api/contas/nao-existe/tiktok/conectar", headers: { cookie: await cookie(app) } });
  assert.equal(r.statusCode, 404);
  await app.close();
});

test("callback troca o código, grava o token e redireciona; o state não vale duas vezes", async () => {
  const tt = new TikTokFalso();
  const app = await novoApp({ tiktok: tt });
  const ck = await cookie(app);
  const url = (await app.inject({ method: "POST", url: "/api/contas/outraconta/tiktok/conectar", headers: { cookie: ck } })).json().url as string;
  const state = new URL(url).searchParams.get("state")!;
  const r = await app.inject({ method: "GET", url: `/api/tiktok/callback?code=abc&state=${state}`, headers: { cookie: ck } });
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.location, "/contas?tiktok=ok");
  assert.equal((await lerTokensTikTok("outraconta"))?.accessToken, "tt-acesso");
  const c = await pool.query<{ tiktok_estado: string }>("SELECT tiktok_estado FROM conta WHERE id = 'outraconta'");
  assert.equal(c.rows[0]!.tiktok_estado, "ok");
  const de_novo = await app.inject({ method: "GET", url: `/api/tiktok/callback?code=abc&state=${state}`, headers: { cookie: ck } });
  assert.equal(de_novo.statusCode, 302);
  assert.equal(de_novo.headers.location, "/contas?tiktok=expirado");
  await app.close();
});

test("callback com state desconhecido ou ausente volta ao painel com aviso e não chama o TikTok", async () => {
  const tt = new TikTokFalso();
  const app = await novoApp({ tiktok: tt });
  const ck = await cookie(app);
  const r = await app.inject({ method: "GET", url: "/api/tiktok/callback?code=abc&state=inventado", headers: { cookie: ck } });
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.location, "/contas?tiktok=expirado");
  const sem = await app.inject({ method: "GET", url: "/api/tiktok/callback?code=abc", headers: { cookie: ck } });
  assert.equal(sem.statusCode, 302);
  assert.equal(sem.headers.location, "/contas?tiktok=expirado");
  assert.equal(tt.vezes("trocarCodigo"), 0);
  await app.close();
});

test("callback com o usuário recusando (error=access_denied) redireciona com aviso e não grava token", async () => {
  const app = await novoApp({ tiktok: new TikTokFalso() });
  const ck = await cookie(app);
  const url = (await app.inject({ method: "POST", url: "/api/contas/outraconta/tiktok/conectar", headers: { cookie: ck } })).json().url as string;
  const state = new URL(url).searchParams.get("state")!;
  const r = await app.inject({ method: "GET", url: `/api/tiktok/callback?error=access_denied&state=${state}`, headers: { cookie: ck } });
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.location, "/contas?tiktok=recusado");
  assert.equal(await lerTokensTikTok("outraconta"), null);
  await app.close();
});

test("callback com código recusado pelo TikTok redireciona com erro", async () => {
  const app = await novoApp({ tiktok: new TikTokFalso() });
  const ck = await cookie(app);
  const url = (await app.inject({ method: "POST", url: "/api/contas/outraconta/tiktok/conectar", headers: { cookie: ck } })).json().url as string;
  const state = new URL(url).searchParams.get("state")!;
  const r = await app.inject({ method: "GET", url: `/api/tiktok/callback?code=recusado&state=${state}`, headers: { cookie: ck } });
  assert.equal(r.headers.location, "/contas?tiktok=erro");
  await app.close();
});
