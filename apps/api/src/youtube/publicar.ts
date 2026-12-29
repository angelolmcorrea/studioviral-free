import { open } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento, type Nivel } from "../db/eventos.js";
import { dirPeca } from "../fila/deposito.js";
import { ErroYoutube, type ClienteYoutube } from "./cliente.js";
import { descricaoDaLegenda, diaPacifico, proximaParte, tituloDaLegenda, YT_CUSTO_UPLOAD, YT_LEASE_MIN, YT_TENTATIVAS_MAX } from "./regras.js";
import { garantirAcesso, marcarTokenYoutubeInvalido } from "./token.js";

// Tudo o que o envio ao YouTube usa do mundo de fora. Os testes trocam por versões falsas.
export interface DepsYoutube {
  youtube: ClienteYoutube;
  agora: () => Date;
}

export type FimYoutube = "publicada" | "falhou" | "conferir" | "pendente";

interface LinhaYt {
  estado: string; sessionUrl: string | null; tentativas: number; contaId: string; handle: string; youtubeEstado: string; legenda: string; bytes: number | null;
}

async function carregar(pecaId: string): Promise<LinhaYt | null> {
  const r = await pool.query<{
    estado: string; session_url: string | null; tentativas: number; conta_id: string; handle: string; youtube_estado: string; legenda: string | null; bytes: string | null;
  }>(
    `SELECT y.estado, y.session_url, y.tentativas, c.id AS conta_id, c.handle, c.youtube_estado, pc.legenda, m.bytes
       FROM publicacao_youtube y JOIN peca pc ON pc.id = y.peca_id JOIN conta c ON c.id = y.conta_id
       LEFT JOIN midia m ON m.peca_id = pc.id AND m.ordem = 1 AND m.tipo = 'mp4'
      WHERE y.peca_id = $1`,
    [pecaId],
  );
  const l = r.rows[0];
  if (!l) return null;
  return {
    estado: l.estado, sessionUrl: l.session_url, tentativas: l.tentativas, contaId: l.conta_id, handle: l.handle,
    youtubeEstado: l.youtube_estado, legenda: l.legenda ?? "", bytes: l.bytes === null ? null : Number(l.bytes),
  };
}

// pendente -> enviando, uma vez por linha (SKIP LOCKED), com lease. Reserva a cota do dia (Pacífico) na mesma
// transação: só reivindica quantos uploads cabem. Sem cota, a linha espera pendente até o dia seguinte.
export async function reivindicarYoutube(agora: Date, cotaDia: number = config.youtubeCotaDia): Promise<string[]> {
  return comTransacao(async (c) => {
    const dia = diaPacifico(agora);
    await c.query("INSERT INTO youtube_cota_dia (dia, unidades) VALUES ($1, 0) ON CONFLICT (dia) DO NOTHING", [dia]);
    const u = await c.query<{ unidades: number }>("SELECT unidades FROM youtube_cota_dia WHERE dia = $1 FOR UPDATE", [dia]);
    const cabem = Math.floor((cotaDia - (u.rows[0]?.unidades ?? 0)) / YT_CUSTO_UPLOAD);
    if (cabem <= 0) return [];
    const r = await c.query<{ peca_id: string }>(
      `UPDATE publicacao_youtube SET estado = 'enviando', iniciada_em = $1,
              lease_ate = $1::timestamptz + make_interval(mins => $2::int), erro = NULL, atualizado_em = now()
        WHERE peca_id IN (SELECT peca_id FROM publicacao_youtube WHERE estado = 'pendente' ORDER BY criado_em LIMIT $3 FOR UPDATE SKIP LOCKED)
        RETURNING peca_id`,
      [agora, YT_LEASE_MIN, cabem],
    );
    if (r.rowCount) await c.query("UPDATE youtube_cota_dia SET unidades = unidades + $2 WHERE dia = $1", [dia, r.rowCount * YT_CUSTO_UPLOAD]);
    return r.rows.map((x) => x.peca_id);
  });
}

// Lease vencido: o processo morreu ou a rede caiu no meio. Renova o lease, conta a tentativa e devolve para retomar.
export async function reivindicarRecuperacoesYoutube(agora: Date): Promise<string[]> {
  const r = await pool.query<{ peca_id: string }>(
    `UPDATE publicacao_youtube SET lease_ate = $1::timestamptz + make_interval(mins => $2::int), tentativas = tentativas + 1, atualizado_em = now()
      WHERE peca_id IN (SELECT peca_id FROM publicacao_youtube WHERE estado = 'enviando' AND lease_ate < $1 FOR UPDATE SKIP LOCKED)
      RETURNING peca_id`,
    [agora, YT_LEASE_MIN],
  );
  return r.rows.map((x) => x.peca_id);
}

async function renovarLease(pecaId: string, agora: Date): Promise<void> {
  await pool.query(
    `UPDATE publicacao_youtube SET lease_ate = $2::timestamptz + make_interval(mins => $3::int), atualizado_em = now()
      WHERE peca_id = $1 AND estado = 'enviando'`,
    [pecaId, agora, YT_LEASE_MIN],
  );
}

interface Final { estado: "publicada" | "falhou" | "conferir_a_mao"; erro?: string; nivel: Nivel; tipo: string; mensagem: string; videoId?: string; privacidade?: string }

// Estado e evento na mesma transação. Só sai de enviando. A peça NÃO é tocada: quem a fecha é o Instagram.
async function finalizar(pecaId: string, contaId: string, f: Final): Promise<FimYoutube> {
  await comTransacao(async (c) => {
    const r = await c.query(
      `UPDATE publicacao_youtube SET estado = $2, erro = left($3, 2000), lease_ate = NULL,
              video_id = coalesce($4, video_id), privacidade = coalesce($5, privacidade), atualizado_em = now()
        WHERE peca_id = $1 AND estado = 'enviando'`,
      [pecaId, f.estado, f.erro ?? null, f.videoId ?? null, f.privacidade ?? null],
    );
    if (r.rowCount) await registrarEvento({ nivel: f.nivel, tipo: f.tipo, contaId, pecaId, mensagem: f.mensagem }, c);
  });
  return f.estado === "publicada" ? "publicada" : f.estado === "falhou" ? "falhou" : "conferir";
}

const falhaSimples = (pecaId: string, l: LinhaYt, motivo: string): Promise<FimYoutube> =>
  finalizar(pecaId, l.contaId, { estado: "falhou", erro: motivo, nivel: "erro", tipo: "youtube_falhou", mensagem: `Envio ao YouTube de @${l.handle} falhou: ${motivo}` });

const conferir = (pecaId: string, l: LinhaYt, motivo: string): Promise<FimYoutube> =>
  finalizar(pecaId, l.contaId, {
    estado: "conferir_a_mao", erro: motivo, nivel: "erro", tipo: "youtube_conferir",
    mensagem: `Não dá para saber se o reel de @${l.handle} saiu no YouTube: ${motivo} Olhe o canal e marque "conferido".`,
  });

const publicada = (pecaId: string, l: LinhaYt, videoId: string, privacidade: string): Promise<FimYoutube> =>
  finalizar(pecaId, l.contaId, {
    estado: "publicada", videoId, privacidade, nivel: privacidade === "public" ? "info" : "aviso", tipo: "youtube_publicada",
    mensagem: privacidade === "public"
      ? `Reel de @${l.handle} publicado no YouTube: https://www.youtube.com/shorts/${videoId}`
      : `Reel de @${l.handle} enviado ao YouTube como ${privacidade.toUpperCase()} (projeto sem auditoria): https://www.youtube.com/shorts/${videoId}`,
  });

// Pede à sessão quanto já chegou e manda o resto. Idempotente: a mesma sessão gera um vídeo só.
async function retomar(pecaId: string, l: LinhaYt, sessionUrl: string, d: DepsYoutube): Promise<FimYoutube> {
  const bytes = l.bytes!;
  let prog = await d.youtube.consultarSessao(sessionUrl, bytes);
  if (!prog.completo && prog.recebidos >= bytes) {
    // Já chegou tudo mas a sessão ainda não devolveu o vídeo: consulta de novo, nunca manda parte vazia.
    prog = await d.youtube.consultarSessao(sessionUrl, bytes);
    if (!prog.completo) throw new ErroYoutube("o YouTube recebeu todos os bytes mas ainda não devolveu o vídeo", "sessao_sem_video", null);
  }
  if (!prog.completo) {
    const fh = await open(path.join(dirPeca(pecaId), "1.mp4"), "r");
    try {
      while (!prog.completo) {
        if (prog.recebidos >= bytes) throw new ErroYoutube("o YouTube diz ter todos os bytes mas não devolveu o vídeo", "sem_progresso", null);
        const antes = prog.recebidos;
        const p = proximaParte(prog.recebidos, bytes);
        const tam = p.fim - p.inicio + 1;
        const buf = Buffer.alloc(tam);
        const { bytesRead } = await fh.read(buf, 0, tam, p.inicio);
        if (bytesRead !== tam) throw new Error(`o arquivo do reel tem menos bytes que o esperado (${bytesRead} de ${tam})`);
        prog = await d.youtube.enviarParte(sessionUrl, { ...p, total: bytes, dados: buf });
        if (!prog.completo && prog.recebidos <= antes) throw new ErroYoutube("o envio não avançou", "sem_progresso", null);
        await renovarLease(pecaId, d.agora());
      }
    } finally {
      await fh.close();
    }
  }
  return publicada(pecaId, l, prog.videoId, prog.privacidade);
}

// Erro depois da sessão gravada. Token ou sessão perdida: conferir à mão. Resto (rede, 5xx): deixa o lease vencer
// para a recuperação retomar a mesma sessão no próximo ciclo.
async function aposErroComSessao(pecaId: string, l: LinhaYt, e: unknown, d: DepsYoutube): Promise<FimYoutube> {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof ErroYoutube && e.tokenInvalido) await marcarTokenYoutubeInvalido(l.contaId, msg);
  // resposta_sem_id: o vídeo pode ter sido criado e não sabemos o id; só o canal diz.
  if (e instanceof ErroYoutube && (e.tokenInvalido || e.codigo === "sessao_perdida" || e.codigo === "resposta_sem_id")) {
    return conferir(pecaId, l, `${msg}.`);
  }
  await pool.query("UPDATE publicacao_youtube SET lease_ate = $2::timestamptz - interval '1 second', atualizado_em = now() WHERE peca_id = $1 AND estado = 'enviando'", [pecaId, d.agora()]);
  return "pendente";
}

export async function executarYoutube(pecaId: string, d: DepsYoutube): Promise<FimYoutube> {
  const l = await carregar(pecaId);
  if (!l || l.estado !== "enviando") return "pendente";
  let sessionUrl = l.sessionUrl;
  try {
    if (l.youtubeEstado !== "ok") return await falhaSimples(pecaId, l, `o YouTube da conta está ${l.youtubeEstado}: conecte de novo pelo painel`);
    const token = await garantirAcesso(l.contaId, d.agora(), d);
    if (!token) return await falhaSimples(pecaId, l, "o token do YouTube está inválido ou sumiu: conecte de novo pelo painel");
    if (l.bytes === null) return await falhaSimples(pecaId, l, "a peça não tem o MP4");
    if (l.bytes <= 0) return await falhaSimples(pecaId, l, "o MP4 da peça está vazio");
    if (sessionUrl === null) {
      sessionUrl = await d.youtube.abrirSessao(token, {
        titulo: tituloDaLegenda(l.legenda), descricao: descricaoDaLegenda(l.legenda), privacidade: config.youtubePrivacidade, tamanho: l.bytes,
      });
      // Gravada ANTES dos bytes: daqui em diante qualquer dúvida se resolve retomando a sessão, nunca abrindo outra.
      await pool.query("UPDATE publicacao_youtube SET session_url = $2, atualizado_em = now() WHERE peca_id = $1", [pecaId, sessionUrl]);
      await renovarLease(pecaId, d.agora());
    }
    return await retomar(pecaId, l, sessionUrl, d);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (sessionUrl !== null) return aposErroComSessao(pecaId, l, e, d);
    // Sem sessão não existe vídeo: refazer é seguro.
    if (e instanceof ErroYoutube && e.tokenInvalido) await marcarTokenYoutubeInvalido(l.contaId, msg);
    if (e instanceof ErroYoutube && e.cotaEstourada) {
      await comTransacao(async (c) => {
        await c.query(
          `UPDATE youtube_cota_dia SET unidades = $2
            WHERE dia = (SELECT (iniciada_em AT TIME ZONE 'America/Los_Angeles')::date FROM publicacao_youtube WHERE peca_id = $1)`,
          [pecaId, config.youtubeCotaDia],
        );
        await c.query("UPDATE publicacao_youtube SET estado = 'pendente', lease_ate = NULL, atualizado_em = now() WHERE peca_id = $1 AND estado = 'enviando'", [pecaId]);
        await registrarEvento({ nivel: "aviso", tipo: "youtube_cota", contaId: l.contaId, pecaId, mensagem: `A cota do YouTube acabou; o reel de @${l.handle} espera o dia seguinte.` }, c);
      });
      return "pendente";
    }
    return falhaSimples(pecaId, l, msg);
  }
}

// Lease vencido. Sem sessão nada foi enviado: volta para a fila. Com sessão: retoma a mesma (até o teto de tentativas).
export async function reconciliarYoutube(pecaId: string, d: DepsYoutube): Promise<FimYoutube> {
  const l = await carregar(pecaId);
  if (!l || l.estado !== "enviando") return "pendente";
  if (l.sessionUrl === null) {
    await pool.query("UPDATE publicacao_youtube SET estado = 'pendente', lease_ate = NULL, atualizado_em = now() WHERE peca_id = $1 AND estado = 'enviando'", [pecaId]);
    return "pendente";
  }
  if (l.tentativas > YT_TENTATIVAS_MAX) return conferir(pecaId, l, `a retomada do envio falhou ${YT_TENTATIVAS_MAX} vezes seguidas.`);
  if (l.bytes === null) return falhaSimples(pecaId, l, "a peça não tem o MP4");
  if (l.bytes <= 0) return falhaSimples(pecaId, l, "o MP4 da peça está vazio");
  try {
    return await retomar(pecaId, l, l.sessionUrl, d);
  } catch (e) {
    return aposErroComSessao(pecaId, l, e, d);
  }
}

// Ação do painel depois de olhar o canal. Só sai de conferir_a_mao.
export async function marcarConferidoYoutube(pecaId: string, saiu: boolean): Promise<boolean> {
  return comTransacao(async (c) => {
    const r = await c.query<{ conta_id: string }>(
      `UPDATE publicacao_youtube SET estado = $2, lease_ate = NULL, atualizado_em = now()
        WHERE peca_id = $1 AND estado = 'conferir_a_mao' RETURNING conta_id`,
      [pecaId, saiu ? "publicada" : "falhou"],
    );
    if (!r.rows[0]) return false;
    await registrarEvento(
      { nivel: "info", tipo: "youtube_conferido", contaId: r.rows[0].conta_id, pecaId, mensagem: `YouTube conferido à mão: ${saiu ? "o reel saiu" : "o reel não saiu"}.` },
      c,
    );
    return true;
  });
}
