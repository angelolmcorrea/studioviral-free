import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel, vencer } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { prepararTikTok, TikTokFalso, depsTikTokTeste } from "./tiktok-falso.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";
import { reivindicarRecuperacoes } from "../src/publicacao/publicar.js";
import { executarTiktok, marcarConferidoTiktok, reivindicarTiktok } from "../src/tiktok/publicar.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
  await pool.query("UPDATE conta SET plataforma = 'tiktok', ig_user_id = NULL WHERE id = 'outraconta'");
});

const peca = async (id: string) =>
  (await pool.query<{ estado: string; erro: string | null; conferir_a_mao: boolean; publicada_em: Date | null }>(
    "SELECT estado, erro, conferir_a_mao, publicada_em FROM peca WHERE id = $1", [id],
  )).rows[0]!;

async function reelVencido() {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await vencer(pecaId);
  return { pecaId, fechar: () => app.close() };
}

test("conta TikTok: reivindicar não exige token da Meta, não despacha o Instagram e cria a linha", async () => {
  const { pecaId, fechar } = await reelVencido();
  await prepararTikTok("outraconta");
  assert.deepEqual(await reivindicarPublicacoes(new Date()), [], "nada vai para o publicador do Instagram");
  assert.equal((await peca(pecaId)).estado, "publicando");
  const l = await pool.query("SELECT estado FROM publicacao_tiktok WHERE peca_id = $1", [pecaId]);
  assert.equal(l.rows[0]?.estado, "pendente");
  await fechar();
});

test("conta TikTok sem TikTok conectado: a peça falha com motivo do TikTok", async () => {
  const { pecaId, fechar } = await reelVencido();
  assert.deepEqual(await reivindicarPublicacoes(new Date()), []);
  const p = await peca(pecaId);
  assert.equal(p.estado, "falhou");
  assert.match(p.erro!, /TikTok/);
  await fechar();
});

test("a recuperação do Instagram não pega peça de conta TikTok com lease vencido", async () => {
  const { pecaId, fechar } = await reelVencido();
  await prepararTikTok("outraconta");
  await reivindicarPublicacoes(new Date());
  await pool.query("UPDATE peca SET publicando_ate = now() - interval '1 minute' WHERE id = $1", [pecaId]);
  assert.deepEqual(await reivindicarRecuperacoes(new Date()), []);
  await fechar();
});

test("TikTok publicado fecha a peça como publicada", async () => {
  const { pecaId, fechar } = await reelVencido();
  await prepararTikTok("outraconta");
  await reivindicarPublicacoes(new Date());
  assert.deepEqual(await reivindicarTiktok(new Date()), [pecaId]);
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(new TikTokFalso())), "publicada");
  const p = await peca(pecaId);
  assert.equal(p.estado, "publicada");
  assert.ok(p.publicada_em);
  await fechar();
});

test("TikTok recusado fecha a peça como falhou", async () => {
  const { pecaId, fechar } = await reelVencido();
  await prepararTikTok("outraconta");
  await reivindicarPublicacoes(new Date());
  await reivindicarTiktok(new Date());
  const tt = new TikTokFalso();
  tt.filaStatus = [{ status: "FAILED", motivo: "video_invalido" }];
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "falhou");
  const p = await peca(pecaId);
  assert.equal(p.estado, "falhou");
  assert.match(p.erro!, /TikTok/);
  await fechar();
});

test("dúvida no TikTok deixa a peça falhou+conferir; 'conferido' (saiu) fecha como publicada", async () => {
  const { pecaId, fechar } = await reelVencido();
  await prepararTikTok("outraconta");
  await reivindicarPublicacoes(new Date());
  await reivindicarTiktok(new Date());
  const tt = new TikTokFalso();
  tt.filaStatus = [{ status: "PROCESSING_UPLOAD" }];
  let relogio = Date.now();
  const deps = { ...depsTikTokTeste(tt), esperar: async (ms: number) => { relogio += ms; }, agora: () => new Date(relogio) };
  assert.equal(await executarTiktok(pecaId, deps), "conferir");
  const p = await peca(pecaId);
  assert.equal(p.estado, "falhou");
  assert.equal(p.conferir_a_mao, true);
  assert.equal(await marcarConferidoTiktok(pecaId, true), true);
  const q = await peca(pecaId);
  assert.equal(q.estado, "publicada");
  assert.equal(q.conferir_a_mao, false);
  await fechar();
});

test("reel de conta do Instagram continua despachado ao Instagram", async () => {
  await pool.query("UPDATE conta SET plataforma = 'instagram' WHERE id = 'outraconta'");
  const { pecaId, fechar } = await reelVencido();
  const { prepararToken } = await import("./ig-falso.js");
  await prepararToken("outraconta");
  assert.deepEqual(await reivindicarPublicacoes(new Date()), [pecaId]);
  await fechar();
});
