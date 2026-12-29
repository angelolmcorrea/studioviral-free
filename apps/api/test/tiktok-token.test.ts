import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { lerTokensTikTok } from "../src/tiktok/tokens.js";
import { definirTokenTikTok, marcarTokenTikTokInvalido, renovarTokensTikTok } from "../src/tiktok/token.js";
import { ErroTikTok } from "../src/tiktok/cliente.js";
import { TikTokFalso, TOKENS, depsTikTokTeste } from "./tiktok-falso.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const conta = async (id: string) =>
  (await pool.query<{ tiktok_estado: string; tiktok_open_id: string | null; tiktok_access_expira_em: Date | null; tiktok_refresh_expira_em: Date | null }>(
    "SELECT tiktok_estado, tiktok_open_id, tiktok_access_expira_em, tiktok_refresh_expira_em FROM conta WHERE id = $1", [id],
  )).rows[0]!;

test("definirTokenTikTok grava o arquivo e marca a conta ok com as validades", async () => {
  const agora = new Date("2026-11-20T12:00:00Z");
  await definirTokenTikTok("outraconta", TOKENS, agora);
  assert.deepEqual(await lerTokensTikTok("outraconta"), { accessToken: "tt-acesso", refreshToken: "tt-refresh" });
  const c = await conta("outraconta");
  assert.equal(c.tiktok_estado, "ok");
  assert.equal(c.tiktok_open_id, "open-1");
  assert.equal(c.tiktok_access_expira_em!.toISOString(), "2026-11-21T12:00:00.000Z");
  assert.equal(c.tiktok_refresh_expira_em!.toISOString(), "2027-11-20T12:00:00.000Z");
});

test("lerTokensTikTok devolve null quando não há arquivo", async () => {
  assert.equal(await lerTokensTikTok("lojaexemplo"), null);
});

test("marcarTokenTikTokInvalido marca uma vez e registra um único evento de erro", async () => {
  await definirTokenTikTok("outraconta", TOKENS, new Date());
  await marcarTokenTikTokInvalido("outraconta", "invalid_grant");
  await marcarTokenTikTokInvalido("outraconta", "invalid_grant");
  assert.equal((await conta("outraconta")).tiktok_estado, "invalido");
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'tiktok_token_invalido' AND nivel = 'erro' AND conta_id = 'outraconta'");
  assert.equal(ev.rowCount, 1);
});

test("renovarTokensTikTok renova só o que vence em menos de 6 h e guarda o refresh novo", async () => {
  const agora = new Date("2026-11-20T12:00:00Z");
  await definirTokenTikTok("outraconta", { ...TOKENS, accessExpiraEmSeg: 5 * 3600 }, agora); // vence em 5 h
  await definirTokenTikTok("lojaexemplo", TOKENS, agora); // vence em 24 h
  const tt = new TikTokFalso();
  assert.equal(await renovarTokensTikTok(agora, depsTikTokTeste(tt)), 1);
  assert.deepEqual(tt.renovados, ["tt-refresh"]);
  assert.deepEqual(await lerTokensTikTok("outraconta"), { accessToken: "tt-acesso-2", refreshToken: "tt-refresh-2" });
});

test("renovarTokensTikTok: falha passageira avisa e só retenta depois de 1 h", async () => {
  const agora = new Date("2026-11-20T12:00:00Z");
  await definirTokenTikTok("outraconta", { ...TOKENS, accessExpiraEmSeg: 3600 }, agora);
  const tt = new TikTokFalso();
  tt.falhar("renovar", new ErroTikTok("TikTok API [refresh]: sem resposta", null, null));
  assert.equal(await renovarTokensTikTok(agora, depsTikTokTeste(tt)), 0);
  assert.equal((await conta("outraconta")).tiktok_estado, "ok");
  assert.equal(await renovarTokensTikTok(new Date(agora.getTime() + 30 * 60_000), depsTikTokTeste(tt)), 0);
  assert.equal(tt.vezes("renovar"), 1);
  assert.equal(await renovarTokensTikTok(new Date(agora.getTime() + 61 * 60_000), depsTikTokTeste(tt)), 1);
});

test("renovarTokensTikTok: invalid_grant marca a conta como inválida", async () => {
  const agora = new Date("2026-11-20T12:00:00Z");
  await definirTokenTikTok("outraconta", { ...TOKENS, accessExpiraEmSeg: 3600 }, agora);
  const tt = new TikTokFalso();
  tt.falhar("renovar", new ErroTikTok("refresh vencido", "invalid_grant", 400));
  await renovarTokensTikTok(agora, depsTikTokTeste(tt));
  assert.equal((await conta("outraconta")).tiktok_estado, "invalido");
});
