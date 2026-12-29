import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";
import { IgFalso } from "./ig-falso.js";
import { limparLimites } from "../src/lib/rate-limit.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { apagarToken, lerToken } from "../src/instagram/tokens.js";
import { definirToken } from "../src/publicacao/token.js";

const ig = new IgFalso();
const app = await novoApp({ ig });
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => {
  await resetar();
  await apagarToken("contanova");
  await apagarToken("outroid");
  await semear();
  ig.euResposta = { userId: "17840000000000005", username: "contanova_animado" };
  ig.euErro = null;
  cookie = await entrar(app);
});

const TOKEN = "IGAAtokenFICTICIOdosTESTESnuncaValeuNada0123456";
const NOVA = { token: TOKEN, dias: 60, id: "contanova", nome: "Conta Nova", cor: "#1A2B3C", modo: "direto" };
const criar = (corpo: unknown) => app.inject({ method: "POST", url: "/api/contas", headers: { cookie }, payload: corpo as object });

test("cria a conta: handle e ig_user_id vêm da Meta, nasce desligada, sem slots, com token ok", async () => {
  const r = await criar(NOVA);
  assert.equal(r.statusCode, 201);
  const c = (await pool.query("SELECT id, nome, handle, ig_user_id, cor, modo, ativa, token_estado FROM conta WHERE id = 'contanova'")).rows[0];
  assert.deepEqual(c, { id: "contanova", nome: "Conta Nova", handle: "contanova_animado", ig_user_id: "17840000000000005", cor: "#1A2B3C", modo: "desligado", ativa: true, token_estado: "ok" });
  assert.equal((await pool.query("SELECT 1 FROM slot WHERE conta_id = 'contanova'")).rowCount, 0); // mandou modo "direto" e nasceu desligada
  assert.equal(await lerToken("contanova"), TOKEN);
  const ev = JSON.stringify((await pool.query("SELECT tipo, mensagem FROM evento")).rows);
  assert.match(ev, /conta_criada/);
  assert.ok(!ev.includes(TOKEN));
});

test("id repetido e perfil do Instagram repetido respondem 409 e não tocam no token da conta existente", async () => {
  await definirToken("outraconta", "token-original-do-outraconta-1234567890", new Date(Date.now() + 86_400_000));
  const dupId = await criar({ ...NOVA, id: "outraconta" });
  assert.equal(dupId.statusCode, 409);
  ig.euResposta = { userId: "17840000000000004", username: "outraconta_1" };
  const dupPerfil = await criar({ ...NOVA, id: "outroid" });
  assert.equal(dupPerfil.statusCode, 409);
  assert.equal(await lerToken("outraconta"), "token-original-do-outraconta-1234567890");
  assert.equal((await pool.query("SELECT 1 FROM conta WHERE id = 'outroid'")).rowCount, 0);
});

test("campos inválidos respondem 422 e nada é criado", async () => {
  for (const ruim of [{ id: "A" }, { id: "x" }, { id: "com espaço" }, { nome: "  " }, { nome: "n".repeat(61) }, { cor: "azul" }, { cor: "#12345" }, { token: "curto" }, { dias: 61 }, { dias: true }, { dias: "1e1" }, { dias: " 7 " }, { dias: [5] }, { dias: 1.5 }, { token: "t".repeat(19) + "/" }]) {
    limparLimites(); // o limite é de 10 tentativas por minuto
    const r = await criar({ ...NOVA, ...ruim });
    assert.equal(r.statusCode, 422, JSON.stringify(ruim));
  }
  assert.equal((await pool.query("SELECT 1 FROM conta WHERE id = 'contanova'")).rowCount, 0);
});

test("Meta fora do ar: 502 e nada é criado", async () => {
  const { ErroIg } = await import("../src/instagram/cliente.js");
  ig.euErro = new ErroIg("sem resposta", null, null);
  const r = await criar(NOVA);
  assert.equal(r.statusCode, 502);
  assert.ok(!r.body.includes("sem resposta"));
  assert.equal((await pool.query("SELECT 1 FROM conta WHERE id = 'contanova'")).rowCount, 0);
});

test("se gravar o arquivo do token falhar, a conta não é criada", async () => {
  const bloqueio = path.join(config.secretsDir, "ig-contanova.json");
  mkdirSync(bloqueio, { recursive: true }); // uma pasta no lugar do arquivo faz o rename falhar
  try {
    const r = await criar(NOVA);
    assert.ok(r.statusCode >= 500, `respondeu ${r.statusCode}`);
    assert.equal((await pool.query("SELECT 1 FROM conta WHERE id = 'contanova'")).rowCount, 0);
  } finally {
    rmSync(bloqueio, { recursive: true, force: true });
  }
});

test("a Meta devolvendo handle vazio ou id não numérico responde 422 e nada é criado", async () => {
  for (const resposta of [{ userId: "17840000000000005", username: "" }, { userId: "abc", username: "contanova" }, { userId: "17840000000000005", username: "com espaço" }]) {
    ig.euResposta = resposta;
    assert.equal((await criar(NOVA)).statusCode, 422, JSON.stringify(resposta));
  }
  assert.equal((await pool.query("SELECT 1 FROM conta WHERE id = 'contanova'")).rowCount, 0);
});

test("duas criações simultâneas do mesmo perfil: uma 201, uma 409, uma linha só", async () => {
  const [a, b] = await Promise.all([criar(NOVA), criar({ ...NOVA, id: "outroid" })]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [201, 409]);
  assert.equal((await pool.query("SELECT 1 FROM conta WHERE ig_user_id = '17840000000000005'")).rowCount, 1);
  const perdedor = a.statusCode === 409 ? "contanova" : "outroid";
  assert.equal(await lerToken(perdedor), null);
});

test("se falhar DEPOIS de gravar o arquivo, o arquivo é apagado e a conta não existe", async () => {
  await pool.query("CREATE OR REPLACE FUNCTION falha_evento() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha de teste'; END $$");
  await pool.query("CREATE TRIGGER t_falha_evento BEFORE INSERT ON evento FOR EACH ROW EXECUTE FUNCTION falha_evento()");
  try {
    const r = await criar(NOVA);
    assert.ok(r.statusCode >= 500, `respondeu ${r.statusCode}`);
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS t_falha_evento ON evento");
    await pool.query("DROP FUNCTION IF EXISTS falha_evento()");
  }
  assert.equal(await lerToken("contanova"), null);
  assert.equal((await pool.query("SELECT 1 FROM conta WHERE id = 'contanova'")).rowCount, 0);
});

test("exige sessão", async () => {
  const r = await app.inject({ method: "POST", url: "/api/contas", payload: NOVA });
  assert.equal(r.statusCode, 401);
});

test("conta TikTok: cria só com id, nome e cor; sem ig_user_id, sem token, desligada, plataforma tiktok", async () => {
  const r = await app.inject({ method: "POST", url: "/api/contas/tiktok", headers: { cookie }, payload: { id: "meutiktok", nome: "Meu TikTok", cor: "#112233" } });
  assert.equal(r.statusCode, 201);
  const c = (await pool.query("SELECT id, handle, ig_user_id, modo, plataforma, token_estado, tiktok_estado FROM conta WHERE id = 'meutiktok'")).rows[0];
  assert.deepEqual(c, { id: "meutiktok", handle: "meutiktok", ig_user_id: null, modo: "desligado", plataforma: "tiktok", token_estado: "ausente", tiktok_estado: "ausente" });
  const dup = await app.inject({ method: "POST", url: "/api/contas/tiktok", headers: { cookie }, payload: { id: "meutiktok", nome: "X", cor: "#112233" } });
  assert.equal(dup.statusCode, 409);
  const ruim = await app.inject({ method: "POST", url: "/api/contas/tiktok", headers: { cookie }, payload: { id: "x", nome: "", cor: "azul" } });
  assert.equal(ruim.statusCode, 422);
});
