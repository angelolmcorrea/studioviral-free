import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { criarUsuarioDeTeste, encerrar, entrar, entrarComo, novoApp, resetar, USUARIO } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { trocarSenha } from "../src/db/usuarios.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
});

const PROVISORIA = "provisoria-do-editor-1";
const SA = USUARIO.senha;

async function post(cookie: string, url: string, payload: unknown) {
  return app.inject({ method: "POST", url, headers: { cookie }, payload: payload as object });
}

async function apagar(cookie: string, id: string, senhaAtual?: string) {
  return app.inject({ method: "DELETE", url: `/api/usuarios/${id}`, headers: { cookie }, payload: senhaAtual === undefined ? {} : { senhaAtual } });
}

async function contagem(): Promise<number> {
  return (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM usuario")).rows[0]!.n;
}

test("lista os usuários sem expor o hash", async () => {
  const cookie = await entrar(app);
  const r = await app.inject({ method: "GET", url: "/api/usuarios", headers: { cookie } });
  assert.equal(r.statusCode, 200);
  const u = r.json().usuarios;
  assert.equal(u.length, 1);
  assert.equal(u[0].login, "usuario");
  assert.ok(!JSON.stringify(u).includes("scrypt"));
});

test("cria usuário com senha provisória: nasce com troca obrigatória e consegue logar", async () => {
  const cookie = await entrar(app);
  const r = await post(cookie, "/api/usuarios", { login: "Editor1", nome: "Editor Um", senha: PROVISORIA, senhaAtual: SA });
  assert.equal(r.statusCode, 201);
  assert.equal(r.json().usuario.login, "editor1");
  const cookie2 = await entrarComo(app, "editor1", PROVISORIA);
  const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: cookie2 } });
  assert.equal(me.json().trocarSenha, true);
});

test("criar recusa login com @, senha curta, nome vazio e login repetido", async () => {
  const cookie = await entrar(app);
  assert.equal((await post(cookie, "/api/usuarios", { login: "a@b.com", nome: "X", senha: PROVISORIA, senhaAtual: SA })).statusCode, 422);
  assert.equal((await post(cookie, "/api/usuarios", { login: "editor1", nome: "X", senha: "curta", senhaAtual: SA })).statusCode, 422);
  assert.equal((await post(cookie, "/api/usuarios", { login: "editor1", nome: "  ", senha: PROVISORIA, senhaAtual: SA })).statusCode, 422);
  assert.equal((await post(cookie, "/api/usuarios", { login: "usuario", nome: "Outro", senha: PROVISORIA, senhaAtual: SA })).statusCode, 409);
});

test("redefinir senha de outro usuário: marca troca obrigatória e derruba as sessões dele", async () => {
  const cookie = await entrar(app);
  const id = await criarUsuarioDeTeste("editor1", "senha-antiga-do-editor");
  const sessaoDele = await entrarComo(app, "editor1", "senha-antiga-do-editor");
  const r = await post(cookie, `/api/usuarios/${id}/senha`, { senha: "outra-provisoria-123", senhaAtual: SA });
  assert.equal(r.statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: sessaoDele } })).statusCode, 401);
  const novo = await entrarComo(app, "editor1", "outra-provisoria-123");
  assert.equal((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: novo } })).json().trocarSenha, true);
});

test("redefinir a própria senha por aqui é recusado (use Minha senha)", async () => {
  const cookie = await entrar(app);
  const eu = (await app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).json();
  const r = await post(cookie, `/api/usuarios/${eu.id}/senha`, { senha: "outra-provisoria-123", senhaAtual: SA });
  assert.equal(r.statusCode, 409);
});

test("remover: apaga o usuário e as sessões; recusa a si mesmo e o último", async () => {
  const cookie = await entrar(app);
  const eu = (await app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).json();
  const unico = await apagar(cookie, eu.id, SA);
  assert.equal(unico.statusCode, 409);
  const id = await criarUsuarioDeTeste("editor1", "senha-antiga-do-editor");
  const sessaoDele = await entrarComo(app, "editor1", "senha-antiga-do-editor");
  const si = await apagar(cookie, eu.id, SA);
  assert.equal(si.statusCode, 409);
  assert.match(si.json().error, /próprio/);
  const ok = await apagar(cookie, id, SA);
  assert.equal(ok.statusCode, 204);
  assert.equal((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: sessaoDele } })).statusCode, 401);
  assert.equal((await pool.query("SELECT 1 FROM usuario WHERE id = $1", [id])).rowCount, 0);
});

test("eventos de usuário não guardam a senha", async () => {
  const cookie = await entrar(app);
  const r = await post(cookie, "/api/usuarios", { login: "editor1", nome: "Editor Um", senha: PROVISORIA, senhaAtual: SA });
  const id = r.json().usuario.id;
  await post(cookie, `/api/usuarios/${id}/senha`, { senha: "outra-provisoria-123", senhaAtual: SA });
  await apagar(cookie, id, SA);
  const ev = (await pool.query<{ tipo: string; mensagem: string }>("SELECT tipo, mensagem FROM evento ORDER BY id")).rows;
  assert.deepEqual(ev.map((e) => e.tipo), ["usuario_criado", "usuario_senha_redefinida", "usuario_removido"]);
  const tudo = JSON.stringify(ev);
  assert.ok(!tudo.includes(PROVISORIA) && !tudo.includes("outra-provisoria-123"));
});

test("rotas de usuários exigem sessão", async () => {
  for (const [method, url] of [["GET", "/api/usuarios"], ["POST", "/api/usuarios"], ["POST", "/api/usuarios/00000000-0000-0000-0000-000000000000/senha"], ["DELETE", "/api/usuarios/00000000-0000-0000-0000-000000000000"]] as const) {
    const r = await app.inject({ method, url, payload: method === "POST" ? {} : undefined });
    assert.equal(r.statusCode, 401, `${method} ${url}`);
  }
});

test("criar, redefinir e remover sem senhaAtual: 422 e nada acontece", async () => {
  const cookie = await entrar(app);
  const id = await criarUsuarioDeTeste("editor1", "senha-antiga-do-editor");
  const hashAntes = (await pool.query<{ senha_hash: string }>("SELECT senha_hash FROM usuario WHERE id = $1", [id])).rows[0]!.senha_hash;
  assert.equal((await post(cookie, "/api/usuarios", { login: "novo1", nome: "Novo", senha: PROVISORIA })).statusCode, 422);
  assert.equal((await post(cookie, `/api/usuarios/${id}/senha`, { senha: "outra-provisoria-123" })).statusCode, 422);
  assert.equal((await apagar(cookie, id)).statusCode, 422);
  assert.equal(await contagem(), 2);
  assert.equal((await pool.query("SELECT 1 FROM usuario WHERE login = 'novo1'")).rowCount, 0);
  const hashDepois = (await pool.query<{ senha_hash: string }>("SELECT senha_hash FROM usuario WHERE id = $1", [id])).rows[0]!.senha_hash;
  assert.equal(hashDepois, hashAntes);
});

test("senhaAtual errada: 422 com a mensagem certa e nada acontece", async () => {
  const cookie = await entrar(app);
  const id = await criarUsuarioDeTeste("editor1", "senha-antiga-do-editor");
  const hashAntes = (await pool.query<{ senha_hash: string }>("SELECT senha_hash FROM usuario WHERE id = $1", [id])).rows[0]!.senha_hash;
  const errada = "senha-errada-qualquer-1";
  const a = await post(cookie, "/api/usuarios", { login: "novo1", nome: "Novo", senha: PROVISORIA, senhaAtual: errada });
  assert.equal(a.statusCode, 422);
  assert.equal(a.json().error, "a sua senha está incorreta");
  assert.equal((await post(cookie, `/api/usuarios/${id}/senha`, { senha: "outra-provisoria-123", senhaAtual: errada })).statusCode, 422);
  assert.equal((await apagar(cookie, id, errada)).statusCode, 422);
  assert.equal(await contagem(), 2);
  assert.equal((await pool.query("SELECT 1 FROM usuario WHERE login = 'novo1'")).rowCount, 0);
  const hashDepois = (await pool.query<{ senha_hash: string }>("SELECT senha_hash FROM usuario WHERE id = $1", [id])).rows[0]!.senha_hash;
  assert.equal(hashDepois, hashAntes);
});

test("tentativas erradas somam entre as três rotas e /api/senha: a sexta dá 429", async () => {
  const cookie = await entrar(app);
  const id = await criarUsuarioDeTeste("editor1", "senha-antiga-do-editor");
  const errada = "senha-errada-qualquer-1";
  const respostas = [
    await post(cookie, "/api/usuarios", { login: "novo1", nome: "Novo", senha: PROVISORIA, senhaAtual: errada }),
    await post(cookie, `/api/usuarios/${id}/senha`, { senha: "outra-provisoria-123", senhaAtual: errada }),
    await apagar(cookie, id, errada),
    await post(cookie, "/api/senha", { atual: errada, nova: "nova-senha-bem-comprida-1" }),
    await post(cookie, "/api/usuarios", { login: "novo2", nome: "Novo", senha: PROVISORIA, senhaAtual: errada }),
  ];
  assert.deepEqual(respostas.map((r) => r.statusCode), [422, 422, 422, 422, 422]);
  const sexta = await apagar(cookie, id, SA);
  assert.equal(sexta.statusCode, 429);
  assert.equal(await contagem(), 2);
});

test("dois DELETE cruzados: um passa, o outro é recusado, e a tabela nunca fica vazia", async () => {
  const cookieA = await entrar(app);
  const idA = (await app.inject({ method: "GET", url: "/api/me", headers: { cookie: cookieA } })).json().id as string;
  const idB = await criarUsuarioDeTeste("editor1", "senha-antiga-do-editor");
  const cookieB = await entrarComo(app, "editor1", "senha-antiga-do-editor");
  const [r1, r2] = await Promise.all([apagar(cookieA, idB, SA), apagar(cookieB, idA, "senha-antiga-do-editor")]);
  // Quem perde recebe 409 (último usuário) ou 401/422 se a sessão/usuário dele já tinha sido removido pelo outro.
  const codigos = [r1.statusCode, r2.statusCode];
  assert.equal(codigos.filter((c) => c === 204).length, 1, `respostas: ${codigos}`);
  assert.ok(codigos.every((c) => c === 204 || c === 409 || c === 401 || c === 422), `respostas: ${codigos}`);
  assert.ok((await contagem()) >= 1);
});

test("trocarSenha com hash lido desatualizado: 409 e a senha não é sobrescrita", async () => {
  const id = await criarUsuarioDeTeste("editor1", "senha-antiga-do-editor");
  const lido = (await pool.query<{ senha_hash: string }>("SELECT senha_hash FROM usuario WHERE id = $1", [id])).rows[0]!.senha_hash;
  await pool.query("UPDATE usuario SET senha_hash = 'hash-que-mudou' WHERE id = $1", [id]);
  await assert.rejects(trocarSenha(id, "hash-novo", "token-qualquer", lido), (e: { statusCode?: number }) => e.statusCode === 409);
  const depois = (await pool.query<{ senha_hash: string }>("SELECT senha_hash FROM usuario WHERE id = $1", [id])).rows[0]!.senha_hash;
  assert.equal(depois, "hash-que-mudou");
});
