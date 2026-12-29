import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { lerTokensYoutube } from "../src/youtube/tokens.js";
import { definirTokenYoutube, garantirAcesso, marcarTokenYoutubeInvalido } from "../src/youtube/token.js";
import { ErroYoutube } from "../src/youtube/cliente.js";
import { CANAL, TOKENS, YoutubeFalso, depsYoutubeTeste, prepararYoutube } from "./youtube-falso.js";
import { desconectarYoutube } from "../src/youtube/desconectar.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const conta = async (id: string) =>
  (await pool.query<{ youtube_estado: string; youtube_canal_id: string | null; youtube_canal_nome: string | null; youtube_access_expira_em: Date | null }>(
    "SELECT youtube_estado, youtube_canal_id, youtube_canal_nome, youtube_access_expira_em FROM conta WHERE id = $1", [id],
  )).rows[0]!;

test("definirTokenYoutube grava o arquivo, o canal e a validade", async () => {
  const agora = new Date("2026-11-26T12:00:00Z");
  await definirTokenYoutube("outraconta", TOKENS, CANAL, agora);
  assert.deepEqual(await lerTokensYoutube("outraconta"), { accessToken: "yt-acesso", refreshToken: "yt-refresh" });
  const c = await conta("outraconta");
  assert.equal(c.youtube_estado, "ok");
  assert.equal(c.youtube_canal_id, "UC-teste");
  assert.equal(c.youtube_canal_nome, "Canal de Teste");
  assert.equal(c.youtube_access_expira_em!.toISOString(), "2026-11-26T13:00:00.000Z");
});

test("renovação sem refresh novo mantém o refresh antigo do arquivo", async () => {
  const agora = new Date("2026-11-26T12:00:00Z");
  await definirTokenYoutube("outraconta", TOKENS, CANAL, agora);
  await definirTokenYoutube("outraconta", { accessToken: "novo", refreshToken: null, accessExpiraEmSeg: 3600 }, null, agora);
  assert.deepEqual(await lerTokensYoutube("outraconta"), { accessToken: "novo", refreshToken: "yt-refresh" });
  assert.equal((await conta("outraconta")).youtube_canal_nome, "Canal de Teste"); // canal null não apaga
});

test("garantirAcesso devolve o token atual quando ainda tem mais de 5 min", async () => {
  const agora = new Date("2026-11-26T12:00:00Z");
  await definirTokenYoutube("outraconta", TOKENS, CANAL, agora);
  const yt = new YoutubeFalso();
  assert.equal(await garantirAcesso("outraconta", new Date("2026-11-26T12:30:00Z"), depsYoutubeTeste(yt)), "yt-acesso");
  assert.equal(yt.vezes("renovar"), 0);
});

test("garantirAcesso renova quando faltam menos de 5 min", async () => {
  const agora = new Date("2026-11-26T12:00:00Z");
  await definirTokenYoutube("outraconta", TOKENS, CANAL, agora);
  const yt = new YoutubeFalso();
  const depois = new Date("2026-11-26T12:57:00Z");
  assert.equal(await garantirAcesso("outraconta", depois, depsYoutubeTeste(yt)), "yt-acesso-2");
  assert.deepEqual(yt.renovados, ["yt-refresh"]);
  assert.deepEqual(await lerTokensYoutube("outraconta"), { accessToken: "yt-acesso-2", refreshToken: "yt-refresh" });
});

test("garantirAcesso com invalid_grant marca a conta inválida e devolve null", async () => {
  const agora = new Date("2026-11-26T12:00:00Z");
  await definirTokenYoutube("outraconta", TOKENS, CANAL, agora);
  const yt = new YoutubeFalso();
  yt.falhar("renovar", new ErroYoutube("revogado", "invalid_grant", 400));
  assert.equal(await garantirAcesso("outraconta", new Date("2026-11-26T12:58:00Z"), depsYoutubeTeste(yt)), null);
  assert.equal((await conta("outraconta")).youtube_estado, "invalido");
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'youtube_token_invalido' AND conta_id = 'outraconta'");
  assert.equal(ev.rowCount, 1);
});

test("garantirAcesso com erro de rede propaga e não invalida a conta", async () => {
  const agora = new Date("2026-11-26T12:00:00Z");
  await definirTokenYoutube("outraconta", TOKENS, CANAL, agora);
  const yt = new YoutubeFalso();
  yt.falhar("renovar", new ErroYoutube("sem resposta", null, null));
  await assert.rejects(garantirAcesso("outraconta", new Date("2026-11-26T12:58:00Z"), depsYoutubeTeste(yt)));
  assert.equal((await conta("outraconta")).youtube_estado, "ok");
});

test("garantirAcesso sem conexão devolve null; marcarTokenYoutubeInvalido avisa uma vez só", async () => {
  assert.equal(await garantirAcesso("outraconta", new Date(), depsYoutubeTeste(new YoutubeFalso())), null);
  await definirTokenYoutube("outraconta", TOKENS, CANAL, new Date());
  await marcarTokenYoutubeInvalido("outraconta", "x");
  await marcarTokenYoutubeInvalido("outraconta", "x");
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'youtube_token_invalido'");
  assert.equal(ev.rowCount, 1);
});

test("renovação que termina depois do Desconectar não ressuscita a conta nem recria o arquivo", async () => {
  await prepararYoutube("outraconta", new Date("2026-11-26T12:00:00Z"));
  const yt = new YoutubeFalso();
  const original = yt.renovar.bind(yt);
  yt.renovar = async (r: string) => {
    const novo = await original(r);
    await desconectarYoutube("outraconta", { youtube: yt }); // o operador desconecta enquanto o Google responde
    return novo;
  };
  const t = await garantirAcesso("outraconta", new Date("2026-11-26T14:00:00Z"), { youtube: yt });
  assert.equal(t, null);
  assert.equal((await conta("outraconta")).youtube_estado, "ausente");
  assert.equal(await lerTokensYoutube("outraconta"), null);
});
