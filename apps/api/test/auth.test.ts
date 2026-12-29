import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { USUARIO, WORKER, encerrar, entrar, novoApp, resetar } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { registrarGate } from "../src/lib/gate.js";
import { limitePorLogin } from "../src/lib/rate-limit.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(() => resetar());

test("rota do painel sem sessão responde 401", async () => {
  const r = await app.inject({ method: "GET", url: "/api/me" });
  assert.equal(r.statusCode, 401);
});

test("senha errada responde 401", async () => {
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { login: USUARIO.login, senha: "errada-errada" } });
  assert.equal(r.statusCode, 401);
});

test("login certo devolve cookie HttpOnly de 30 dias e libera /api/me", async () => {
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { login: USUARIO.login, senha: USUARIO.senha } });
  assert.equal(r.statusCode, 200);
  const set = String(r.headers["set-cookie"]);
  assert.match(set, /sv_sessao=.+HttpOnly/);
  assert.match(set, /Max-Age=2592000/);
  const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: set.split(";")[0]! } });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().login, "usuario");
});

test("o token da sessão é guardado como hash", async () => {
  const cookie = await entrar(app);
  const { rows } = await pool.query<{ token: string }>("SELECT token FROM sessao");
  assert.notEqual(rows[0]!.token, cookie.split("=")[1]);
  assert.match(rows[0]!.token, /^[0-9a-f]{64}$/);
});

test("logout invalida a sessão e limpa o cookie", async () => {
  const cookie = await entrar(app);
  const out = await app.inject({ method: "POST", url: "/api/logout", headers: { cookie } });
  assert.equal(out.statusCode, 204);
  assert.match(String(out.headers["set-cookie"]), /Max-Age=0/);
  const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
  assert.equal(me.statusCode, 401);
});

test("sessão expirada responde 401", async () => {
  const cookie = await entrar(app);
  await pool.query("UPDATE sessao SET expira_em = now() - interval '1 minute'");
  const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
  assert.equal(me.statusCode, 401);
});

test("caminho com percent-encoding não escapa do gate", async () => {
  const r = await app.inject({ method: "GET", url: "/%61pi/me" });
  assert.equal(r.statusCode, 401);
});

test("POST de outra origem é recusado", async () => {
  const r = await app.inject({
    method: "POST", url: "/api/login", headers: { "sec-fetch-site": "cross-site" },
    payload: { login: USUARIO.login, senha: USUARIO.senha },
  });
  assert.equal(r.statusCode, 403);
});

test("6 erros seguidos no mesmo login: o 6º é bloqueado", async () => {
  const codigos: number[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await app.inject({ method: "POST", url: "/api/login", payload: { login: USUARIO.login, senha: "errada-errada" } });
    codigos.push(r.statusCode);
  }
  assert.deepEqual(codigos, [401, 401, 401, 401, 401, 429]);
});

// O onRoute pode disparar no registro ou no ready: o registro fica dentro da função rejeitada.
test("rota de /api sem papel impede a subida", async () => {
  const f = Fastify();
  registrarGate(f);
  await assert.rejects(async () => {
    f.get("/api/esquecida", async () => ({ ok: true }));
    await f.ready();
  }, /sem config\.papel/);
});

test("papel worker fora de /api/worker/ impede a subida, e vice-versa", async () => {
  const a = Fastify();
  registrarGate(a);
  await assert.rejects(async () => {
    a.get("/api/ping", { config: { papel: "worker" } }, async () => ({ ok: true }));
    await a.ready();
  }, /fora do prefixo/);
  const b = Fastify();
  registrarGate(b);
  await assert.rejects(async () => {
    b.get("/api/worker/ping", { config: { papel: "painel" } }, async () => ({ ok: true }));
    await b.ready();
  }, /fora do prefixo/);
});

test("rota de worker: sem token 401, token errado 401, token certo 200, cookie do painel não serve", async () => {
  const f = Fastify();
  registrarGate(f);
  f.get("/api/worker/ping", { config: { papel: "worker" } }, async () => ({ ok: true }));
  await f.ready();
  assert.equal((await f.inject({ method: "GET", url: "/api/worker/ping" })).statusCode, 401);
  assert.equal(
    (await f.inject({ method: "GET", url: "/api/worker/ping", headers: { authorization: "Bearer outro-token" } })).statusCode,
    401,
  );
  assert.equal((await f.inject({ method: "GET", url: "/api/worker/ping", headers: WORKER })).statusCode, 200);
  const cookie = await entrar(app);
  assert.equal((await f.inject({ method: "GET", url: "/api/worker/ping", headers: { cookie } })).statusCode, 401);
  await f.close();
});

test("token do worker não abre rota do painel", async () => {
  const r = await app.inject({ method: "GET", url: "/api/me", headers: WORKER });
  assert.equal(r.statusCode, 401);
});

test("índice /api (registrado como / sob prefixo) exige sessão", async () => {
  const f = Fastify();
  registrarGate(f);
  f.register(async (r) => {
    r.get("/", { config: { papel: "painel" } }, async () => ({ ok: true }));
  }, { prefix: "/api" });
  await f.ready();
  assert.equal((await f.inject({ method: "GET", url: "/api" })).statusCode, 401);
  assert.equal((await f.inject({ method: "GET", url: "/api/" })).statusCode, 401);
  await f.close();
});

test("rota /api exata sem papel impede a subida", async () => {
  const f = Fastify();
  registrarGate(f);
  await assert.rejects(async () => {
    f.get("/api", async () => ({ ok: true }));
    await f.ready();
  }, /sem config\.papel/);
});

test("Bearer com token vazio responde 401 na rota de worker", async () => {
  const f = Fastify();
  registrarGate(f);
  f.get("/api/worker/ping", { config: { papel: "worker" } }, async () => ({ ok: true }));
  await f.ready();
  assert.equal((await f.inject({ method: "GET", url: "/api/worker/ping", headers: { authorization: "Bearer " } })).statusCode, 401);
  await f.close();
});

test("bloqueio de um IP não trava o login legítimo vindo de outro IP", async () => {
  const codigos: number[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await app.inject({
      method: "POST", url: "/api/login", headers: { "x-forwarded-for": "1.1.1.1" },
      payload: { login: USUARIO.login, senha: "errada-errada" },
    });
    codigos.push(r.statusCode);
  }
  assert.equal(codigos[5], 429);
  const ok = await app.inject({
    method: "POST", url: "/api/login", headers: { "x-forwarded-for": "2.2.2.2" },
    payload: { login: USUARIO.login, senha: USUARIO.senha },
  });
  assert.equal(ok.statusCode, 200);
});

test("IPv6 do mesmo /64 divide o mesmo limite por IP", async () => {
  let ultimo = 0;
  for (let i = 1; i <= 31; i++) {
    const r = await app.inject({
      method: "POST", url: "/api/login", headers: { "x-forwarded-for": `2001:db8:1:2::${i}` },
      payload: { login: `usuario${i}`, senha: "errada-errada" },
    });
    ultimo = r.statusCode;
  }
  assert.equal(ultimo, 429);
});

test("IP bloqueado não conta contra o login", async () => {
  const h3 = { "x-forwarded-for": "3.3.3.3" };
  let codigo = 0;
  for (let i = 1; i <= 31; i++) {
    codigo = (await app.inject({ method: "POST", url: "/api/login", headers: h3, payload: { login: `aleatorio${i}`, senha: "errada-errada" } })).statusCode;
  }
  assert.equal(codigo, 429);
  const antes = limitePorLogin.tamanho();
  for (let i = 0; i < 10; i++) {
    const r = await app.inject({ method: "POST", url: "/api/login", headers: h3, payload: { login: USUARIO.login, senha: "errada-errada" } });
    assert.equal(r.statusCode, 429);
  }
  assert.equal(limitePorLogin.tamanho(), antes);
  const ok = await app.inject({
    method: "POST", url: "/api/login", headers: { "x-forwarded-for": "4.4.4.4" },
    payload: { login: USUARIO.login, senha: USUARIO.senha },
  });
  assert.equal(ok.statusCode, 200);
});
