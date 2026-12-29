import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CONCLUSAO, encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";
import { IgFalso, depsTeste, publicando, tsIg } from "./ig-falso.js";
import { pool } from "../src/db/pool.js";
import { ErroIg } from "../src/instagram/cliente.js";
import { executarPublicacao, reconciliar, reivindicarRecuperacoes } from "../src/publicacao/publicar.js";
import { falharPublicacao } from "../src/publicacao/estado-peca.js";
import { prepararMidias } from "../src/publicacao/midia-publica.js";
import { copyFile } from "node:fs/promises";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

const peca = async (id: string) =>
  (await pool.query<{ estado: string; erro: string | null; ig_media_id: string | null; conferir_a_mao: boolean; publicar_tentativas: number }>(
    "SELECT estado, erro, ig_media_id, conferir_a_mao, publicar_tentativas FROM peca WHERE id = $1", [id],
  )).rows[0]!;

test("a Meta publicou mas a resposta se perdeu: vira publicada, com um post só", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  ig.perderRespostaDaPublicacao = true;
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "publicada");
  assert.equal(ig.publicados.size, 1);
  assert.equal(ig.vezes("publicar"), 1);
  const p = await peca(id);
  assert.equal(p.estado, "publicada");
  assert.equal(p.ig_media_id, "media-4");
});

test("a Meta recusou o media_publish sem publicar: confere, não há post novo, publica de novo uma vez", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.falhar("publicar", new ErroIg("Instagram API [media_publish]: erro temporário (código 2)", 2, 400));
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "publicada");
  assert.equal(ig.vezes("publicar"), 2);
  assert.equal(ig.publicados.size, 1);
  assert.equal((await peca(id)).publicar_tentativas, 2);
});

test("media_publish falhando sempre: depois de 2 chamadas fica para conferir à mão", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.falhar("publicar", new ErroIg("Instagram API [media_publish]: sem resposta (timeout)", null, null), 5);
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("publicar"), 2);
  const p = await peca(id);
  assert.equal(p.estado, "falhou");
  assert.equal(p.conferir_a_mao, true);
  assert.match(p.erro!, /conferir no Instagram/);
});

test("post novo na conta depois do início e a Meta diz FINISHED: não republica, conferir à mão", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.falhar("publicar", new ErroIg("Instagram API [media_publish]: sem resposta", null, null));
  ig.recentes.unshift({ id: "outro-post", caption: "Outro assunto.", permalink: null, timestamp: tsIg() });
  assert.equal(await executarPublicacao(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("publicar"), 1);
  assert.equal((await peca(id)).conferir_a_mao, true);
});

test("não deu para perguntar o status: conferir à mão, e publicar agora fica bloqueado", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.falhar("statusContainer", new ErroIg("Instagram API [status]: sem resposta", null, null));
  assert.equal(await reconciliar(id, depsTeste(ig)), "falhou");
  assert.equal((await peca(id)).conferir_a_mao, true);
  const cookie = await entrar(app);
  const r = await app.inject({ method: "POST", url: `/api/pecas/${id}/publicar-agora`, headers: { cookie } });
  assert.equal(r.statusCode, 409);
});

test("processo morreu antes de criar o contêiner: o lease vence e a peça volta para programada", async () => {
  const id = await publicando(app, "carrossel");
  await pool.query("UPDATE peca SET publicando_ate = now() - interval '1 minute' WHERE id = $1", [id]);
  const ids = await reivindicarRecuperacoes(new Date());
  assert.deepEqual(ids, [id]);
  assert.deepEqual(await reivindicarRecuperacoes(new Date()), [], "recuperação também é reivindicada uma vez só");
  const ig = new IgFalso();
  assert.equal(await reconciliar(id, depsTeste(ig)), "pendente");
  assert.equal((await peca(id)).estado, "programada");
  assert.equal(ig.chamadas.length, 0);
});

test("processo morreu com o contêiner pronto e sem publicar: a recuperação publica", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-77', publicando_ate = now() - interval '1 minute' WHERE id = $1", [id]);
  const ig = new IgFalso();
  assert.equal(await reconciliar(id, depsTeste(ig)), "publicada");
  assert.equal(ig.vezes("midiasRecentes"), 0, "sem chamada anterior de media_publish não precisa olhar os recentes");
  assert.equal(ig.publicados.get("reel-77"), "media-1");
});

test("processo morreu depois de publicar: a Meta diz PUBLISHED e acha o post entre os recentes", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-5', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.publicados.set("reel-5", "media-real");
  ig.recentes.unshift({ id: "media-real", caption: CONCLUSAO.legenda, permalink: "https://www.instagram.com/p/media-real/", timestamp: tsIg() });
  assert.equal(await reconciliar(id, depsTeste(ig)), "publicada");
  assert.equal(ig.vezes("publicar"), 0);
  assert.equal((await peca(id)).ig_media_id, "media-real");
});

test("PUBLISHED com dois posts novos: identifica o desta peça pela legenda", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-5', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.publicados.set("reel-5", "media-real");
  ig.recentes.unshift({ id: "media-real", caption: CONCLUSAO.legenda, permalink: null, timestamp: tsIg() });
  ig.recentes.unshift({ id: "post-a-mao", caption: "Post feito à mão no celular.", permalink: null, timestamp: tsIg() });
  assert.equal(await reconciliar(id, depsTeste(ig)), "publicada");
  assert.equal((await peca(id)).ig_media_id, "media-real");
});

test("PUBLISHED: legenda devolvida com CRLF e espaços sobrando ainda identifica o post", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-5', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.publicados.set("reel-5", "media-real");
  const sobrando = `  ${CONCLUSAO.legenda.replace(/ /g, "  ")}\r\n`;
  ig.recentes.unshift({ id: "media-real", caption: sobrando, permalink: null, timestamp: tsIg() });
  assert.equal(await reconciliar(id, depsTeste(ig)), "publicada");
  assert.equal((await peca(id)).ig_media_id, "media-real");
});

test("PUBLISHED e o único post novo tem outra legenda: publicada sem link, com aviso", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-5', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.publicados.set("reel-5", "media-real");
  ig.recentes.unshift({ id: "post-a-mao", caption: "Post feito à mão no celular.", permalink: null, timestamp: tsIg() });
  assert.equal(await reconciliar(id, depsTeste(ig)), "publicada");
  assert.equal((await peca(id)).ig_media_id, null);
  const ev = await pool.query("SELECT 1 FROM evento WHERE tipo = 'publicacao_sem_link' AND peca_id = $1", [id]);
  assert.equal(ev.rowCount, 1);
});

test("post novo com data ilegível conta como depois do início: não republica", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.recentes.unshift({ id: "sem-data", caption: null, permalink: null, timestamp: "ontem à noite" });
  assert.equal(await reconciliar(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("publicar"), 0);
  assert.equal((await peca(id)).conferir_a_mao, true);
});

test("media_publish sem resposta e o post saiu, mas a reconciliação não lê o token: conferir à mão", async () => {
  const id = await publicando(app, "carrossel");
  const ig = new IgFalso();
  ig.perderRespostaDaPublicacao = true;
  let leituras = 0;
  const base = depsTeste(ig);
  const d = { ...base, lerToken: async (c: string) => (++leituras === 1 ? base.lerToken(c) : Promise.reject(new Error("EACCES: permission denied"))) };
  assert.equal(await executarPublicacao(id, d), "falhou");
  assert.equal(ig.vezes("publicar"), 1);
  const p = await peca(id);
  assert.equal(p.estado, "falhou");
  assert.equal(p.conferir_a_mao, true);
  assert.match(p.erro!, /conferir no Instagram/);
});

test("erro depois de chamar a publicação (fora da reconciliação) vai para conferir, nunca falha simples", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgFalso();
  ig.perderRespostaDaPublicacao = true;
  const d = { ...depsTeste(ig), esperar: async (ms: number) => { if (ms === 10_000) throw new Error("relógio quebrou"); } };
  assert.equal(await executarPublicacao(id, d), "falhou");
  const p = await peca(id);
  assert.equal(p.conferir_a_mao, true);
  assert.match(p.erro!, /erro depois de chamar a publicação \(relógio quebrou\): conferir no Instagram/);
});

test("reconciliação que não lê o token (arquivo ilegível): conferir à mão", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  const d = { ...depsTeste(ig), lerToken: async () => { throw new Error("Unexpected token in JSON"); } };
  assert.equal(await reconciliar(id, d), "falhou");
  assert.equal(ig.chamadas.length, 0);
  const p = await peca(id);
  assert.equal(p.conferir_a_mao, true);
  assert.match(p.erro!, /não deu para ler o token \(Unexpected token in JSON\): conferir no Instagram/);
});

test("contêiner ERROR depois de uma chamada de media_publish: conferir à mão", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.status.set("reel-9", ["ERROR"]);
  assert.equal(await reconciliar(id, depsTeste(ig)), "falhou");
  assert.equal((await peca(id)).conferir_a_mao, true);
});

test("contêiner ERROR sem chamada de media_publish: falha simples", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9' WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.status.set("reel-9", ["ERROR"]);
  assert.equal(await reconciliar(id, depsTeste(ig)), "falhou");
  assert.equal((await peca(id)).conferir_a_mao, false);
});

test("IN_PROGRESS que não termina depois de uma chamada de media_publish: conferir à mão", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9', publicar_tentativas = 1 WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.status.set("reel-9", ["IN_PROGRESS"]);
  assert.equal(await reconciliar(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("publicar"), 0);
  const p = await peca(id);
  assert.match(p.erro!, /não terminou de processar/);
  assert.equal(p.conferir_a_mao, true);
});

test("atrasou demais depois de uma chamada de media_publish: não publica e vai para conferir", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9', publicar_tentativas = 1, publicar_em = now() - interval '2 hours' WHERE id = $1", [id]);
  const ig = new IgFalso();
  assert.equal(await reconciliar(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("publicar"), 0);
  const p = await peca(id);
  assert.match(p.erro!, /atraso de \d+ min/);
  assert.equal(p.conferir_a_mao, true);
});

test("reconciliação de uma execução que perdeu a posse não mexe na peça", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9' WHERE id = $1", [id]);
  const ig = new IgFalso();
  ig.status.set("reel-9", ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"]);
  const d = {
    ...depsTeste(ig),
    esperar: async () => { await pool.query("UPDATE peca SET publicacao_iniciada_em = now() + interval '1 minute' WHERE id = $1", [id]); },
  };
  assert.equal(await reconciliar(id, d), "pendente");
  assert.equal(ig.vezes("publicar"), 0);
  const p = await peca(id);
  assert.equal(p.estado, "publicando");
  assert.equal(p.publicar_tentativas, 0);
});

// ---- Corridas entre a execução original (R1) e a recuperação (R2), encenadas passo a passo ----

// IgFalso cujo media_publish publica na hora, avisa e só devolve a resposta quando o teste abrir o portão.
class IgComPortao extends IgFalso {
  private abrir!: () => void;
  private avisar!: () => void;
  portao = new Promise<void>((r) => { this.abrir = r; });
  chegou = new Promise<void>((r) => { this.avisar = r; });
  liberar(): void { this.abrir(); }
  override async publicar(t: string, ig: string, containerId: string) {
    const media = await super.publicar(t, ig, containerId);
    this.avisar();
    await this.portao;
    return media;
  }
}

// Espera até alguma conexão estar parada esperando trava num comando que começa com `inicio`.
async function esperarBloqueio(inicio: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE $1", [`${inicio}%`]);
    if (r.rowCount) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error(`ninguém ficou esperando trava em: ${inicio}`);
}

test("falha sem conferir depois de uma tentativa de media_publish vira conferir à mão", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9', publicar_tentativas = 1 WHERE id = $1", [id]);
  assert.equal(await falharPublicacao(id, "erro qualquer de uma execução antiga", { conferir: false }), "falhou");
  const p = await peca(id);
  assert.equal(p.estado, "falhou");
  assert.equal(p.conferir_a_mao, true);
});

test("falha que não muda a peça (já saiu de publicando) não revoga os links de mídia", async () => {
  const id = await publicando(app, "reel");
  await prepararMidias(id, new Date(), (o, d) => copyFile(o, d));
  const antes = (await pool.query("SELECT 1 FROM link_midia WHERE peca_id = $1", [id])).rowCount!;
  assert.ok(antes > 0);
  await pool.query("UPDATE peca SET estado = 'publicada' WHERE id = $1", [id]);
  assert.equal(await falharPublicacao(id, "falha atrasada de uma execução antiga"), "pendente");
  assert.equal((await pool.query("SELECT 1 FROM link_midia WHERE peca_id = $1", [id])).rowCount, antes);
  assert.equal((await peca(id)).estado, "publicada");
});

test("corrida A: R1 falha na espera enquanto R2 (recuperação, mesmo carimbo) publica; termina publicada, um post só", async () => {
  const id = await publicando(app, "reel");
  const ig = new IgComPortao();
  ig.status.set("reel-1", ["IN_PROGRESS", "FINISHED"]);
  let r2: Promise<string> | undefined;
  const d1 = {
    ...depsTeste(ig),
    // R1 gravou o contêiner e dorme; nesse sono a recuperação roda até dentro do media_publish.
    esperar: async () => {
      if (r2) return;
      r2 = reconciliar(id, depsTeste(ig));
      await ig.chegou;
      // Ao acordar, a consulta de status de R1 cai com erro definitivo (erro de rede passageiro é tolerado e repetido).
      ig.falhar("statusContainer", new ErroIg("Instagram API [status]: Invalid parameter (código 100)", 100, 400));
    },
  };
  assert.equal(await executarPublicacao(id, d1), "falhou");
  // R1 marcou falha sem pedir conferência, mas já houve chamada de media_publish: conferir à mão.
  const meio = await peca(id);
  assert.equal(meio.estado, "falhou");
  assert.equal(meio.conferir_a_mao, true);
  ig.liberar();
  assert.equal(await r2, "publicada");
  assert.equal(ig.publicados.size, 1);
  const p = await peca(id);
  assert.equal(p.estado, "publicada");
  assert.equal(p.ig_media_id, "media-2");
  assert.equal(p.conferir_a_mao, false);
  assert.equal(p.erro, null);
  const ev = await pool.query<{ nivel: string; mensagem: string }>("SELECT nivel, mensagem FROM evento WHERE tipo = 'publicacao_corrigida' AND peca_id = $1", [id]);
  assert.equal(ev.rows[0]!.nivel, "aviso");
  assert.match(ev.rows[0]!.mensagem, /corrigido para publicada/);
});

test("post saiu mas a peça já voltou para programada: conferir à mão e evento de erro, sem fechar como publicada", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-9' WHERE id = $1", [id]);
  const ig = new IgComPortao();
  const r2 = reconciliar(id, depsTeste(ig));
  await ig.chegou;
  await pool.query("UPDATE peca SET estado = 'programada', publicando_ate = NULL WHERE id = $1", [id]);
  ig.liberar();
  assert.equal(await r2, "pendente");
  const p = await peca(id);
  assert.equal(p.estado, "programada");
  assert.equal(p.conferir_a_mao, true);
  const ev = await pool.query<{ nivel: string }>("SELECT nivel FROM evento WHERE tipo = 'publicacao_sem_dono' AND peca_id = $1", [id]);
  assert.equal(ev.rows[0]!.nivel, "erro");
});

test("corrida N1: R2 leu a peça sem contêiner, R1 grava o contêiner antes do reset; R2 não devolve para programada", async () => {
  const id = await publicando(app, "reel");
  const trava = await pool.connect();
  let r2: Promise<string>;
  try {
    await trava.query("BEGIN");
    await trava.query("SELECT 1 FROM peca WHERE id = $1 FOR UPDATE", [id]);
    // R2 lê ig_container_id NULL e trava no UPDATE de volta para programada.
    r2 = reconciliar(id, depsTeste(new IgFalso()));
    await esperarBloqueio("UPDATE peca SET estado = 'programada'");
    // R1 grava o contêiner (mesmo carimbo) e solta a linha.
    await trava.query("UPDATE peca SET ig_container_id = 'reel-77' WHERE id = $1", [id]);
    await trava.query("COMMIT");
  } finally {
    trava.release();
  }
  assert.equal(await r2, "pendente");
  const p = await pool.query<{ estado: string; ig_container_id: string | null }>("SELECT estado, ig_container_id FROM peca WHERE id = $1", [id]);
  assert.equal(p.rows[0]!.estado, "publicando");
  assert.equal(p.rows[0]!.ig_container_id, "reel-77");
  // A próxima recuperação reconcilia o contêiner gravado: um post só.
  const ig = new IgFalso();
  assert.equal(await reconciliar(id, depsTeste(ig)), "publicada");
  assert.equal(ig.vezes("publicar"), 1);
});

test("recuperação com contêiner pronto, mas a conta foi desligada: não publica e falha com o motivo", async () => {
  const id = await publicando(app, "reel");
  await pool.query("UPDATE peca SET ig_container_id = 'reel-55', publicar_tentativas = 0, publicando_ate = now() - interval '1 minute' WHERE id = $1", [id]);
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  const ig = new IgFalso();
  assert.equal(await reconciliar(id, depsTeste(ig)), "falhou");
  assert.equal(ig.vezes("publicar"), 0);
  const p = await peca(id);
  assert.equal(p.estado, "falhou");
  assert.match(p.erro!, /modo desligado/);
  assert.equal(p.conferir_a_mao, false, "nunca chamou media_publish: não precisa conferir");
});
