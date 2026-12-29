import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, resetar, semear, CONCLUSAO } from "./helpers.js";
import { IgFalso, depsTeste, publicando } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { ErroIg } from "../src/instagram/cliente.js";
import { executarPublicacao } from "../src/publicacao/publicar.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

const peca = async (id: string) =>
  (await pool.query<{
    estado: string; erro: string | null; ig_container_id: string | null; ig_media_id: string | null;
    permalink: string | null; publicada_em: Date | null; conferir_a_mao: boolean; publicando_ate: Date | null;
  }>("SELECT estado, erro, ig_container_id, ig_media_id, permalink, publicada_em, conferir_a_mao, publicando_ate FROM peca WHERE id = $1", [id])).rows[0]!;
const links = async (id: string) => (await pool.query("SELECT 1 FROM link_midia WHERE peca_id = $1", [id])).rowCount;

test("carrossel: filhos, espera, pai, publica; grava media, permalink e revoga os links", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "publicada");
  assert.deepEqual(
    ig.chamadas.filter((c) => c !== "statusContainer"),
    ["criarImagemCarrossel", "criarImagemCarrossel", "criarCarrossel", "publicar", "permalink"],
  );
  assert.equal(ig.urls.length, 2);
  assert.ok(ig.urls.every((u) => /^https:\/\/sv\.teste\/api\/publico\/midia\/.+\.jpg$/.test(u)));
  assert.deepEqual(ig.legendas, [CONCLUSAO.legenda]);
  const p = await peca(id);
  assert.equal(p.estado, "publicada");
  assert.equal(p.ig_container_id, "carrossel-3");
  assert.equal(p.ig_media_id, "media-4");
  assert.equal(p.permalink, "https://www.instagram.com/p/media-4/");
  assert.ok(p.publicada_em);
  assert.equal(p.publicando_ate, null);
  assert.equal(await links(id), 0);
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'peca_publicada' AND peca_id = $1", [id]);
  assert.equal(ev.rows[0]!.nivel, "info");
});

test("reel: espera o processamento (IN_PROGRESS) e publica", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.status.set("reel-1", ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"]);
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "publicada");
  assert.equal(ig.vezes("statusContainer"), 3);
  assert.equal(ig.vezes("publicar"), 1);
  assert.match(ig.urls[0]!, /\.mp4$/);
});

test("reel que não termina de processar em 10 min falha com motivo e não publica", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.status.set("reel-1", ["IN_PROGRESS"]);
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("publicar"), 0);
  const p = await peca(id);
  assert.equal(p.estado, "falhou");
  assert.match(p.erro!, /não terminou de processar em 10 min/);
  assert.equal(p.conferir_a_mao, false);
});

test("contêiner com ERROR falha com o motivo da Meta e evento de erro", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.status.set("reel-1", ["ERROR"]);
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "falhou");
  assert.match((await peca(id)).erro!, /recusou a mídia \(ERROR: formato de vídeo não suportado\)/);
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'publicacao_falhou' AND peca_id = $1", [id]);
  assert.equal(ev.rows[0]!.nivel, "erro");
  assert.equal(await links(id), 0);
});

test("token recusado (190) falha a peça e marca a conta inválida", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  ig.falhar("criarImagemCarrossel", new ErroIg("Instagram API [media]: token expirou (código 190)", 190, 400));
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "falhou");
  const c = await pool.query<{ token_estado: string }>("SELECT token_estado FROM conta WHERE id = 'outraconta'");
  assert.equal(c.rows[0]!.token_estado, "invalido");
});

test("sem token no servidor falha sem chamar a Meta", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  const d = { ...depsTeste(ig), lerToken: async () => null };
  assert.equal(await executarPublicacao(id, d), "falhou");
  assert.equal(ig.chamadas.length, 0);
  assert.match((await peca(id)).erro!, /token do Instagram não está no servidor/);
});

test("peça que não está publicando é ignorada", async () => {
  const id = await publicando(app, "carrossel");
  await pool.query("UPDATE peca SET estado = 'vetada' WHERE id = $1", [id]);
  const ig = new IgFalso();
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "pendente");
  assert.equal(ig.chamadas.length, 0);
});

// Simula outro tick reivindicando a peça de novo no meio da execução: o carimbo da execução muda.
const reivindicadaDeNovo = (id: string) =>
  pool.query("UPDATE peca SET publicacao_iniciada_em = now() + interval '1 minute' WHERE id = $1", [id]);

test("execução que perdeu a posse antes de gravar o contêiner: não grava, não publica, fica pendente", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  ig.status.set("filho-1", ["IN_PROGRESS", "FINISHED"]);
  const d = { ...depsTeste(ig), esperar: async () => { await reivindicadaDeNovo(id); } };
  assert.equal(await executarPublicacao(id, d), "pendente");
  assert.equal(ig.vezes("publicar"), 0);
  const p = await peca(id);
  assert.equal(p.estado, "publicando");
  assert.equal(p.ig_container_id, null);
});

test("execução que perdeu a posse durante a espera do reel: não publica, fica pendente", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.status.set("reel-1", ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"]);
  let primeira = true;
  const d = { ...depsTeste(ig), esperar: async () => { if (primeira) await reivindicadaDeNovo(id); primeira = false; } };
  assert.equal(await executarPublicacao(id, d), "pendente");
  assert.equal(ig.vezes("publicar"), 0);
  assert.equal((await peca(id)).estado, "publicando");
});

test("execução que perdeu a posse logo antes de publicar: não chama media_publish", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.status.set("reel-1", ["IN_PROGRESS", "FINISHED"]);
  const d = { ...depsTeste(ig), esperar: async () => { await reivindicadaDeNovo(id); } };
  assert.equal(await executarPublicacao(id, d), "pendente");
  assert.equal(ig.vezes("publicar"), 0);
  const t = await pool.query<{ publicar_tentativas: number }>("SELECT publicar_tentativas FROM peca WHERE id = $1", [id]);
  assert.equal(t.rows[0]!.publicar_tentativas, 0);
});

test("token ilegível no servidor falha sem chamar a Meta", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  const d = { ...depsTeste(ig), lerToken: async () => { throw new Error("EACCES: permission denied"); } };
  assert.equal(await executarPublicacao(id, d), "falhou");
  assert.equal(ig.chamadas.length, 0);
  const p = await peca(id);
  assert.match(p.erro!, /erro ao ler o token: EACCES/);
  assert.equal(p.conferir_a_mao, false);
});

test("espera do reel para pelo relógio, não só pelas voltas", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.status.set("reel-1", ["IN_PROGRESS"]);
  let desvio = 0;
  const d = { ...depsTeste(ig), agora: () => new Date(Date.now() + desvio), esperar: async () => { desvio += 11 * 60_000; } };
  assert.equal(await executarPublicacao(id, d), "falhou");
  assert.equal(ig.vezes("statusContainer"), 2);
  assert.equal(ig.vezes("publicar"), 0);
});

test("filhos do carrossel dividem um prazo só", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  ig.status.set("filho-1", ["IN_PROGRESS", "FINISHED"]);
  ig.status.set("filho-2", ["IN_PROGRESS"]);
  let desvio = 0;
  const d = { ...depsTeste(ig), agora: () => new Date(Date.now() + desvio), esperar: async () => { desvio += 70_000; } };
  assert.equal(await executarPublicacao(id, d), "falhou");
  // filho-1: IN_PROGRESS, espera (+70 s), FINISHED. filho-2: IN_PROGRESS, espera (+140 s, passou dos 120 s), IN_PROGRESS, para.
  assert.equal(ig.vezes("statusContainer"), 4);
  assert.match((await peca(id)).erro!, /não terminou de processar/);
});

test("reel: queda de rede passageira na consulta de status não derruba a publicação", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.falhar("statusContainer", new ErroIg("Instagram API [status]: sem resposta (fetch failed)", null, null), 2);
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "publicada");
  assert.equal(ig.vezes("criarReel"), 1);
  assert.equal(ig.vezes("statusContainer"), 3);
  assert.equal(ig.vezes("publicar"), 1);
});

test("reel: 5xx e 429 na consulta de status também passam", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.falhar("statusContainer", new ErroIg("Instagram API [status]: HTTP 503", null, 503));
  ig.falhar("statusContainer", new ErroIg("Instagram API [status]: limite", 4, 429));
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "publicada");
});

test("reel: falha de rede que não passa falha a peça sem publicar, depois de 5 tentativas toleradas", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.falhar("statusContainer", new ErroIg("Instagram API [status]: sem resposta (fetch failed)", null, null), 20);
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("statusContainer"), 6);
  assert.equal(ig.vezes("publicar"), 0);
  assert.match((await peca(id)).erro!, /sem resposta/);
});

test("reel: erro definitivo (4xx) na consulta de status falha na hora", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.falhar("statusContainer", new ErroIg("Instagram API [status]: Invalid parameter (código 100)", 100, 400));
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("statusContainer"), 1);
  assert.equal(ig.vezes("publicar"), 0);
});
