import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { lerTokensYoutube } from "../src/youtube/tokens.js";
import { ErroYoutube } from "../src/youtube/cliente.js";
import { desconectarYoutube } from "../src/youtube/desconectar.js";
import { prepararYoutube, YoutubeFalso, depsYoutubeTeste } from "./youtube-falso.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const conta = async () =>
  (await pool.query<{ youtube_estado: string; youtube_canal_id: string | null; youtube_canal_nome: string | null; youtube_access_expira_em: Date | null }>(
    "SELECT youtube_estado, youtube_canal_id, youtube_canal_nome, youtube_access_expira_em FROM conta WHERE id = 'outraconta'",
  )).rows[0]!;
const evento = async (tipo: string) => (await pool.query("SELECT 1 FROM evento WHERE tipo = $1 AND conta_id = 'outraconta'", [tipo])).rowCount;

test("desconecta: revoga no Google, apaga o arquivo e zera a conta", async () => {
  await prepararYoutube("outraconta");
  const yt = new YoutubeFalso();
  assert.equal(await desconectarYoutube("outraconta", depsYoutubeTeste(yt)), "ok");
  assert.deepEqual(yt.revogados, ["yt-refresh"]);
  assert.equal(await lerTokensYoutube("outraconta"), null);
  assert.deepEqual(await conta(), { youtube_estado: "ausente", youtube_canal_id: null, youtube_canal_nome: null, youtube_access_expira_em: null });
  assert.equal(await evento("youtube_desconectado"), 1);
});

test("conta que não está conectada e conta inexistente", async () => {
  const d = depsYoutubeTeste(new YoutubeFalso());
  assert.equal(await desconectarYoutube("outraconta", d), "nao_conectada");
  assert.equal(await desconectarYoutube("nao-existe", d), "inexistente");
});

test("recusa com envio em andamento e não mexe em nada", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararYoutube("outraconta");
  await pool.query("INSERT INTO publicacao_youtube (peca_id, conta_id, estado) VALUES ($1, 'outraconta', 'enviando')", [pecaId]);
  const yt = new YoutubeFalso();
  assert.equal(await desconectarYoutube("outraconta", depsYoutubeTeste(yt)), "enviando");
  assert.equal(yt.vezes("revogar"), 0);
  assert.notEqual(await lerTokensYoutube("outraconta"), null);
  assert.equal((await conta()).youtube_estado, "ok");
  await app.close();
});

test("pendente vira falhou com o motivo; conferir_a_mao e publicada ficam como estão", async () => {
  const app = await novoApp();
  const a = (await pecaDeReel(app, "Qua-1900")).pecaId;
  const b = (await pecaDeReel(app, "Qui-1900")).pecaId;
  const c = (await pecaDeReel(app, "Sex-1900")).pecaId;
  await prepararYoutube("outraconta");
  await pool.query("INSERT INTO publicacao_youtube (peca_id, conta_id, estado) VALUES ($1, 'outraconta', 'pendente'), ($2, 'outraconta', 'conferir_a_mao'), ($3, 'outraconta', 'publicada')", [a, b, c]);
  assert.equal(await desconectarYoutube("outraconta", depsYoutubeTeste(new YoutubeFalso())), "ok");
  const e = Object.fromEntries((await pool.query<{ peca_id: string; estado: string; erro: string | null }>("SELECT peca_id, estado, erro FROM publicacao_youtube")).rows.map((l) => [l.peca_id, l]));
  assert.equal(e[a]!.estado, "falhou");
  assert.match(e[a]!.erro ?? "", /desconectado/);
  assert.equal(e[b]!.estado, "conferir_a_mao");
  assert.equal(e[c]!.estado, "publicada");
  await app.close();
});

test("falha ao revogar no Google não impede desconectar; vira aviso", async () => {
  await prepararYoutube("outraconta");
  const yt = new YoutubeFalso();
  yt.falhar("revogar", new ErroYoutube("sem resposta", null, null));
  assert.equal(await desconectarYoutube("outraconta", depsYoutubeTeste(yt)), "ok");
  assert.equal(await lerTokensYoutube("outraconta"), null);
  assert.equal((await conta()).youtube_estado, "ausente");
  assert.equal(await evento("youtube_revogacao_falhou"), 1);
});

test("conta inválida (token já invalidado) também pode ser desconectada", async () => {
  await prepararYoutube("outraconta");
  await pool.query("UPDATE conta SET youtube_estado = 'invalido' WHERE id = 'outraconta'");
  assert.equal(await desconectarYoutube("outraconta", depsYoutubeTeste(new YoutubeFalso())), "ok");
  assert.equal((await conta()).youtube_estado, "ausente");
});
