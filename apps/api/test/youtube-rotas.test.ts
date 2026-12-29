import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resetar, semear, novoApp, USUARIO, pecaDeReel } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { lerTokensYoutube } from "../src/youtube/tokens.js";
import { prepararYoutube, YoutubeFalso } from "./youtube-falso.js";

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
  const app = await novoApp({ youtube: new YoutubeFalso() });
  assert.equal((await app.inject({ method: "POST", url: "/api/contas/outraconta/youtube/conectar" })).statusCode, 401);
  await app.close();
});

test("conectar guarda o state só como sha256; conta inexistente dá 404", async () => {
  const app = await novoApp({ youtube: new YoutubeFalso() });
  const ck = await cookie(app);
  const r = await app.inject({ method: "POST", url: "/api/contas/outraconta/youtube/conectar", headers: { cookie: ck } });
  assert.equal(r.statusCode, 200);
  const state = new URL(r.json().url).searchParams.get("state")!;
  assert.ok(state.length >= 32);
  const c = await pool.query<{ youtube_state_sha256: string }>("SELECT youtube_state_sha256 FROM conta WHERE id = 'outraconta'");
  assert.equal(c.rows[0]!.youtube_state_sha256, createHash("sha256").update(state).digest("hex"));
  assert.equal((await app.inject({ method: "POST", url: "/api/contas/nao-existe/youtube/conectar", headers: { cookie: ck } })).statusCode, 404);
  await app.close();
});

test("callback troca o código, grava token e canal, redireciona; o state não vale duas vezes", async () => {
  const yt = new YoutubeFalso();
  const app = await novoApp({ youtube: yt });
  const ck = await cookie(app);
  const url = (await app.inject({ method: "POST", url: "/api/contas/outraconta/youtube/conectar", headers: { cookie: ck } })).json().url as string;
  const state = new URL(url).searchParams.get("state")!;
  const r = await app.inject({ method: "GET", url: `/api/youtube/callback?code=abc&state=${state}`, headers: { cookie: ck } });
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.location, "/contas?youtube=ok");
  assert.equal((await lerTokensYoutube("outraconta"))?.accessToken, "yt-acesso");
  const c = await pool.query<{ youtube_estado: string; youtube_canal_nome: string }>("SELECT youtube_estado, youtube_canal_nome FROM conta WHERE id = 'outraconta'");
  assert.deepEqual(c.rows[0], { youtube_estado: "ok", youtube_canal_nome: "Canal de Teste" });
  const de_novo = await app.inject({ method: "GET", url: `/api/youtube/callback?code=abc&state=${state}`, headers: { cookie: ck } });
  assert.equal(de_novo.headers.location, "/contas?youtube=expirado");
  await app.close();
});

test("callback sem state, recusado pelo usuário e código recusado pelo Google", async () => {
  const app = await novoApp({ youtube: new YoutubeFalso() });
  const ck = await cookie(app);
  assert.equal((await app.inject({ method: "GET", url: "/api/youtube/callback?code=abc", headers: { cookie: ck } })).headers.location, "/contas?youtube=expirado");
  const novoState = async (): Promise<string> =>
    new URL((await app.inject({ method: "POST", url: "/api/contas/outraconta/youtube/conectar", headers: { cookie: ck } })).json().url).searchParams.get("state")!;
  let s = await novoState();
  assert.equal((await app.inject({ method: "GET", url: `/api/youtube/callback?error=access_denied&state=${s}`, headers: { cookie: ck } })).headers.location, "/contas?youtube=recusado");
  s = await novoState();
  assert.equal((await app.inject({ method: "GET", url: `/api/youtube/callback?code=recusado&state=${s}`, headers: { cookie: ck } })).headers.location, "/contas?youtube=erro");
  await app.close();
});

test("conferido valida o corpo e só age em peça esperando conferência", async () => {
  const app = await novoApp({ youtube: new YoutubeFalso() });
  const ck = await cookie(app);
  const id = "00000000-0000-0000-0000-000000000000";
  assert.equal((await app.inject({ method: "POST", url: `/api/pecas/${id}/youtube/conferido`, headers: { cookie: ck }, payload: {} })).statusCode, 422);
  assert.equal((await app.inject({ method: "POST", url: `/api/pecas/${id}/youtube/conferido`, headers: { cookie: ck }, payload: { saiu: true } })).statusCode, 409);
  assert.equal((await app.inject({ method: "POST", url: "/api/pecas/xis/youtube/conferido", headers: { cookie: ck }, payload: { saiu: true } })).statusCode, 404);
  await app.close();
});

test("a lista de contas traz o estado e o canal do YouTube", async () => {
  const app = await novoApp({ youtube: new YoutubeFalso() });
  const ck = await cookie(app);
  await pool.query("UPDATE conta SET youtube_estado = 'ok', youtube_canal_nome = 'Meu Canal' WHERE id = 'outraconta'");
  const r = await app.inject({ method: "GET", url: "/api/contas", headers: { cookie: ck } });
  const outraconta = (r.json().contas ?? r.json()).find((c: { id: string }) => c.id === "outraconta");
  assert.equal(outraconta.youtubeEstado, "ok");
  assert.equal(outraconta.youtubeCanalNome, "Meu Canal");
  await app.close();
});

test("callback com a permissão de upload desmarcada: erro, nada gravado", async () => {
  const yt = new YoutubeFalso();
  yt.escopoFaltando = true;
  const app = await novoApp({ youtube: yt });
  const ck = await cookie(app);
  const url = (await app.inject({ method: "POST", url: "/api/contas/outraconta/youtube/conectar", headers: { cookie: ck } })).json().url as string;
  const state = new URL(url).searchParams.get("state")!;
  const r = await app.inject({ method: "GET", url: `/api/youtube/callback?code=abc&state=${state}`, headers: { cookie: ck } });
  assert.equal(r.headers.location, "/contas?youtube=erro");
  assert.equal(await lerTokensYoutube("outraconta"), null);
  const c = await pool.query<{ youtube_estado: string }>("SELECT youtube_estado FROM conta WHERE id = 'outraconta'");
  assert.equal(c.rows[0]!.youtube_estado, "ausente");
  await app.close();
});

test("desconectar exige login; 404, 409 e sucesso", async () => {
  const yt = new YoutubeFalso();
  const app = await novoApp({ youtube: yt });
  assert.equal((await app.inject({ method: "POST", url: "/api/contas/outraconta/youtube/desconectar" })).statusCode, 401);
  const ck = await cookie(app);
  const post = (id: string) => app.inject({ method: "POST", url: `/api/contas/${id}/youtube/desconectar`, headers: { cookie: ck } });
  assert.equal((await post("nao-existe")).statusCode, 404);
  assert.equal((await post("outraconta")).statusCode, 409); // não está conectada
  await prepararYoutube("outraconta");
  const ok = await post("outraconta");
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(ok.json(), { ok: true });
  assert.equal(await lerTokensYoutube("outraconta"), null);
  assert.deepEqual(yt.revogados, ["yt-refresh"]);
  await app.close();
});

test("desconectar com envio em andamento responde 409 e mantém a conexão", async () => {
  const app = await novoApp({ youtube: new YoutubeFalso() });
  const ck = await cookie(app);
  const { pecaId } = await pecaDeReel(app);
  await prepararYoutube("outraconta");
  await pool.query("INSERT INTO publicacao_youtube (peca_id, conta_id, estado) VALUES ($1, 'outraconta', 'enviando')", [pecaId]);
  const r = await app.inject({ method: "POST", url: "/api/contas/outraconta/youtube/desconectar", headers: { cookie: ck } });
  assert.equal(r.statusCode, 409);
  assert.match(r.json().error, /andamento/);
  assert.notEqual(await lerTokensYoutube("outraconta"), null);
  await app.close();
});
