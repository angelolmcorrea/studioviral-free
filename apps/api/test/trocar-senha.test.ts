import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { criarUsuarioDeTeste, encerrar, entrar, entrarComo, novoApp, resetar } from "./helpers.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
});

test("/api/me informa trocarSenha falso para usuário comum", async () => {
  const cookie = await entrar(app);
  const r = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().trocarSenha, false);
});

test("usuário com senha provisória: login e /api/me dizem trocarSenha verdadeiro", async () => {
  await criarUsuarioDeTeste("editor", "provisoria-com-16-ou-mais", true);
  const login = await app.inject({ method: "POST", url: "/api/login", payload: { login: "editor", senha: "provisoria-com-16-ou-mais" } });
  assert.equal(login.statusCode, 200);
  assert.equal(login.json().trocarSenha, true);
  const cookie = await entrarComo(app, "editor", "provisoria-com-16-ou-mais");
  const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
  assert.equal(me.json().trocarSenha, true);
});

test("com a troca pendente só /api/me e /api/senha passam; o resto responde 403", async () => {
  await criarUsuarioDeTeste("editor", "provisoria-com-16-ou-mais", true);
  const cookie = await entrarComo(app, "editor", "provisoria-com-16-ou-mais");
  for (const [method, url] of [["GET", "/api/contas"], ["GET", "/api/usuarios"], ["GET", "/api/sistema"], ["PATCH", "/api/contas/outraconta"]] as const) {
    const r = await app.inject({ method, url, headers: { cookie }, payload: method === "GET" ? undefined : {} });
    assert.equal(r.statusCode, 403, `${method} ${url} respondeu ${r.statusCode}`);
    assert.match(r.json().error, /troque a senha/);
  }
  const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
  assert.equal(me.statusCode, 200);
});

test("HEAD com a troca pendente também responde 403", async () => {
  await criarUsuarioDeTeste("editor", "provisoria-com-16-ou-mais", true);
  const cookie = await entrarComo(app, "editor", "provisoria-com-16-ou-mais");
  const r = await app.inject({ method: "HEAD", url: "/api/contas", headers: { cookie } });
  assert.equal(r.statusCode, 403);
});

test("logout continua funcionando com a troca pendente", async () => {
  await criarUsuarioDeTeste("editor", "provisoria-com-16-ou-mais", true);
  const cookie = await entrarComo(app, "editor", "provisoria-com-16-ou-mais");
  const r = await app.inject({ method: "POST", url: "/api/logout", headers: { cookie } });
  assert.equal(r.statusCode, 204);
});

const SENHA_PROVISORIA = "provisoria-com-16-ou-mais";
const SENHA_NOVA = "senha-nova-bem-comprida-1";

test("troca a senha: a antiga deixa de valer, a nova vale, a troca obrigatória zera", async () => {
  await criarUsuarioDeTeste("editor", SENHA_PROVISORIA, true);
  const cookie = await entrarComo(app, "editor", SENHA_PROVISORIA);
  const r = await app.inject({ method: "POST", url: "/api/senha", headers: { cookie }, payload: { atual: SENHA_PROVISORIA, nova: SENHA_NOVA } });
  assert.equal(r.statusCode, 200);
  const velha = await app.inject({ method: "POST", url: "/api/login", payload: { login: "editor", senha: SENHA_PROVISORIA } });
  assert.equal(velha.statusCode, 401);
  const cookie2 = await entrarComo(app, "editor", SENHA_NOVA);
  const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: cookie2 } });
  assert.equal(me.json().trocarSenha, false);
  const contas = await app.inject({ method: "GET", url: "/api/contas", headers: { cookie: cookie2 } });
  assert.equal(contas.statusCode, 200);
});

test("a troca derruba as outras sessões do usuário e mantém a atual", async () => {
  await criarUsuarioDeTeste("editor", SENHA_PROVISORIA);
  const atual = await entrarComo(app, "editor", SENHA_PROVISORIA);
  const outra = await entrarComo(app, "editor", SENHA_PROVISORIA);
  const r = await app.inject({ method: "POST", url: "/api/senha", headers: { cookie: atual }, payload: { atual: SENHA_PROVISORIA, nova: SENHA_NOVA } });
  assert.equal(r.statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: atual } })).statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: outra } })).statusCode, 401);
});

test("senha atual errada, nova curta e nova igual à atual respondem 422 e não mudam nada", async () => {
  await criarUsuarioDeTeste("editor", SENHA_PROVISORIA);
  const cookie = await entrarComo(app, "editor", SENHA_PROVISORIA);
  const tentar = (atual: string, nova: string) =>
    app.inject({ method: "POST", url: "/api/senha", headers: { cookie }, payload: { atual, nova } });
  const errada = await tentar("errada-errada-errada", SENHA_NOVA);
  assert.equal(errada.statusCode, 422);
  assert.match(errada.json().error, /atual.*incorreta/);
  const curta = await tentar(SENHA_PROVISORIA, "curta");
  assert.equal(curta.statusCode, 422);
  assert.match(curta.json().error, /16 a 200/);
  const igual = await tentar(SENHA_PROVISORIA, SENHA_PROVISORIA);
  assert.equal(igual.statusCode, 422);
  assert.match(igual.json().error, /diferente/);
  await entrarComo(app, "editor", SENHA_PROVISORIA); // a senha antiga segue valendo
});

test("a sexta tentativa com a senha atual errada é bloqueada (429)", async () => {
  await criarUsuarioDeTeste("editor", SENHA_PROVISORIA);
  const cookie = await entrarComo(app, "editor", SENHA_PROVISORIA);
  let ultimo = 0;
  for (let i = 0; i < 6; i++) {
    const r = await app.inject({ method: "POST", url: "/api/senha", headers: { cookie }, payload: { atual: "errada-errada-errada", nova: SENHA_NOVA } });
    ultimo = r.statusCode;
  }
  assert.equal(ultimo, 429);
});

test("o evento da troca não contém nenhuma das senhas", async () => {
  await criarUsuarioDeTeste("editor", SENHA_PROVISORIA);
  const cookie = await entrarComo(app, "editor", SENHA_PROVISORIA);
  await app.inject({ method: "POST", url: "/api/senha", headers: { cookie }, payload: { atual: SENHA_PROVISORIA, nova: SENHA_NOVA } });
  const { pool } = await import("../src/db/pool.js");
  const ev = (await pool.query<{ tipo: string; mensagem: string }>("SELECT tipo, mensagem FROM evento")).rows;
  assert.ok(ev.some((e) => e.tipo === "senha_trocada"));
  const tudo = JSON.stringify(ev);
  assert.ok(!tudo.includes(SENHA_PROVISORIA) && !tudo.includes(SENHA_NOVA));
});
