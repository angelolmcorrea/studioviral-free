import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../src/config.js";
import { pool } from "../src/db/pool.js";
import { lerToken } from "../src/instagram/tokens.js";
import { definirToken, marcarTokenInvalido, renovarTokens, avisarTokens } from "../src/publicacao/token.js";
import { IgFalso, depsTeste } from "./ig-falso.js";
import { ErroIg } from "../src/instagram/cliente.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const conta = async (id: string) =>
  (await pool.query<{ token_estado: string; token_expira_em: Date | null; token_renovado_em: Date | null }>(
    "SELECT token_estado, token_expira_em, token_renovado_em FROM conta WHERE id = $1", [id],
  )).rows[0]!;

test("definirToken grava o arquivo e marca a conta ok com a validade", async () => {
  await definirToken("outraconta", "IGAA-1", new Date("2027-01-07T12:00:00Z"));
  assert.equal(await lerToken("outraconta"), "IGAA-1");
  const c = await conta("outraconta");
  assert.equal(c.token_estado, "ok");
  assert.equal(c.token_expira_em!.toISOString(), "2027-01-07T12:00:00.000Z");
  // O token importado pode ser mais velho que "agora": a renovação conta a partir de expira − 60 dias.
  assert.equal(c.token_renovado_em!.toISOString(), "2026-11-08T12:00:00.000Z");
});

test("definirToken: token importado com 40 dias de vida já nasce com 20 dias e renova na primeira volta", async () => {
  const agora = new Date();
  await definirToken("outraconta", "T", new Date(agora.getTime() + 40 * 86_400_000));
  assert.equal(await renovarTokens(agora, depsTeste(new IgFalso())), 1);
});

test("marcarTokenInvalido marca uma vez e registra um evento de erro só na transição", async () => {
  await definirRenovado("outraconta", "IGAA-1", new Date(Date.now() + 86_400_000), new Date());
  await marcarTokenInvalido("outraconta", "código 190");
  await marcarTokenInvalido("outraconta", "código 190");
  assert.equal((await conta("outraconta")).token_estado, "invalido");
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'token_invalido' AND nivel = 'erro' AND conta_id = 'outraconta'");
  assert.equal(ev.rowCount, 1);
});

const DIA = 86_400_000;

// definirToken deriva token_renovado_em da validade; os testes de renovação precisam de uma data de renovação própria.
async function definirRenovado(id: string, token: string, expira: Date, renovadoEm: Date): Promise<void> {
  await definirToken(id, token, expira);
  await pool.query("UPDATE conta SET token_renovado_em = $2 WHERE id = $1", [id, renovadoEm]);
}

test("renova o token com 7 dias: grava o novo no arquivo e a nova validade", async () => {
  const agora = new Date();
  await definirRenovado("outraconta", "VELHO", new Date(agora.getTime() + 40 * DIA), new Date(agora.getTime() - 7 * DIA - 60_000));
  const ig = new IgFalso();
  assert.equal(await renovarTokens(agora, depsTeste(ig)), 1);
  assert.equal(await lerToken("outraconta"), "token-renovado");
  const c = await conta("outraconta");
  assert.equal(c.token_expira_em!.getTime(), agora.getTime() + 5_184_000 * 1000);
  assert.equal(c.token_renovado_em!.toISOString(), agora.toISOString());
  assert.equal(await renovarTokens(agora, depsTeste(ig)), 0, "recém-renovado não renova de novo");
});

test("token com menos de 7 dias não renova; conta sem token não renova", async () => {
  const agora = new Date();
  await definirRenovado("outraconta", "T", new Date(agora.getTime() + 50 * DIA), new Date(agora.getTime() - 6 * DIA));
  const ig = new IgFalso();
  assert.equal(await renovarTokens(agora, depsTeste(ig)), 0);
  assert.equal(ig.vezes("renovarToken"), 0);
});

test("renovação recusada com 190 marca a conta inválida", async () => {
  const agora = new Date();
  await definirRenovado("outraconta", "T", new Date(agora.getTime() + 30 * DIA), new Date(agora.getTime() - 8 * DIA));
  const ig = new IgFalso();
  ig.falhar("renovarToken", new ErroIg("Instagram API [refresh_access_token]: inválido (código 190)", 190, 400));
  assert.equal(await renovarTokens(agora, depsTeste(ig)), 0);
  assert.equal((await conta("outraconta")).token_estado, "invalido");
});

test("falha que não é 190 avisa e só tenta de novo depois de 1 h", async () => {
  const agora = new Date();
  await definirRenovado("outraconta", "T", new Date(agora.getTime() + 30 * DIA), new Date(agora.getTime() - 8 * DIA));
  const ig = new IgFalso();
  ig.falhar("renovarToken", new ErroIg("Instagram API [refresh_access_token]: sem resposta", null, null));
  await renovarTokens(agora, depsTeste(ig));
  assert.equal((await conta("outraconta")).token_estado, "ok");
  await renovarTokens(new Date(agora.getTime() + 30 * 60_000), depsTeste(ig));
  assert.equal(ig.vezes("renovarToken"), 1, "não retenta antes de 1 h");
  await renovarTokens(new Date(agora.getTime() + 61 * 60_000), depsTeste(ig));
  assert.equal(ig.vezes("renovarToken"), 2);
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'token_renovacao_falhou'");
  assert.equal(ev.rows[0]!.nivel, "aviso");
});

test("vencendo em menos de 14 dias: um aviso de erro por dia", async () => {
  const agora = new Date();
  await definirRenovado("outraconta", "T", new Date(agora.getTime() + 10 * DIA), agora);
  assert.equal(await avisarTokens(agora), 1);
  assert.equal(await avisarTokens(new Date(agora.getTime() + 60 * 60_000)), 0);
  assert.equal(await avisarTokens(new Date(agora.getTime() + DIA + 60_000)), 1);
  const ev = await pool.query<{ nivel: string; mensagem: string }>("SELECT nivel, mensagem FROM evento WHERE tipo = 'token_vencendo' ORDER BY id");
  assert.equal(ev.rowCount, 2);
  assert.equal(ev.rows[0]!.nivel, "erro");
  assert.match(ev.rows[0]!.mensagem, /@outraconta_1 vence em 10 dias/);
});

test("token vencido vira inválido", async () => {
  const agora = new Date();
  await definirRenovado("outraconta", "T", new Date(agora.getTime() - 60_000), new Date(agora.getTime() - 60 * DIA));
  await avisarTokens(agora);
  assert.equal((await conta("outraconta")).token_estado, "invalido");
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'token_invalido'");
  assert.equal(ev.rowCount, 1);
});

test("arquivo de token corrompido de uma conta só avisa nela; a outra renova", async () => {
  const agora = new Date();
  const velho = new Date(agora.getTime() - 8 * DIA);
  await definirRenovado("outraconta", "T-outraconta", new Date(agora.getTime() + 30 * DIA), velho);
  await definirRenovado("lojaexemplo", "T-loja", new Date(agora.getTime() + 30 * DIA), velho);
  await mkdir(config.secretsDir, { recursive: true });
  await writeFile(path.join(config.secretsDir, "ig-outraconta.json"), "{ isto não é json");
  const ig = new IgFalso();
  assert.equal(await renovarTokens(agora, depsTeste(ig)), 1);
  assert.equal(await lerToken("lojaexemplo"), "token-renovado");
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'token_renovacao_falhou' AND conta_id = 'outraconta'");
  assert.equal(ev.rows[0]!.nivel, "aviso");
});
