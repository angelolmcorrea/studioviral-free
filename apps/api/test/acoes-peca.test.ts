import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { encerrar, entrar, novoApp, pecaPronta, pedidoPronto, resetar, semear, vencer } from "./helpers.js";
import { prepararToken } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { dirPeca } from "../src/fila/deposito.js";
import { publicarAgora } from "../src/db/acoes-peca.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";

const app = await novoApp();
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => {
  await resetar();
  await semear();
  await prepararToken("outraconta");
  cookie = await entrar(app);
});

const post = (url: string, payload: unknown = {}) => app.inject({ method: "POST", url, headers: { cookie }, payload: payload as object });
const peca = async (id: string) =>
  (await pool.query<{ estado: string; publicar_em: Date | null; erro: string | null }>("SELECT estado, publicar_em, erro FROM peca WHERE id = $1", [id])).rows[0];

test("publicar agora: programada ganha publicar_em agora e o relógio reivindica", async () => {
  const { pecaId } = await pecaPronta(app);
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 200);
  const p = await peca(pecaId);
  assert.equal(p!.estado, "programada");
  assert.ok(Math.abs(p!.publicar_em!.getTime() - Date.now()) < 5_000);
  assert.deepEqual(await reivindicarPublicacoes(new Date()), [pecaId]);
});

test("publicar agora a partir de falhou (atraso) e de vetada", async () => {
  const a = await pecaPronta(app, "Ter-1900");
  await vencer(a.pecaId, 90);
  await reivindicarPublicacoes(new Date()); // falha por atraso
  assert.equal((await peca(a.pecaId))!.estado, "falhou");
  assert.equal((await post(`/api/pecas/${a.pecaId}/publicar-agora`)).statusCode, 200);
  assert.equal((await peca(a.pecaId))!.erro, null);

  const b = await pecaPronta(app, "Qua-1900");
  await post(`/api/pecas/${b.pecaId}/vetar`);
  assert.equal((await post(`/api/pecas/${b.pecaId}/publicar-agora`)).statusCode, 200);
});

test("publicar agora recusa: conferir à mão, publicada, conta em ensaio, token inválido, inexistente", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET estado = 'falhou', conferir_a_mao = true WHERE id = $1", [pecaId]);
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 409);
  await pool.query("UPDATE peca SET estado = 'publicada', conferir_a_mao = false, ig_media_id = 'm1' WHERE id = $1", [pecaId]);
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 409);
  await pool.query("UPDATE peca SET estado = 'programada', ig_media_id = NULL WHERE id = $1", [pecaId]);
  await pool.query("UPDATE conta SET modo = 'ensaio' WHERE id = 'outraconta'");
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 409);
  await pool.query("UPDATE conta SET modo = 'direto', token_estado = 'invalido' WHERE id = 'outraconta'");
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 409);
  assert.equal((await post("/api/pecas/00000000-0000-0000-0000-000000000000/publicar-agora")).statusCode, 404);
});

test("reprogramar peça: grava publicar_em; horário no passado ou inválido responde 422", async () => {
  const { pecaId } = await pecaPronta(app);
  const quando = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
  assert.equal((await post(`/api/pecas/${pecaId}/reprogramar`, { horario: quando })).statusCode, 200);
  assert.equal((await peca(pecaId))!.publicar_em!.toISOString(), quando);
  assert.equal((await post(`/api/pecas/${pecaId}/reprogramar`, { horario: new Date(Date.now() - 60_000).toISOString() })).statusCode, 422);
  assert.equal((await post(`/api/pecas/${pecaId}/reprogramar`, { horario: "ontem" })).statusCode, 422);
});

test("gerar de novo depois de pedido que falhou: cancela o antigo e cria pedido disponível já", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 120 });
  await pool.query("UPDATE pedido SET estado = 'falhou', erro = 'render travou' WHERE id = $1", [pedidoId]);
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/gerar-de-novo`)).statusCode, 200);
  const r = await pool.query<{ estado: string; prazo_limite: Date; horario: Date }>(
    `SELECT p.estado, p.prazo_limite, o.horario FROM pedido p JOIN ocorrencia o ON o.id = p.ocorrencia_id
      WHERE p.ocorrencia_id = $1 ORDER BY p.criado_em`, [ocorrenciaId],
  );
  assert.deepEqual(r.rows.map((x) => x.estado), ["cancelado", "pendente"]);
  assert.equal(r.rows[1]!.horario.getTime() - r.rows[1]!.prazo_limite.getTime(), 15 * 60_000);
});

test("gerar de novo com peça falhou descarta a peça e a mídia", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET estado = 'falhou' WHERE id = $1", [pecaId]);
  assert.ok(existsSync(dirPeca(pecaId)));
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/gerar-de-novo`)).statusCode, 200);
  assert.equal(await peca(pecaId), undefined);
  assert.ok(!existsSync(dirPeca(pecaId)));
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'gerar_de_novo'");
  assert.equal(ev.rowCount, 1);
});

test("gerar de novo recusa peça importada: apagaria o vídeo que a pessoa enviou", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app);
  await pool.query(`UPDATE peca SET estado = 'falhou', post = '{"importado":true}' WHERE id = $1`, [pecaId]);
  const r = await post(`/api/ocorrencias/${ocorrenciaId}/gerar-de-novo`);
  assert.equal(r.statusCode, 409);
  assert.ok((await peca(pecaId)) !== undefined);
  assert.ok(existsSync(dirPeca(pecaId)));
});

test("gerar de novo com horário novo move a ocorrência; perto demais 422; publicada e na fila 409", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app);
  const novo = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/gerar-de-novo`, { horario: novo })).statusCode, 200);
  const o = await pool.query<{ horario: Date }>("SELECT horario FROM ocorrencia WHERE id = $1", [ocorrenciaId]);
  assert.equal(o.rows[0]!.horario.toISOString(), novo);
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/gerar-de-novo`)).statusCode, 409, "já há pedido na fila");

  const perto = await pecaPronta(app, "Qua-1900");
  await pool.query("UPDATE ocorrencia SET horario = now() + interval '30 minutes' WHERE id = $1", [perto.ocorrenciaId]);
  assert.equal((await post(`/api/ocorrencias/${perto.ocorrenciaId}/gerar-de-novo`)).statusCode, 422);

  await pool.query("UPDATE peca SET estado = 'publicada', ig_media_id = 'm1' WHERE id = $1", [perto.pecaId]);
  await pool.query("UPDATE ocorrencia SET horario = now() + interval '3 hours' WHERE id = $1", [perto.ocorrenciaId]);
  assert.equal((await post(`/api/ocorrencias/${perto.ocorrenciaId}/gerar-de-novo`)).statusCode, 409);
  assert.ok(pecaId);
});

test("conferido: saiu=false libera publicar agora e gerar de novo; zera tentativas e contêiner", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app);
  await pool.query(
    "UPDATE peca SET estado = 'falhou', conferir_a_mao = true, publicar_tentativas = 2, ig_container_id = 'c1', erro = 'conferir' WHERE id = $1", [pecaId],
  );
  const r = await post(`/api/pecas/${pecaId}/conferido`, { saiu: false });
  assert.equal(r.statusCode, 200);
  const p = (await pool.query("SELECT estado, conferir_a_mao, publicar_tentativas, ig_container_id FROM peca WHERE id = $1", [pecaId])).rows[0];
  assert.deepEqual(p, { estado: "falhou", conferir_a_mao: false, publicar_tentativas: 0, ig_container_id: null });
  const ev = await pool.query<{ nivel: string; mensagem: string }>("SELECT nivel, mensagem FROM evento WHERE tipo = 'peca_conferida'");
  assert.equal(ev.rowCount, 1);
  assert.equal(ev.rows[0]!.nivel, "info");
  assert.match(ev.rows[0]!.mensagem, /conferido no Instagram \(não saiu\)/);
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 200);
  assert.equal((await peca(pecaId))!.estado, "programada");
  // e o gerar de novo também deixa de ser barrado
  await pool.query("UPDATE peca SET estado = 'falhou' WHERE id = $1", [pecaId]);
  await pool.query("UPDATE ocorrencia SET horario = now() + interval '5 hours' WHERE id = $1", [ocorrenciaId]);
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/gerar-de-novo`)).statusCode, 200);
});

test("conferido: saiu=true marca publicada, guarda o link e mantém publicada_em", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET estado = 'falhou', conferir_a_mao = true, erro = 'conferir', publicada_em = NULL WHERE id = $1", [pecaId]);
  const link = "https://www.instagram.com/p/ABC123/";
  assert.equal((await post(`/api/pecas/${pecaId}/conferido`, { saiu: true, permalink: link })).statusCode, 200);
  const p = (await pool.query<{ estado: string; conferir_a_mao: boolean; permalink: string; publicada_em: Date | null; erro: string | null }>(
    "SELECT estado, conferir_a_mao, permalink, publicada_em, erro FROM peca WHERE id = $1", [pecaId],
  )).rows[0]!;
  assert.equal(p.estado, "publicada");
  assert.equal(p.conferir_a_mao, false);
  assert.equal(p.permalink, link);
  assert.ok(p.publicada_em);
  assert.equal(p.erro, null);
  const ev = await pool.query<{ mensagem: string }>("SELECT mensagem FROM evento WHERE tipo = 'peca_conferida'");
  assert.match(ev.rows[0]!.mensagem, /conferido no Instagram \(saiu\)/);
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 409, "publicada não republica");
});

test("conferido recusa: peça sem conferir (409), publicando (409), corpo ou link inválido (422), id ruim ou inexistente (404)", async () => {
  const { pecaId } = await pecaPronta(app);
  assert.equal((await post(`/api/pecas/${pecaId}/conferido`, { saiu: false })).statusCode, 409);
  await pool.query("UPDATE peca SET estado = 'publicando', conferir_a_mao = true WHERE id = $1", [pecaId]);
  assert.equal((await post(`/api/pecas/${pecaId}/conferido`, { saiu: true })).statusCode, 409);
  await pool.query("UPDATE peca SET estado = 'falhou' WHERE id = $1", [pecaId]);
  for (const corpo of [{}, { saiu: "sim" }, { saiu: true, permalink: "http://x.com/p/1" }, { saiu: true, permalink: 5 },
    { saiu: true, permalink: `https://www.instagram.com/p/${"a".repeat(300)}` }]) {
    assert.equal((await post(`/api/pecas/${pecaId}/conferido`, corpo)).statusCode, 422, JSON.stringify(corpo).slice(0, 60));
  }
  assert.equal((await post("/api/pecas/xyz/conferido", { saiu: false })).statusCode, 404);
  assert.equal((await post("/api/pecas/00000000-0000-0000-0000-000000000000/conferido", { saiu: false })).statusCode, 404);
});

// ---- descartar
const ocorr = async (id: string) =>
  (await pool.query<{ pulada: boolean }>("SELECT pulada FROM ocorrencia WHERE id = $1", [id])).rows[0];

test("descartar peça programada: apaga a peça e a mídia, tira do cronograma e registra o evento", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app);
  assert.ok(existsSync(dirPeca(pecaId)));
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/descartar`)).statusCode, 200);
  assert.equal(await peca(pecaId), undefined);
  assert.ok(!existsSync(dirPeca(pecaId)));
  assert.equal((await ocorr(ocorrenciaId))!.pulada, true);
  const marca = await pool.query("SELECT 1 FROM ocorrencia WHERE id = $1 AND descartada_em IS NOT NULL", [ocorrenciaId]);
  assert.equal(marca.rowCount, 1);
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const ate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const crono = await app.inject({ method: "GET", url: `/api/cronograma?de=${hoje}&ate=${ate}`, headers: { cookie } });
  assert.ok(!(crono.json().itens as { id: string }[]).some((i) => i.id === ocorrenciaId), "descartada não pode aparecer no cronograma");
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE ocorrencia_id = $1", [ocorrenciaId]);
  assert.ok(p.rows.every((x) => x.estado === "cancelado"), "pedido concluído não pode ficar vivo");
  assert.equal((await pool.query("SELECT 1 FROM evento WHERE tipo = 'ocorrencia_descartada'")).rowCount, 1);
  // de novo: já está descartada
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/descartar`)).statusCode, 409);
});

test("descartar vaga com pedido pendente: cancela o pedido e pula; o worker não a pega mais", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 120 });
  assert.equal((await post(`/api/ocorrencias/${ocorrenciaId}/descartar`)).statusCode, 200);
  assert.equal((await ocorr(ocorrenciaId))!.pulada, true);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [pedidoId]);
  assert.equal(p.rows[0]!.estado, "cancelado");
});

test("descartar recusa: publicada, publicando, conferir à mão, em geração, inexistente", async () => {
  const a = await pecaPronta(app, "Ter-1900");
  await pool.query("UPDATE peca SET estado = 'publicada', ig_media_id = 'm1' WHERE id = $1", [a.pecaId]);
  assert.equal((await post(`/api/ocorrencias/${a.ocorrenciaId}/descartar`)).statusCode, 409);
  await pool.query("UPDATE peca SET estado = 'publicando', ig_media_id = NULL WHERE id = $1", [a.pecaId]);
  assert.equal((await post(`/api/ocorrencias/${a.ocorrenciaId}/descartar`)).statusCode, 409);
  await pool.query("UPDATE peca SET estado = 'falhou', conferir_a_mao = true WHERE id = $1", [a.pecaId]);
  assert.equal((await post(`/api/ocorrencias/${a.ocorrenciaId}/descartar`)).statusCode, 409);
  assert.ok(await peca(a.pecaId), "a peça não pode ter sido apagada");
  assert.equal((await ocorr(a.ocorrenciaId))!.pulada, false);

  const b = await pedidoPronto({ chave: "Qua-1900", minutosAteT: 120 });
  await pool.query("UPDATE pedido SET estado = 'em_execucao' WHERE id = $1", [b.pedidoId]);
  assert.equal((await post(`/api/ocorrencias/${b.ocorrenciaId}/descartar`)).statusCode, 409);
  assert.equal((await post("/api/ocorrencias/00000000-0000-0000-0000-000000000000/descartar")).statusCode, 404);
});

test("publicarAgora em conta TikTok não exige o token da Meta", async () => {
  await pool.query("UPDATE conta SET plataforma = 'tiktok', ig_user_id = NULL, modo = 'direto', token_estado = 'ausente' WHERE id = 'outraconta'");
  const { pecaId } = await pecaPronta(app);
  await publicarAgora(pecaId, new Date());
  const r = await peca(pecaId);
  assert.equal(r!.estado, "programada");
  assert.ok(r!.publicar_em);
});

test("publicarAgora em conta Instagram com token ausente continua recusando", async () => {
  await pool.query("UPDATE conta SET modo = 'direto', token_estado = 'ausente' WHERE id = 'outraconta'");
  const { pecaId } = await pecaPronta(app);
  await assert.rejects(() => publicarAgora(pecaId, new Date()), /token do Instagram/);
});

test("publicar agora: peça gerada em ensaio publica depois que a conta sai do ensaio", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE peca SET estado = 'ensaio' WHERE id = $1", [pecaId]);
  await pool.query("UPDATE conta SET modo = 'ensaio' WHERE id = 'outraconta'");
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 409); // ainda em ensaio
  await pool.query("UPDATE conta SET modo = 'direto' WHERE id = 'outraconta'");
  assert.equal((await post(`/api/pecas/${pecaId}/publicar-agora`)).statusCode, 200);
  assert.equal((await peca(pecaId))!.estado, "programada");
  assert.deepEqual(await reivindicarPublicacoes(new Date()), [pecaId]);
});
