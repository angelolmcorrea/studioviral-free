import { open } from "node:fs/promises";
import type pg from "pg";
import path from "node:path";
import { config } from "../config.js";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento, type Nivel } from "../db/eventos.js";
import { dirPeca } from "../fila/deposito.js";
import { ErroTikTok, type ClienteTikTok } from "./cliente.js";
import { cortarLegenda, escolherPrivacidade, planejarPartes, TIKTOK_ESPERA_MS, TIKTOK_INTERVALO_MS, TIKTOK_LEASE_MIN } from "./regras.js";
import { marcarTokenTikTokInvalido } from "./token.js";

// Tudo o que o envio ao TikTok usa do mundo de fora. Os testes trocam por versões falsas.
export interface DepsTikTok {
  tiktok: ClienteTikTok;
  lerToken: (contaId: string) => Promise<string | null>;
  esperar: (ms: number) => Promise<void>;
  agora: () => Date;
}

export type FimTikTok = "publicada" | "falhou" | "conferir" | "pendente";

interface LinhaTT {
  estado: string; publishId: string | null; contaId: string; handle: string; tiktokEstado: string; legenda: string; bytes: number | null;
}

// Desenho de processo único (como a publicação do Instagram): o claim condicional garante uma execução por linha.
async function carregar(pecaId: string): Promise<LinhaTT | null> {
  const r = await pool.query<{
    estado: string; publish_id: string | null; conta_id: string; handle: string; tiktok_estado: string; legenda: string | null; bytes: string | null;
  }>(
    `SELECT t.estado, t.publish_id, c.id AS conta_id, c.handle, c.tiktok_estado, pc.legenda, m.bytes
       FROM publicacao_tiktok t JOIN peca pc ON pc.id = t.peca_id JOIN conta c ON c.id = t.conta_id
       LEFT JOIN midia m ON m.peca_id = pc.id AND m.ordem = 1 AND m.tipo = 'mp4'
      WHERE t.peca_id = $1`,
    [pecaId],
  );
  const l = r.rows[0];
  if (!l) return null;
  return {
    estado: l.estado, publishId: l.publish_id, contaId: l.conta_id, handle: l.handle, tiktokEstado: l.tiktok_estado,
    legenda: l.legenda ?? "", bytes: l.bytes === null ? null : Number(l.bytes),
  };
}

// pendente -> enviando, uma vez por linha (SKIP LOCKED), com lease.
export async function reivindicarTiktok(agora: Date): Promise<string[]> {
  const r = await pool.query<{ peca_id: string }>(
    `UPDATE publicacao_tiktok SET estado = 'enviando', iniciada_em = $1,
            lease_ate = $1::timestamptz + make_interval(mins => $2::int), erro = NULL, atualizado_em = now()
      WHERE peca_id IN (SELECT peca_id FROM publicacao_tiktok WHERE estado = 'pendente' ORDER BY criado_em FOR UPDATE SKIP LOCKED)
      RETURNING peca_id`,
    [agora, TIKTOK_LEASE_MIN],
  );
  return r.rows.map((x) => x.peca_id);
}

// Lease vencido: o processo morreu no meio. Renova o lease (ninguém mais pega) e devolve para reconciliar.
export async function reivindicarRecuperacoesTiktok(agora: Date): Promise<string[]> {
  const r = await pool.query<{ peca_id: string }>(
    `UPDATE publicacao_tiktok SET lease_ate = $1::timestamptz + make_interval(mins => $2::int), atualizado_em = now()
      WHERE peca_id IN (SELECT peca_id FROM publicacao_tiktok WHERE estado IN ('enviando', 'processando') AND lease_ate < $1 FOR UPDATE SKIP LOCKED)
      RETURNING peca_id`,
    [agora, TIKTOK_LEASE_MIN],
  );
  return r.rows.map((x) => x.peca_id);
}

async function renovarLease(pecaId: string, agora: Date, estado?: "processando"): Promise<void> {
  await pool.query(
    `UPDATE publicacao_tiktok SET lease_ate = $2::timestamptz + make_interval(mins => $3::int),
            estado = coalesce($4, estado), atualizado_em = now()
      WHERE peca_id = $1 AND estado IN ('enviando', 'processando')`,
    [pecaId, agora, TIKTOK_LEASE_MIN, estado ?? null],
  );
}

// Conta só de TikTok: a peça não tem Instagram, então o resultado do TikTok é o resultado dela.
// Dúvida (conferir_a_mao) = falhou + conferir à mão; 'conferido' resolve depois.
async function fecharPecaDaContaTiktok(c: pg.PoolClient, pecaId: string, tt: "publicada" | "falhou" | "conferir_a_mao", erro: string | null): Promise<void> {
  const estado = tt === "publicada" ? "publicada" : "falhou";
  await c.query(
    `UPDATE peca pc SET estado = $2, erro = CASE WHEN $2 = 'falhou' THEN left($3, 2000) ELSE NULL END,
            conferir_a_mao = ($4 = 'conferir_a_mao'), publicando_ate = NULL,
            publicada_em = CASE WHEN $2 = 'publicada' THEN now() ELSE pc.publicada_em END, atualizado_em = now()
       FROM ocorrencia o JOIN slot s ON s.id = o.slot_id JOIN conta ct ON ct.id = s.conta_id
      WHERE pc.id = $1 AND o.id = pc.ocorrencia_id AND ct.plataforma = 'tiktok' AND pc.estado IN ('publicando', 'falhou')`,
    [pecaId, estado, erro ?? "TikTok: sem detalhe", tt],
  );
}

interface Final { estado: "publicada" | "falhou" | "conferir_a_mao"; erro?: string; nivel: Nivel; tipo: string; mensagem: string; privacidade?: string }

// Estado e evento na mesma transação. Só sai de enviando/processando.
async function finalizar(pecaId: string, contaId: string, f: Final): Promise<FimTikTok> {
  await comTransacao(async (c) => {
    const r = await c.query(
      `UPDATE publicacao_tiktok SET estado = $2, erro = left($3, 2000), lease_ate = NULL,
              privacidade = coalesce($4, privacidade), atualizado_em = now()
        WHERE peca_id = $1 AND estado IN ('enviando', 'processando')`,
      [pecaId, f.estado, f.erro ?? null, f.privacidade ?? null],
    );
    if (r.rowCount) {
      await registrarEvento({ nivel: f.nivel, tipo: f.tipo, contaId, pecaId, mensagem: f.mensagem }, c);
      await fecharPecaDaContaTiktok(c, pecaId, f.estado, f.erro ? `TikTok: ${f.erro}` : null);
    }
  });
  return f.estado === "publicada" ? "publicada" : f.estado === "falhou" ? "falhou" : "conferir";
}

const falhaSimples = (pecaId: string, l: LinhaTT, motivo: string): Promise<FimTikTok> =>
  finalizar(pecaId, l.contaId, { estado: "falhou", erro: motivo, nivel: "erro", tipo: "tiktok_falhou", mensagem: `Envio ao TikTok de @${l.handle} falhou: ${motivo}` });

const conferir = (pecaId: string, l: LinhaTT, motivo: string): Promise<FimTikTok> =>
  finalizar(pecaId, l.contaId, {
    estado: "conferir_a_mao", erro: motivo, nivel: "erro", tipo: "tiktok_conferir",
    mensagem: `Não dá para saber se o reel de @${l.handle} saiu no TikTok: ${motivo} Olhe o TikTok e marque "conferido".`,
  });

const publicada = (pecaId: string, l: LinhaTT, privacidade: string | null): Promise<FimTikTok> =>
  finalizar(pecaId, l.contaId, {
    estado: "publicada", nivel: privacidade === "SELF_ONLY" ? "aviso" : "info", tipo: "tiktok_publicada", privacidade: privacidade ?? undefined,
    mensagem: privacidade === "SELF_ONLY"
      ? `Reel de @${l.handle} enviado ao TikTok como PRIVADO (app sem auditoria): abra o TikTok e publique à mão.`
      : `Reel de @${l.handle} publicado no TikTok.`,
  });

// Depois do publish_id gravado: uma consulta decide. Só PUBLISH_COMPLETE e FAILED são respostas; o resto é dúvida.
async function decidirPorStatus(pecaId: string, l: LinhaTT, publishId: string, token: string, d: DepsTikTok, motivo: string): Promise<FimTikTok> {
  try {
    const s = await d.tiktok.status(token, publishId);
    if (s.status === "PUBLISH_COMPLETE") return publicada(pecaId, l, await privacidadeGravada(pecaId));
    if (s.status === "FAILED") return falhaSimples(pecaId, l, `o TikTok recusou o vídeo (${s.motivo || "sem motivo"})`);
    return conferir(pecaId, l, `${motivo} O status no TikTok é ${s.status}.`);
  } catch (e) {
    return conferir(pecaId, l, `${motivo} A consulta ao TikTok também falhou (${e instanceof Error ? e.message : String(e)}).`);
  }
}

async function privacidadeGravada(pecaId: string): Promise<string | null> {
  const r = await pool.query<{ privacidade: string | null }>("SELECT privacidade FROM publicacao_tiktok WHERE peca_id = $1", [pecaId]);
  return r.rows[0]?.privacidade ?? null;
}

async function enviarPartes(d: DepsTikTok, uploadUrl: string, arquivo: string, bytes: number, partes: { inicio: number; fim: number }[], pecaId: string): Promise<void> {
  const fh = await open(arquivo, "r");
  try {
    for (const p of partes) {
      const tam = p.fim - p.inicio + 1;
      const buf = Buffer.alloc(tam);
      const { bytesRead } = await fh.read(buf, 0, tam, p.inicio);
      if (bytesRead !== tam) throw new Error(`o arquivo do reel tem menos bytes que o esperado (${bytesRead} de ${tam})`);
      await d.tiktok.enviarParte(uploadUrl, { inicio: p.inicio, fim: p.fim, total: bytes, dados: buf });
      await renovarLease(pecaId, d.agora());
    }
  } finally {
    await fh.close();
  }
}

export async function executarTiktok(pecaId: string, d: DepsTikTok): Promise<FimTikTok> {
  const l = await carregar(pecaId);
  if (!l || l.estado !== "enviando") return "pendente";
  let token = "";
  let publishId: string | null = null;
  try {
    if (l.tiktokEstado !== "ok") return await falhaSimples(pecaId, l, `o TikTok da conta está ${l.tiktokEstado}: conecte de novo pelo painel`);
    const t = await d.lerToken(l.contaId);
    if (!t) {
      await marcarTokenTikTokInvalido(l.contaId, "O arquivo do token sumiu do servidor.");
      return await falhaSimples(pecaId, l, "o token do TikTok sumiu do servidor");
    }
    token = t;
    if (l.bytes === null) return await falhaSimples(pecaId, l, "a peça não tem o MP4");
    const arquivo = path.join(dirPeca(pecaId), "1.mp4");

    const info = await d.tiktok.creatorInfo(token);
    let privacidade = escolherPrivacidade(config.tiktokPrivacidade, info.privacidades);
    if (!privacidade) return await falhaSimples(pecaId, l, `a privacidade ${config.tiktokPrivacidade} não é permitida para esta conta (${info.privacidades.join(", ") || "nenhuma"})`);

    const { tamanhoParte, partes } = planejarPartes(l.bytes);
    const pedido = { titulo: cortarLegenda(l.legenda), privacidade, tamanho: l.bytes, tamanhoParte, partes: partes.length };
    let ini: { publishId: string; uploadUrl: string };
    try {
      ini = await d.tiktok.iniciarVideo(token, pedido);
    } catch (e) {
      // App sem auditoria: nenhum post existe ainda, então refazer o init em modo privado é seguro.
      if (!(e instanceof ErroTikTok) || e.codigo !== "unaudited_client_can_only_post_to_private_accounts" || privacidade === "SELF_ONLY") throw e;
      privacidade = "SELF_ONLY";
      ini = await d.tiktok.iniciarVideo(token, { ...pedido, privacidade });
    }
    publishId = ini.publishId;
    // Gravado ANTES dos bytes: daqui em diante qualquer dúvida se resolve pelo status, nunca por um init novo.
    await pool.query("UPDATE publicacao_tiktok SET publish_id = $2, privacidade = $3, atualizado_em = now() WHERE peca_id = $1", [pecaId, publishId, privacidade]);
    await renovarLease(pecaId, d.agora());

    await enviarPartes(d, ini.uploadUrl, arquivo, l.bytes, partes, pecaId);
    await renovarLease(pecaId, d.agora(), "processando");

    const limite = d.agora().getTime() + TIKTOK_ESPERA_MS;
    let ultimo = "";
    for (;;) {
      const s = await d.tiktok.status(token, publishId);
      if (s.status === "PUBLISH_COMPLETE") return await publicada(pecaId, l, privacidade);
      if (s.status === "FAILED") return await falhaSimples(pecaId, l, `o TikTok recusou o vídeo (${s.motivo || "sem motivo"})`);
      ultimo = s.status;
      if (d.agora().getTime() >= limite) return await conferir(pecaId, l, `o TikTok não terminou em ${TIKTOK_ESPERA_MS / 60_000} min (status ${ultimo}).`);
      await d.esperar(TIKTOK_INTERVALO_MS);
      await renovarLease(pecaId, d.agora());
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof ErroTikTok && e.tokenInvalido) await marcarTokenTikTokInvalido(l.contaId, msg);
    if (publishId === null) return falhaSimples(pecaId, l, msg);
    return decidirPorStatus(pecaId, l, publishId, token, d, `Falhou depois de iniciar o envio: ${msg}.`);
  }
}

// Lease vencido. Sem publish_id nada foi enviado: volta para a fila. Com publish_id: decide pelo status.
export async function reconciliarTiktok(pecaId: string, d: DepsTikTok): Promise<FimTikTok> {
  const l = await carregar(pecaId);
  if (!l || (l.estado !== "enviando" && l.estado !== "processando")) return "pendente";
  if (l.publishId === null) {
    await pool.query("UPDATE publicacao_tiktok SET estado = 'pendente', lease_ate = NULL, atualizado_em = now() WHERE peca_id = $1 AND estado IN ('enviando', 'processando')", [pecaId]);
    return "pendente";
  }
  const token = await d.lerToken(l.contaId);
  if (!token) return conferir(pecaId, l, "o token do TikTok sumiu e o processo caiu no meio do envio.");
  return decidirPorStatus(pecaId, l, l.publishId, token, d, "O processo caiu no meio do envio.");
}

// Ação do painel depois de olhar o TikTok. Só sai de conferir_a_mao.
export async function marcarConferidoTiktok(pecaId: string, saiu: boolean): Promise<boolean> {
  return comTransacao(async (c) => {
    const r = await c.query<{ conta_id: string }>(
      `UPDATE publicacao_tiktok SET estado = $2, lease_ate = NULL, atualizado_em = now()
        WHERE peca_id = $1 AND estado = 'conferir_a_mao' RETURNING conta_id`,
      [pecaId, saiu ? "publicada" : "falhou"],
    );
    if (!r.rows[0]) return false;
    await fecharPecaDaContaTiktok(c, pecaId, saiu ? "publicada" : "falhou", saiu ? null : "TikTok: conferido à mão, o reel não saiu");
    await registrarEvento(
      { nivel: "info", tipo: "tiktok_conferido", contaId: r.rows[0].conta_id, pecaId, mensagem: `TikTok conferido à mão: ${saiu ? "o reel saiu" : "o reel não saiu"}.` },
      c,
    );
    return true;
  });
}
