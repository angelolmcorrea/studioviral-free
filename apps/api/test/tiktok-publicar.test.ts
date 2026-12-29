import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear, novoApp, pecaDeReel, vencer, entrarComo, USUARIO } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { prepararToken } from "./ig-falso.js";
import { prepararTikTok, TikTokFalso, depsTikTokTeste } from "./tiktok-falso.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";
import { executarTiktok, reconciliarTiktok, reivindicarRecuperacoesTiktok, reivindicarTiktok } from "../src/tiktok/publicar.js";
import { ErroTikTok } from "../src/tiktok/cliente.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

// Reel do Outra Conta reivindicado no Instagram e já reivindicado para o TikTok (estado 'enviando').
async function emEnvio(): Promise<{ pecaId: string; fechar: () => Promise<void> }> {
  const app = await novoApp();
  const { pecaId } = await pecaDeReel(app);
  await prepararToken("outraconta");
  await prepararTikTok("outraconta");
  await vencer(pecaId);
  await reivindicarPublicacoes(new Date());
  const ids = await reivindicarTiktok(new Date());
  assert.deepEqual(ids, [pecaId]);
  return { pecaId, fechar: () => app.close() };
}
const linha = async (id: string) =>
  (await pool.query<{ estado: string; publish_id: string | null; privacidade: string | null; erro: string | null }>(
    "SELECT estado, publish_id, privacidade, erro FROM publicacao_tiktok WHERE peca_id = $1", [id],
  )).rows[0]!;

test("reivindicarTiktok pega a linha pendente uma vez só", async () => {
  const { pecaId, fechar } = await emEnvio();
  assert.deepEqual(await reivindicarTiktok(new Date()), []);
  assert.equal((await linha(pecaId)).estado, "enviando");
  await fechar();
});

test("caminho feliz: init, partes, status completo -> publicada, privada, evento de aviso", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "publicada");
  const l = await linha(pecaId);
  assert.equal(l.estado, "publicada");
  assert.equal(l.publish_id, "pub-1");
  assert.equal(l.privacidade, "SELF_ONLY");
  assert.equal(tt.vezes("iniciarVideo"), 1);
  assert.equal(tt.partes.length, 1);
  const ev = await pool.query("SELECT nivel FROM evento WHERE tipo = 'tiktok_publicada' AND peca_id = $1", [pecaId]);
  assert.equal(ev.rows[0]!.nivel, "aviso"); // privado: o usuário precisa publicar à mão
  await fechar();
});

test("espera o processamento: PROCESSING_UPLOAD antes de PUBLISH_COMPLETE", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.filaStatus = [{ status: "PROCESSING_UPLOAD" }, { status: "PROCESSING_DOWNLOAD" }, { status: "PUBLISH_COMPLETE" }];
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "publicada");
  assert.equal(tt.vezes("status"), 3);
  await fechar();
});

test("privacidade pública não permitida: falha simples, sem init", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.privacidadesPermitidas = ["MUTUAL_FOLLOW_FRIENDS"]; // SELF_ONLY (config padrão) não está na lista
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "falhou");
  assert.equal(tt.vezes("iniciarVideo"), 0);
  assert.equal((await linha(pecaId)).estado, "falhou");
  await fechar();
});

test("app sem auditoria recusa o init: falha simples (nenhum post existe)", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.falhar("iniciarVideo", new ErroTikTok("não auditado", "unaudited_client_can_only_post_to_private_accounts", 403));
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "falhou");
  const l = await linha(pecaId);
  assert.equal(l.estado, "falhou");
  assert.equal(l.publish_id, null);
  await fechar();
});

test("falha de rede no init (sem publish_id) é falha simples e pode reabrir", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.falhar("iniciarVideo", new ErroTikTok("sem resposta", null, null));
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "falhou");
  assert.equal((await linha(pecaId)).estado, "falhou");
  await fechar();
});

test("token inválido (access_token_invalid) marca a conta e falha simples", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.falhar("creatorInfo", new ErroTikTok("token ruim", "access_token_invalid", 401));
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "falhou");
  const c = await pool.query<{ tiktok_estado: string }>("SELECT tiktok_estado FROM conta WHERE id = 'outraconta'");
  assert.equal(c.rows[0]!.tiktok_estado, "invalido");
  await fechar();
});

test("falha no upload depois do init: consulta o status uma vez; incerto vira conferir_a_mao e NÃO refaz o init", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.falhar("enviarParte", new ErroTikTok("sem resposta", null, null));
  tt.filaStatus = [{ status: "PROCESSING_UPLOAD" }];
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "conferir");
  const l = await linha(pecaId);
  assert.equal(l.estado, "conferir_a_mao");
  assert.equal(l.publish_id, "pub-1");
  assert.equal(tt.vezes("iniciarVideo"), 1);
  await fechar();
});

test("falha no upload mas o status já diz PUBLISH_COMPLETE: publicada", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.falhar("enviarParte", new ErroTikTok("resposta cortada", null, null));
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "publicada");
  await fechar();
});

test("status FAILED depois do init: falha simples com o motivo", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.filaStatus = [{ status: "FAILED", motivo: "file_format_check_failed" }];
  assert.equal(await executarTiktok(pecaId, depsTikTokTeste(tt)), "falhou");
  const l = await linha(pecaId);
  assert.equal(l.estado, "falhou");
  assert.match(l.erro!, /file_format_check_failed/);
  await fechar();
});

test("status que não termina em 10 min vira conferir_a_mao", async () => {
  const { pecaId, fechar } = await emEnvio();
  const tt = new TikTokFalso();
  tt.filaStatus = [{ status: "PROCESSING_UPLOAD" }];
  let relogio = Date.now();
  const deps = { ...depsTikTokTeste(tt), esperar: async (ms: number) => { relogio += ms; }, agora: () => new Date(relogio) };
  assert.equal(await executarTiktok(pecaId, deps), "conferir");
  assert.equal((await linha(pecaId)).estado, "conferir_a_mao");
  await fechar();
});

test("recuperação: lease vencido sem publish_id volta para pendente", async () => {
  const { pecaId, fechar } = await emEnvio();
  await pool.query("UPDATE publicacao_tiktok SET lease_ate = now() - interval '1 minute' WHERE peca_id = $1", [pecaId]);
  const ids = await reivindicarRecuperacoesTiktok(new Date());
  assert.deepEqual(ids, [pecaId]);
  assert.equal(await reconciliarTiktok(pecaId, depsTikTokTeste(new TikTokFalso())), "pendente");
  assert.equal((await linha(pecaId)).estado, "pendente");
  await fechar();
});

test("recuperação: lease vencido com publish_id decide pelo status", async () => {
  const { pecaId, fechar } = await emEnvio();
  await pool.query("UPDATE publicacao_tiktok SET publish_id = 'pub-x', estado = 'processando', lease_ate = now() - interval '1 minute' WHERE peca_id = $1", [pecaId]);
  await reivindicarRecuperacoesTiktok(new Date());
  const tt = new TikTokFalso(); // status padrão: PUBLISH_COMPLETE
  assert.equal(await reconciliarTiktok(pecaId, depsTikTokTeste(tt)), "publicada");
  assert.equal(tt.vezes("iniciarVideo"), 0);
  await fechar();
});

test("conferido: saiu=true marca publicada, saiu=false marca falhou; só vale em conferir_a_mao", async () => {
  const { pecaId, fechar } = await emEnvio();
  const app = await novoApp();
  const ck = await entrarComo(app, USUARIO.login, USUARIO.senha);
  const antes = await app.inject({ method: "POST", url: `/api/pecas/${pecaId}/tiktok/conferido`, headers: { cookie: ck }, payload: { saiu: true } });
  assert.equal(antes.statusCode, 409); // ainda 'enviando'
  await pool.query("UPDATE publicacao_tiktok SET estado = 'conferir_a_mao' WHERE peca_id = $1", [pecaId]);
  const r = await app.inject({ method: "POST", url: `/api/pecas/${pecaId}/tiktok/conferido`, headers: { cookie: ck }, payload: { saiu: true } });
  assert.equal(r.statusCode, 200);
  assert.equal((await linha(pecaId)).estado, "publicada");
  await app.close();
  await fechar();
});

test("conferido: saiu=false em conferir_a_mao deixa a linha em falhou", async () => {
  const { pecaId, fechar } = await emEnvio();
  const app = await novoApp();
  const ck = await entrarComo(app, USUARIO.login, USUARIO.senha);
  await pool.query("UPDATE publicacao_tiktok SET estado = 'conferir_a_mao' WHERE peca_id = $1", [pecaId]);
  const r = await app.inject({ method: "POST", url: `/api/pecas/${pecaId}/tiktok/conferido`, headers: { cookie: ck }, payload: { saiu: false } });
  assert.equal(r.statusCode, 200);
  assert.equal((await linha(pecaId)).estado, "falhou");
  await app.close();
  await fechar();
});
