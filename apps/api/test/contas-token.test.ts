import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";
import { IgFalso } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { ErroIg } from "../src/instagram/cliente.js";
import { apagarToken, lerToken } from "../src/instagram/tokens.js";
import { Writable } from "node:stream";

const ig = new IgFalso();
const app = await novoApp({ ig });
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => {
  await resetar();
  await apagarToken("outraconta"); // a pasta de segredos não é limpa pelo resetar()
  await semear();
  ig.euResposta = { userId: "17840000000000004", username: "outraconta_1" };
  ig.euErro = null;
  cookie = await entrar(app);
});

const TOKEN = "IGAAtokenFICTICIOdosTESTESnuncaValeuNada0123456789";
const importar = (id: string, corpo: unknown) =>
  app.inject({ method: "POST", url: `/api/contas/${id}/token`, headers: { cookie }, payload: corpo as object });

test("token da conta certa: grava, marca ok, calcula a validade e registra evento sem o token", async () => {
  const antes = Date.now();
  const r = await importar("outraconta", { token: TOKEN, dias: 49 });
  assert.equal(r.statusCode, 200);
  const c = (await pool.query<{ token_estado: string; token_expira_em: Date }>("SELECT token_estado, token_expira_em FROM conta WHERE id = 'outraconta'")).rows[0]!;
  assert.equal(c.token_estado, "ok");
  const dias = (c.token_expira_em.getTime() - antes) / 86_400_000;
  assert.ok(dias > 48.9 && dias < 49.1, `validade ${dias}`);
  assert.equal(await lerToken("outraconta"), TOKEN);
  const ev = JSON.stringify((await pool.query("SELECT tipo, mensagem FROM evento")).rows);
  assert.match(ev, /token_importado/);
  assert.ok(!ev.includes(TOKEN));
});

test("sem dias, vale 60", async () => {
  const antes = Date.now();
  assert.equal((await importar("outraconta", { token: TOKEN })).statusCode, 200);
  const e = (await pool.query<{ token_expira_em: Date }>("SELECT token_expira_em FROM conta WHERE id = 'outraconta'")).rows[0]!.token_expira_em;
  const dias = (e.getTime() - antes) / 86_400_000;
  assert.ok(dias > 59.9 && dias < 60.1);
});

test("token de outra conta do Instagram é recusado e nada é gravado", async () => {
  ig.euResposta = { userId: "99999", username: "outra_conta" };
  const r = await importar("outraconta", { token: TOKEN, dias: 60 });
  assert.equal(r.statusCode, 422);
  assert.match(r.json().error, /@outra_conta.*@outraconta_1/);
  assert.equal(await lerToken("outraconta"), null);
  assert.equal((await pool.query("SELECT token_estado FROM conta WHERE id = 'outraconta'")).rows[0].token_estado, "ausente");
});

test("Meta fora do ar responde 502; Meta recusando o token (190) responde 422; nada é gravado", async () => {
  ig.euErro = new ErroIg("sem resposta", null, null);
  const fora = await importar("outraconta", { token: TOKEN });
  assert.equal(fora.statusCode, 502);
  assert.match(fora.json().error, /não respondeu/);
  assert.ok(!fora.body.includes("sem resposta"));
  ig.euErro = new ErroIg("token inválido", 190, 400);
  const recusado = await importar("outraconta", { token: TOKEN });
  assert.equal(recusado.statusCode, 422);
  assert.match(recusado.json().error, /recusou/);
  assert.ok(!recusado.body.includes("token inválido"));
  assert.equal(await lerToken("outraconta"), null);
});

test("token curto ou com espaço e dias fora de 1 a 60 respondem 422; conta inexistente 404", async () => {
  assert.equal((await importar("outraconta", { token: "curto" })).statusCode, 422);
  assert.equal((await importar("outraconta", { token: `${TOKEN} com espaço` })).statusCode, 422);
  for (const dias of [0, 61, "abc", 1.5]) assert.equal((await importar("outraconta", { token: TOKEN, dias })).statusCode, 422, String(dias));
  assert.equal((await importar("naoexiste", { token: TOKEN })).statusCode, 404);
});

test("a 11ª tentativa no mesmo minuto é bloqueada (429)", async () => {
  let ultimo = 0;
  for (let i = 0; i < 11; i++) ultimo = (await importar("outraconta", { token: "curto" })).statusCode;
  assert.equal(ultimo, 429);
});

test("exige sessão", async () => {
  const r = await app.inject({ method: "POST", url: "/api/contas/outraconta/token", payload: { token: TOKEN } });
  assert.equal(r.statusCode, 401);
});

test("conta sem ig_user_id responde 422 e nada é gravado", async () => {
  await pool.query("UPDATE conta SET ig_user_id = NULL WHERE id = 'outraconta'");
  const r = await importar("outraconta", { token: TOKEN });
  assert.equal(r.statusCode, 422);
  assert.match(r.json().error, /não está ligada ao Instagram/);
  assert.equal(await lerToken("outraconta"), null);
  assert.equal((await pool.query("SELECT ig_user_id FROM conta WHERE id = 'outraconta'")).rows[0].ig_user_id, null);
});

test("entrada fora do formato responde 422 (dias booleano, notação científica, espaços, array; token com caractere estranho)", async () => {
  for (const dias of [true, "1e1", " 7 ", [5], 1.5]) assert.equal((await importar("outraconta", { token: TOKEN, dias })).statusCode, 422, JSON.stringify(dias));
  assert.equal((await importar("outraconta", { token: `${TOKEN}/;` })).statusCode, 422);
  ig.euResposta = { userId: "17840000000000004", username: "" };
  assert.equal((await importar("outraconta", { token: TOKEN })).statusCode, 422);
});

test("o token não aparece no log da aplicação", async () => {
  const linhas: string[] = [];
  const saida = new Writable({ write(chunk, _enc, cb) { linhas.push(String(chunk)); cb(); } });
  const appLog = await novoApp({ ig, logStream: saida });
  try {
    const r = await appLog.inject({ method: "POST", url: "/api/contas/outraconta/token", headers: { cookie }, payload: { token: TOKEN, dias: 60 } });
    assert.equal(r.statusCode, 200);
    ig.euErro = new ErroIg("sem resposta", null, null);
    await appLog.inject({ method: "POST", url: "/api/contas/outraconta/token", headers: { cookie }, payload: { token: TOKEN, dias: 60 } });
  } finally {
    await appLog.close();
  }
  const log = linhas.join("");
  assert.ok(log.length > 0, "o log capturou algo");
  assert.ok(!log.includes(TOKEN));
});
