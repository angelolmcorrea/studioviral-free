import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Readable } from "node:stream";
import { encerrar, entrar, novoApp, resetar, semear, vencer, MP4 } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { dirPeca, salvarVideoImportado } from "../src/fila/deposito.js";
import { importarVideo } from "../src/db/importar-video.js";
import { AVULSO_MAX_DIAS, AVULSO_MAX_POR_DIA } from "../src/db/avulsos.js";
import { criarPedidosDeGeracao } from "../src/relogio/pedidos.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";
import { executarTiktok, reivindicarTiktok } from "../src/tiktok/publicar.js";
import { prepararTikTok, TikTokFalso, depsTikTokTeste } from "./tiktok-falso.js";
import { publicarAgora } from "../src/db/acoes-peca.js";
import { executarPublicacao } from "../src/publicacao/publicar.js";
import { IgFalso, depsTeste, prepararToken } from "./ig-falso.js";

const app = await novoApp();
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => {
  await resetar();
  await semear();
  cookie = await entrar(app);
  // Conta TikTok de teste: o seed tem `outraconta` desligada.
  await pool.query("UPDATE conta SET plataforma = 'tiktok', ig_user_id = NULL, modo = 'direto' WHERE id = 'outraconta'");
});

const AGORA = new Date();
let n = 0;
async function importar(o: { conta?: string; chave?: string; horario?: Date | null; titulo?: string } = {}) {
  const arquivo = await salvarVideoImportado(Readable.from([MP4]));
  return importarVideo(
    { contaId: o.conta ?? "outraconta", titulo: o.titulo ?? "Episódio 1", legenda: "Legenda do episódio", horario: o.horario ?? null, chave: o.chave ?? `chave-teste-${++n}`, arquivo },
    AGORA,
  );
}

test("cria slot avulso, ocorrência e peça programada com a mídia no lugar", async () => {
  const r = await importar();
  assert.equal(r.repetido, false);
  const p = await pool.query<{ estado: string; formato: string; titulo: string; post: unknown; publicar_em: Date | null }>(
    "SELECT estado, formato, titulo, post, publicar_em FROM peca WHERE id = $1", [r.pecaId],
  );
  assert.equal(p.rows[0]!.estado, "programada");
  assert.equal(p.rows[0]!.formato, "reel");
  assert.equal(p.rows[0]!.titulo, "Episódio 1");
  assert.deepEqual(p.rows[0]!.post, { importado: true });
  assert.equal(p.rows[0]!.publicar_em, null);
  const m = await pool.query<{ ordem: number; tipo: string; bytes: number }>("SELECT ordem, tipo, bytes FROM midia WHERE peca_id = $1", [r.pecaId]);
  assert.deepEqual(m.rows.map((x) => [x.ordem, x.tipo, Number(x.bytes)]), [[1, "mp4", MP4.length]]);
  assert.ok(existsSync(`${dirPeca(r.pecaId)}/1.mp4`));
  const s = await pool.query<{ avulso: boolean }>("SELECT s.avulso FROM slot s JOIN ocorrencia o ON o.slot_id = s.id WHERE o.id = $1", [r.ocorrenciaId]);
  assert.equal(s.rows[0]!.avulso, true);
});

test("sem horário, a ocorrência fica a AVULSO_MAX_DIAS no futuro; com horário, vale o horário", async () => {
  const sem = await importar();
  const h1 = (await pool.query<{ horario: Date }>("SELECT horario FROM ocorrencia WHERE id = $1", [sem.ocorrenciaId])).rows[0]!.horario;
  assert.ok(Math.abs(h1.getTime() - (AGORA.getTime() + AVULSO_MAX_DIAS * 86_400_000)) < 5_000);
  const quando = new Date(AGORA.getTime() + 3 * 3_600_000);
  const com = await importar({ horario: quando });
  const h2 = (await pool.query<{ horario: Date }>("SELECT horario FROM ocorrencia WHERE id = $1", [com.ocorrenciaId])).rows[0]!.horario;
  assert.equal(h2.getTime(), quando.getTime());
});

test("a mesma chave devolve a peça já criada, sem segunda peça", async () => {
  const a = await importar({ chave: "chave-fixa-01" });
  const b = await importar({ chave: "chave-fixa-01" });
  assert.equal(b.repetido, true);
  assert.equal(b.pecaId, a.pecaId);
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 1);
});

test("horário a menos de 1 min ou além de AVULSO_MAX_DIAS é recusado (422) e não deixa peça", async () => {
  await assert.rejects(() => importar({ horario: new Date(AGORA.getTime() + 20_000) }), (e: { statusCode?: number }) => e.statusCode === 422);
  await assert.rejects(() => importar({ horario: new Date(AGORA.getTime() + (AVULSO_MAX_DIAS + 1) * 86_400_000) }), (e: { statusCode?: number }) => e.statusCode === 422);
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 0);
});

test("conta do Instagram sem o ID do Instagram é recusada (422) e não deixa peça", async () => {
  await pool.query("UPDATE conta SET modo = 'direto', ig_user_id = NULL WHERE id = 'lojaexemplo'");
  await assert.rejects(() => importar({ conta: "lojaexemplo" }), (e: { statusCode?: number }) => e.statusCode === 422);
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 0);
});

test("conta desligada é recusada (409)", async () => {
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  await assert.rejects(() => importar(), (e: { statusCode?: number }) => e.statusCode === 409);
});

test("conta inexistente é 404", async () => {
  await assert.rejects(() => importar({ conta: "nao-existe" }), (e: { statusCode?: number }) => e.statusCode === 404);
});

test("passou de AVULSO_MAX_POR_DIA em 24 h: 429", async () => {
  for (let i = 0; i < AVULSO_MAX_POR_DIA; i++) await importar();
  await assert.rejects(() => importar(), (e: { statusCode?: number }) => e.statusCode === 429);
});

test("falha na transação não move a mídia para pecas/", async () => {
  const antes = await importar();
  const arquivo = await salvarVideoImportado(Readable.from([MP4]));
  await assert.rejects(
    () => importarVideo({ contaId: "nao-existe", titulo: "x", legenda: "y", horario: null, chave: "chave-falha-01", arquivo }, AGORA),
    (e: { statusCode?: number }) => e.statusCode === 404,
  );
  // (a) a peça anterior continua
  assert.ok(existsSync(dirPeca(antes.pecaId)));
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 1);
  // (b) o staging da 2ª importação segue lá: a mídia não foi movida
  assert.ok(existsSync(arquivo.dir));
});

const post = (conta: string, corpo: Buffer, h: Record<string, string> = {}, ct = "video/mp4") =>
  app.inject({
    method: "POST", url: `/api/contas/${conta}/importar-video`,
    headers: { cookie, "content-type": ct, "x-titulo": encodeURIComponent("Episódio 1"), "x-legenda": encodeURIComponent("Legenda é assim"), "x-chave": "chave-rota-0001", ...h },
    payload: corpo,
  });

test("rota: cria a peça (201) e repete a mesma chave com 200 e repetido", async () => {
  const a = await post("outraconta", MP4);
  assert.equal(a.statusCode, 201, a.body);
  assert.equal(a.json().repetido, false);
  const b = await post("outraconta", MP4);
  assert.equal(b.statusCode, 200);
  assert.equal(b.json().repetido, true);
  assert.equal(b.json().pecaId, a.json().pecaId);
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 1);
});

test("rota: decodifica título e legenda com acento", async () => {
  const r = await post("outraconta", MP4);
  const p = await pool.query<{ titulo: string; legenda: string }>("SELECT titulo, legenda FROM peca WHERE id = $1", [r.json().pecaId]);
  assert.equal(p.rows[0]!.titulo, "Episódio 1");
  assert.equal(p.rows[0]!.legenda, "Legenda é assim");
});

test("rota: não-MP4 é 415 e nada é criado", async () => {
  const r = await post("outraconta", Buffer.from("isto e texto comum e nao um video mp4"));
  assert.equal(r.statusCode, 415);
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 0);
});

test("rota: corpo vazio com video/mp4 é 415 (não 500)", async () => {
  const r = await post("outraconta", Buffer.alloc(0));
  assert.equal(r.statusCode, 415);
});

test("rota: content-type diferente de video/mp4 é 415", async () => {
  const r = await post("outraconta", MP4, {}, "application/octet-stream");
  assert.equal(r.statusCode, 415);
});

test("rota: content-length acima do limite é 413 sem ler o corpo", async () => {
  const r = await post("outraconta", MP4, { "content-length": String(301 * 1024 * 1024) });
  assert.equal(r.statusCode, 413);
});

test("rota: conta do Instagram aceita (201) e conta desligada é 409", async () => {
  await pool.query("UPDATE conta SET modo = 'direto' WHERE id = 'lojaexemplo'");
  assert.equal((await post("lojaexemplo", MP4)).statusCode, 201);
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  assert.equal((await post("outraconta", MP4, { "x-chave": "chave-rota-0002" })).statusCode, 409);
});

test("rota: cabeçalhos inválidos são 422", async () => {
  assert.equal((await post("outraconta", MP4, { "x-titulo": "" })).statusCode, 422);
  assert.equal((await post("outraconta", MP4, { "x-legenda": "" })).statusCode, 422);
  assert.equal((await post("outraconta", MP4, { "x-chave": "curta" })).statusCode, 422);
  assert.equal((await post("outraconta", MP4, { "x-horario": "2030-01-01T10:00:00" })).statusCode, 422);
  assert.equal((await post("outraconta", MP4, { "x-titulo": "%E0%A4%A" })).statusCode, 422);
  assert.equal((await post("outraconta", MP4, { "x-legenda": encodeURIComponent("a".repeat(2201)) })).statusCode, 422);
});

test("rota: exige sessão do painel (401 sem cookie)", async () => {
  const r = await app.inject({
    method: "POST", url: "/api/contas/outraconta/importar-video",
    headers: { "content-type": "video/mp4", "x-titulo": "a", "x-legenda": "b", "x-chave": "chave-rota-0003" }, payload: MP4,
  });
  assert.equal(r.statusCode, 401);
});

test("caminho completo com horário: o relógio não cria pedido de geração e o TikTok fecha a peça", async () => {
  const r = await importar({ horario: new Date(Date.now() + 3 * 3_600_000) });
  await criarPedidosDeGeracao(new Date());
  assert.equal((await pool.query("SELECT 1 FROM pedido WHERE ocorrencia_id = $1", [r.ocorrenciaId])).rowCount, 0);
  await vencer(r.pecaId);
  await prepararTikTok("outraconta");
  await reivindicarPublicacoes(new Date());
  assert.deepEqual(await reivindicarTiktok(new Date()), [r.pecaId]);
  assert.equal(await executarTiktok(r.pecaId, depsTikTokTeste(new TikTokFalso())), "publicada");
  const p = await pool.query<{ estado: string; publicada_em: Date | null }>("SELECT estado, publicada_em FROM peca WHERE id = $1", [r.pecaId]);
  assert.equal(p.rows[0]!.estado, "publicada");
  assert.ok(p.rows[0]!.publicada_em);
});

test("sem horário: a peça espera (+90 d), não publica sozinha e o 'publicar agora' a libera", async () => {
  const r = await importar();
  await prepararTikTok("outraconta");
  await reivindicarPublicacoes(new Date());
  assert.equal((await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [r.pecaId])).rows[0]!.estado, "programada");
  await publicarAgora(r.pecaId, new Date());
  await reivindicarPublicacoes(new Date(Date.now() + 1000));
  assert.deepEqual(await reivindicarTiktok(new Date(Date.now() + 1000)), [r.pecaId]);
  assert.equal(await executarTiktok(r.pecaId, depsTikTokTeste(new TikTokFalso())), "publicada");
});

test("conta em ensaio: a importação é recusada (409) e não cria peça", async () => {
  await pool.query("UPDATE conta SET modo = 'ensaio' WHERE id = 'outraconta'");
  await assert.rejects(
    () => importar({ horario: new Date(Date.now() + 3 * 3_600_000) }),
    (e: { statusCode?: number; message?: string }) => e.statusCode === 409 && /ensaio/.test(e.message ?? ""),
  );
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 0);
});

test("conta do Instagram: a peça importada sai como reel pelo caminho da Meta", async () => {
  await pool.query("UPDATE conta SET modo = 'direto' WHERE id = 'lojaexemplo'");
  const r = await importar({ conta: "lojaexemplo", horario: new Date(Date.now() + 3 * 3_600_000) });
  await criarPedidosDeGeracao(new Date());
  assert.equal((await pool.query("SELECT 1 FROM pedido WHERE ocorrencia_id = $1", [r.ocorrenciaId])).rowCount, 0);
  await prepararToken("lojaexemplo");
  await vencer(r.pecaId);
  assert.ok((await reivindicarPublicacoes(new Date())).includes(r.pecaId));
  const ig = new IgFalso();
  assert.equal(await executarPublicacao(r.pecaId, depsTeste(ig)), "publicada");
  assert.ok(ig.chamadas.includes("criarReel"));
  assert.match(ig.urls[0]!, /\.mp4$/);
  assert.deepEqual(ig.legendas, ["Legenda do episódio"]);
});
