import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel, vencer } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { prepararToken } from "./ig-falso.js";
import { prepararYoutube, YoutubeFalso, depsYoutubeTeste } from "./youtube-falso.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";
import {
  executarYoutube, marcarConferidoYoutube, reconciliarYoutube, reivindicarRecuperacoesYoutube, reivindicarYoutube,
} from "../src/youtube/publicar.js";
import { ErroYoutube } from "../src/youtube/cliente.js";
import { YT_CUSTO_UPLOAD } from "../src/youtube/regras.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

// Reel do Outra Conta reivindicado no Instagram e já reivindicado para o YouTube (estado 'enviando').
async function emEnvio(): Promise<{ pecaId: string; fechar: () => Promise<void> }> {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararYoutube("outraconta");
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  const ids = await reivindicarYoutube(new Date());
  assert.deepEqual(ids, [pecaId]);
  return { pecaId, fechar: () => app.close() };
}
const linha = async (id: string) =>
  (await pool.query<{ estado: string; session_url: string | null; video_id: string | null; privacidade: string | null; tentativas: number; erro: string | null }>(
    "SELECT estado, session_url, video_id, privacidade, tentativas, erro FROM publicacao_youtube WHERE peca_id = $1", [id],
  )).rows[0]!;
const cota = async () => (await pool.query<{ unidades: number }>("SELECT unidades FROM youtube_cota_dia")).rows[0]?.unidades ?? 0;

test("reivindicarYoutube pega a linha pendente uma vez e reserva a cota", async () => {
  const { pecaId, fechar } = await emEnvio();
  assert.deepEqual(await reivindicarYoutube(new Date()), []);
  assert.equal((await linha(pecaId)).estado, "enviando");
  assert.equal(await cota(), YT_CUSTO_UPLOAD);
  await fechar();
});

test("sem cota no dia, a linha fica pendente e nada é reivindicado", async () => {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararYoutube("outraconta");
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  await pool.query("INSERT INTO youtube_cota_dia (dia, unidades) VALUES ((now() AT TIME ZONE 'America/Los_Angeles')::date, 9500)");
  assert.deepEqual(await reivindicarYoutube(new Date()), []);
  assert.equal((await linha(pecaId)).estado, "pendente");
  await app.close();
});

test("caminho feliz: sessão gravada antes dos bytes, partes, vídeo -> publicada, privada, aviso", async () => {
  const { pecaId, fechar } = await emEnvio();
  const yt = new YoutubeFalso();
  assert.equal(await executarYoutube(pecaId, depsYoutubeTeste(yt)), "publicada");
  const l = await linha(pecaId);
  assert.equal(l.estado, "publicada");
  assert.equal(l.video_id, "VID-1");
  assert.equal(l.privacidade, "private");
  assert.ok(l.session_url);
  assert.equal(yt.vezes("abrirSessao"), 1);
  assert.ok(yt.partes.length >= 1);
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'youtube_publicada' AND peca_id = $1", [pecaId]);
  assert.equal(ev.rows[0]!.nivel, "aviso"); // privado: o usuário precisa publicar à mão
  await fechar();
});

test("YouTube público e aceito: evento de info", async () => {
  const { pecaId, fechar } = await emEnvio();
  const yt = new YoutubeFalso();
  yt.privacidadeFinal = "public";
  assert.equal(await executarYoutube(pecaId, depsYoutubeTeste(yt)), "publicada");
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'youtube_publicada' AND peca_id = $1", [pecaId]);
  assert.equal(ev.rows[0]!.nivel, "info");
  await fechar();
});

test("queda no meio dos bytes: sessão fica gravada e a retomada NÃO abre sessão nova", async () => {
  const { pecaId, fechar } = await emEnvio();
  const yt = new YoutubeFalso();
  yt.falhar("enviarParte", new ErroYoutube("sem resposta", null, null));
  assert.equal(await executarYoutube(pecaId, depsYoutubeTeste(yt)), "pendente");
  assert.equal((await linha(pecaId)).estado, "enviando"); // lease vencido, esperando a recuperação
  assert.ok((await linha(pecaId)).session_url);
  const ids = await reivindicarRecuperacoesYoutube(new Date(Date.now() + 60_000));
  assert.deepEqual(ids, [pecaId]);
  assert.equal(await reconciliarYoutube(pecaId, depsYoutubeTeste(yt)), "publicada");
  assert.equal(yt.vezes("abrirSessao"), 1); // nunca duas sessões, nunca dois vídeos
  assert.equal((await linha(pecaId)).estado, "publicada");
  await fechar();
});

test("recuperação sem sessão gravada volta a linha para pendente (nada foi enviado)", async () => {
  const { pecaId, fechar } = await emEnvio();
  await pool.query("UPDATE publicacao_youtube SET lease_ate = now() - interval '1 minute' WHERE peca_id = $1", [pecaId]);
  await reivindicarRecuperacoesYoutube(new Date());
  assert.equal(await reconciliarYoutube(pecaId, depsYoutubeTeste(new YoutubeFalso())), "pendente");
  assert.equal((await linha(pecaId)).estado, "pendente");
  await fechar();
});

test("sessão perdida (404) vira conferir_a_mao com aviso de erro", async () => {
  const { pecaId, fechar } = await emEnvio();
  await pool.query("UPDATE publicacao_youtube SET session_url = 'https://u.teste/x' WHERE peca_id = $1", [pecaId]);
  const yt = new YoutubeFalso();
  yt.falhar("consultarSessao", new ErroYoutube("não existe mais", "sessao_perdida", 404));
  assert.equal(await reconciliarYoutube(pecaId, depsYoutubeTeste(yt)), "conferir");
  assert.equal((await linha(pecaId)).estado, "conferir_a_mao");
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'youtube_conferir'");
  assert.equal(ev.rows[0]!.nivel, "erro");
  await fechar();
});

test("estourou o teto de retomadas: conferir_a_mao", async () => {
  const { pecaId, fechar } = await emEnvio();
  await pool.query("UPDATE publicacao_youtube SET session_url = 'https://u.teste/x', tentativas = 6 WHERE peca_id = $1", [pecaId]);
  assert.equal(await reconciliarYoutube(pecaId, depsYoutubeTeste(new YoutubeFalso())), "conferir");
  await fechar();
});

test("cota estourada no Google (antes da sessão): a linha volta a pendente e a cota do dia zera", async () => {
  const { pecaId, fechar } = await emEnvio();
  const yt = new YoutubeFalso();
  yt.falhar("abrirSessao", new ErroYoutube("quota", "quotaExceeded", 403));
  assert.equal(await executarYoutube(pecaId, depsYoutubeTeste(yt)), "pendente");
  assert.equal((await linha(pecaId)).estado, "pendente");
  assert.equal(await cota(), 10_000);
  assert.deepEqual(await reivindicarYoutube(new Date()), []); // espera o dia seguinte
  await fechar();
});

test("falha antes da sessão (token inválido) é falha simples e marca a conta", async () => {
  const { pecaId, fechar } = await emEnvio();
  await pool.query("UPDATE conta SET youtube_access_expira_em = now() - interval '1 hour' WHERE id = 'outraconta'");
  const yt = new YoutubeFalso();
  yt.falhar("renovar", new ErroYoutube("revogado", "invalid_grant", 400));
  assert.equal(await executarYoutube(pecaId, depsYoutubeTeste(yt)), "falhou");
  assert.equal((await linha(pecaId)).estado, "falhou");
  assert.equal((await pool.query<{ youtube_estado: string }>("SELECT youtube_estado FROM conta WHERE id = 'outraconta'")).rows[0]!.youtube_estado, "invalido");
  assert.equal(yt.vezes("abrirSessao"), 0);
  await fechar();
});

test("marcarConferidoYoutube só sai de conferir_a_mao", async () => {
  const { pecaId, fechar } = await emEnvio();
  assert.equal(await marcarConferidoYoutube(pecaId, true), false);
  await pool.query("UPDATE publicacao_youtube SET estado = 'conferir_a_mao' WHERE peca_id = $1", [pecaId]);
  assert.equal(await marcarConferidoYoutube(pecaId, true), true);
  assert.equal((await linha(pecaId)).estado, "publicada");
  await fechar();
});

test("308 sem progresso: não gira para sempre, mantém a sessão e a recuperação a retoma", async () => {
  const { pecaId, fechar } = await emEnvio();
  const yt = new YoutubeFalso();
  yt.modoParte = "sem_progresso";
  assert.equal(await executarYoutube(pecaId, depsYoutubeTeste(yt)), "pendente");
  assert.equal(yt.vezes("enviarParte"), 1);
  assert.equal(yt.vezes("abrirSessao"), 1);
  assert.ok((await linha(pecaId)).session_url);
  await fechar();
});

test("recebidos >= total sem completo no meio do loop: erro, sem parte vazia e sem segunda sessão", async () => {
  const { pecaId, fechar } = await emEnvio();
  const yt = new YoutubeFalso();
  yt.modoParte = "excesso";
  assert.equal(await executarYoutube(pecaId, depsYoutubeTeste(yt)), "pendente");
  assert.ok(yt.partes.every((p) => p.fim >= p.inicio));
  assert.equal(yt.vezes("abrirSessao"), 1);
  await fechar();
});
