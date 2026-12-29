import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { abrirConversa } from "../src/db/conversas.js";
import { hashSenha } from "../src/lib/senha.js";

const app = await novoApp();
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => {
  await resetar();
  await semear();
  cookie = await entrar(app);
});

const req = (metodo: "GET" | "POST" | "DELETE", url: string, payload?: unknown, c = cookie) =>
  app.inject({ method: metodo, url, headers: { cookie: c }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const abrir = async (conta = "lojaexemplo") => (await req("POST", "/api/conversas", { contaId: conta })).json().conversa as { id: string; mensagens: unknown[] };

test("abrir a conversa é idempotente: a mesma conta devolve a mesma conversa aberta", async () => {
  const a = await req("POST", "/api/conversas", { contaId: "lojaexemplo" });
  assert.equal(a.statusCode, 201, a.body);
  const b = await req("POST", "/api/conversas", { contaId: "lojaexemplo" });
  assert.equal(b.statusCode, 200);
  assert.equal(b.json().conversa.id, a.json().conversa.id);
  const atual = await req("GET", "/api/conversas/atual?conta=lojaexemplo");
  assert.equal(atual.json().conversa.id, a.json().conversa.id);
  assert.equal((await req("GET", "/api/conversas/atual?conta=outraconta")).json().conversa, null);
});

test("conta desligada, inexistente ou id inválido não abre conversa", async () => {
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  assert.equal((await req("POST", "/api/conversas", { contaId: "outraconta" })).statusCode, 409);
  assert.equal((await req("POST", "/api/conversas", { contaId: "naoexiste" })).statusCode, 404);
  assert.equal((await req("POST", "/api/conversas", { contaId: "A!" })).statusCode, 422);
});

test("enviar mensagem cria o turno pendente; a segunda enquanto espera responde 409", async () => {
  const c = await abrir();
  const m = await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "  Quero um carrossel sobre golpes  " });
  assert.equal(m.statusCode, 201, m.body);
  const lida = (await req("GET", `/api/conversas/${c.id}`)).json().conversa;
  assert.equal(lida.mensagens.length, 1);
  assert.equal(lida.mensagens[0].texto, "Quero um carrossel sobre golpes");
  assert.equal(lida.mensagens[0].papel, "usuario");
  assert.equal(lida.mensagens[0].turno, "pendente");
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "outra" })).statusCode, 409);
});

test("turno sem resposta há mais de 3 min aparece como falhou e libera nova mensagem", async () => {
  const c = await abrir();
  await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "oi" });
  await pool.query("UPDATE mensagem SET criado_em = now() - interval '4 minutes'");
  const lida = (await req("GET", `/api/conversas/${c.id}`)).json().conversa;
  assert.equal(lida.mensagens[0].turno, "falhou");
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "de novo" })).statusCode, 201);
});

test("texto vazio ou longo demais é recusado", async () => {
  const c = await abrir();
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "   " })).statusCode, 422);
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "a".repeat(2001) })).statusCode, 422);
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, {})).statusCode, 422);
});

test("outro usuário não lê nem escreve na conversa (404)", async () => {
  const c = await abrir();
  await pool.query("INSERT INTO usuario (login, nome, senha_hash) VALUES ('outra', 'Outra', $1)", [await hashSenha("outra-senha-de-teste-1")]);
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { login: "outra", senha: "outra-senha-de-teste-1" } });
  const cookie2 = String(r.headers["set-cookie"]).split(";")[0]!;
  assert.equal((await req("GET", `/api/conversas/${c.id}`, undefined, cookie2)).statusCode, 404);
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "oi" }, cookie2)).statusCode, 404);
});

test("encerrar a conversa libera abrir outra; mensagem em conversa encerrada responde 409", async () => {
  const c = await abrir();
  assert.equal((await req("POST", `/api/conversas/${c.id}/encerrar`)).statusCode, 200);
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "oi" })).statusCode, 409);
  const nova = await req("POST", "/api/conversas", { contaId: "lojaexemplo" });
  assert.equal(nova.statusCode, 201);
  assert.notEqual(nova.json().conversa.id, c.id);
});

test("limite por hora: 40 mensagens do usuário na última hora, a 41ª responde 429", async () => {
  const c = await abrir();
  for (let i = 0; i < 39; i++) {
    await pool.query("INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, 'usuario', 'x', 'respondido')", [c.id]);
  }
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "a 40ª" })).statusCode, 201);
  await pool.query("UPDATE mensagem SET turno = 'respondido' WHERE papel = 'usuario'"); // libera o turno
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "a 41ª" })).statusCode, 429);
});

test("limite por conversa: com 60 mensagens (fora da janela de 1 h) a próxima responde 409 longa demais", async () => {
  const c = await abrir();
  for (let i = 0; i < 30; i++) {
    await pool.query("INSERT INTO mensagem (conversa_id, papel, texto, turno, criado_em) VALUES ($1, 'usuario', 'x', 'respondido', now() - interval '2 hours')", [c.id]);
    await pool.query("INSERT INTO mensagem (conversa_id, papel, texto, criado_em) VALUES ($1, 'agente', 'y', now() - interval '2 hours')", [c.id]);
  }
  const r = await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "mais uma" });
  assert.equal(r.statusCode, 409);
  assert.match(r.body, /longa demais/);
});

test("corrida: 6 aberturas simultâneas devolvem a mesma conversa e só existe uma aberta", async () => {
  const u = (await pool.query<{ id: string }>("SELECT id FROM usuario LIMIT 1")).rows[0]!.id;
  // Aquece o pool: sem conexões prontas as chamadas se enfileiram e a corrida não acontece.
  const quentes = await Promise.all(Array.from({ length: 6 }, () => pool.connect()));
  quentes.forEach((q) => q.release());
  const rs = await Promise.all(Array.from({ length: 6 }, () => abrirConversa(u, "lojaexemplo", new Date())));
  assert.equal(new Set(rs.map((x) => x.conversa.id)).size, 1);
  assert.equal(rs.filter((x) => x.criada).length, 1);
  assert.equal((await pool.query("SELECT 1 FROM conversa WHERE NOT encerrada")).rowCount, 1);
});

test("sem login as rotas do chat respondem 401", async () => {
  for (const [m, url] of [["POST", "/api/conversas"], ["GET", "/api/conversas/atual?conta=lojaexemplo"]] as const) {
    const r = await app.inject({ method: m, url, ...(m === "POST" ? { payload: { contaId: "lojaexemplo" } } : {}) });
    assert.equal(r.statusCode, 401, url);
  }
});
test("turno em_execucao com lease vencido e tentativas esgotadas aparece como falhou e libera o envio", async () => {
  const c = await abrir();
  await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "oi" });
  await pool.query("UPDATE mensagem SET turno = 'em_execucao', tentativas = 2, lease_ate = now() - interval '1 second', criado_em = now() - interval '1 minute'");
  const lida = (await req("GET", `/api/conversas/${c.id}`)).json().conversa;
  assert.equal(lida.mensagens[0].turno, "falhou");
  assert.equal((await req("POST", `/api/conversas/${c.id}/mensagens`, { texto: "de novo" })).statusCode, 201);
});
