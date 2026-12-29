import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { IgFalso, depsTeste } from "./ig-falso.js";
import { prepararYoutube, YoutubeFalso, depsYoutubeTeste } from "./youtube-falso.js";
import { ErroYoutube } from "../src/youtube/cliente.js";
import { coletarMetricasYoutube, reivindicarMetricasYoutube } from "../src/youtube/metricas.js";
import { tick, type DepsTick } from "../src/relogio/tick.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

const AGORA = new Date("2026-11-26T15:00:00Z");

async function publicada(app: Awaited<ReturnType<typeof novoApp>>, chave: string, videoId: string): Promise<string> {
  const { pecaId } = await pecaDeReel(app, chave);
  await pool.query(
    "INSERT INTO publicacao_youtube (peca_id, conta_id, estado, video_id, privacidade, atualizado_em) VALUES ($1, 'outraconta', 'publicada', $2, 'private', $3)",
    [pecaId, videoId, AGORA],
  );
  return pecaId;
}
const cotaUsada = async () => (await pool.query<{ unidades: number }>("SELECT unidades FROM youtube_cota_dia")).rows[0]?.unidades ?? 0;
const snapshots = async () => (await pool.query<{ peca_id: string; views: number; curtidas: number | null; comentarios: number | null }>("SELECT peca_id, views, curtidas, comentarios FROM metrica_youtube ORDER BY views")).rows;

test("reivindica só vídeo publicado de conta ok, uma vez por intervalo, e reserva 1 unidade de cota", async () => {
  const app = await novoApp();
  const a = await publicada(app, "Qua-1900", "VID-A");
  const outra = (await pecaDeReel(app, "Qui-1900")).pecaId;
  await pool.query("INSERT INTO publicacao_youtube (peca_id, conta_id, estado) VALUES ($1, 'outraconta', 'pendente')", [outra]); // não publicada
  await prepararYoutube("outraconta", AGORA);
  const g = await reivindicarMetricasYoutube(AGORA);
  assert.deepEqual(g, [{ contaId: "outraconta", itens: [{ pecaId: a, videoId: "VID-A" }] }]);
  assert.equal(await cotaUsada(), 1);
  assert.deepEqual(await reivindicarMetricasYoutube(new Date(AGORA.getTime() + 60_000)), []); // dentro das 6 h
  assert.equal((await reivindicarMetricasYoutube(new Date(AGORA.getTime() + 7 * 3_600_000))).length, 1);
  await app.close();
});

test("conta sem conexão ok, vídeo velho e cota esgotada não são reivindicados", async () => {
  const app = await novoApp();
  await publicada(app, "Qua-1900", "VID-A"); // conta ainda não conectada
  assert.deepEqual(await reivindicarMetricasYoutube(AGORA), []);
  await prepararYoutube("outraconta", AGORA);
  assert.deepEqual(await reivindicarMetricasYoutube(AGORA, 0), []); // sem cota
  await pool.query("UPDATE publicacao_youtube SET atualizado_em = $1", [new Date(AGORA.getTime() - 61 * 86_400_000)]);
  assert.deepEqual(await reivindicarMetricasYoutube(AGORA), []); // fora da janela de 60 dias
  await app.close();
});

test("coleta grava o retrato do dia e a segunda coleta no mesmo dia sobrescreve", async () => {
  const app = await novoApp();
  const a = await publicada(app, "Qua-1900", "VID-A");
  await prepararYoutube("outraconta", AGORA);
  const yt = new YoutubeFalso();
  yt.estatisticasPorVideo.set("VID-A", { views: 10, curtidas: 2, comentarios: null });
  const g = (await reivindicarMetricasYoutube(AGORA))[0]!;
  assert.equal(await coletarMetricasYoutube(g, depsYoutubeTeste(yt, () => AGORA)), 1);
  assert.deepEqual(await snapshots(), [{ peca_id: a, views: 10, curtidas: 2, comentarios: null }]);
  yt.estatisticasPorVideo.set("VID-A", { views: 25, curtidas: 4, comentarios: 1 });
  await coletarMetricasYoutube(g, depsYoutubeTeste(yt, () => new Date(AGORA.getTime() + 3_600_000)));
  assert.deepEqual(await snapshots(), [{ peca_id: a, views: 25, curtidas: 4, comentarios: 1 }]);
  await app.close();
});

test("vídeo ausente da resposta é pulado; a chamada leva todos os ids de uma vez", async () => {
  const app = await novoApp();
  await publicada(app, "Qua-1900", "VID-A");
  await publicada(app, "Qui-1900", "VID-B");
  await prepararYoutube("outraconta", AGORA);
  const yt = new YoutubeFalso();
  yt.estatisticasPorVideo.set("VID-A", { views: 3, curtidas: 0, comentarios: 0 });
  const g = (await reivindicarMetricasYoutube(AGORA))[0]!;
  assert.equal(await coletarMetricasYoutube(g, depsYoutubeTeste(yt, () => AGORA)), 1);
  assert.equal(yt.lotes.length, 1);
  assert.deepEqual([...yt.lotes[0]!].sort(), ["VID-A", "VID-B"]);
  await app.close();
});

test("token invalidado marca a conta; erro qualquer vira aviso e não lança", async () => {
  const app = await novoApp();
  await publicada(app, "Qua-1900", "VID-A");
  await prepararYoutube("outraconta", AGORA);
  const g = (await reivindicarMetricasYoutube(AGORA))[0]!;
  const ruim = new YoutubeFalso();
  ruim.falhar("estatisticas", new ErroYoutube("negado", "authError", 401));
  assert.equal(await coletarMetricasYoutube(g, depsYoutubeTeste(ruim, () => AGORA)), 0);
  assert.equal((await pool.query<{ youtube_estado: string }>("SELECT youtube_estado FROM conta WHERE id = 'outraconta'")).rows[0]!.youtube_estado, "invalido");
  await prepararYoutube("outraconta", AGORA);
  const rede = new YoutubeFalso();
  rede.falhar("estatisticas", new ErroYoutube("sem resposta", null, null));
  assert.equal(await coletarMetricasYoutube(g, depsYoutubeTeste(rede, () => AGORA)), 0);
  assert.equal((await pool.query("SELECT 1 FROM evento WHERE tipo = 'youtube_metricas_falhou'")).rowCount, 1);
  await app.close();
});

test("uma volta do relógio coleta as métricas, e YouTube quebrado não derruba o resto", async () => {
  const app = await novoApp();
  const a = await publicada(app, "Qua-1900", "VID-A");
  await prepararYoutube("outraconta");
  const yt = new YoutubeFalso();
  yt.estatisticasPorVideo.set("VID-A", { views: 42, curtidas: 5, comentarios: 1 });
  const tarefas: Promise<unknown>[] = [];
  const d: DepsTick = { ...depsTeste(new IgFalso()), avisar: null, despachar: (t) => { tarefas.push(t()); }, youtube: depsYoutubeTeste(yt) };
  await tick(new Date(), d);
  await Promise.all(tarefas);
  assert.deepEqual(await snapshots(), [{ peca_id: a, views: 42, curtidas: 5, comentarios: 1 }]);
  await app.close();
});
