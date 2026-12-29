import { lerDataIg } from "../lib/datas.js";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { ErroIg, type MidiaRecente } from "../instagram/cliente.js";
import {
  ATRASO_MAX_MIN, ESPERA_ANTES_DE_CONFERIR_MS, ESPERA_CARROSSEL_MS, ESPERA_FILHO_MS, ESPERA_REEL_MS,
  INTERVALO_STATUS_MS, LEASE_PUBLICACAO_MIN, PUBLICAR_MAX_TENTATIVAS,
} from "../relogio/regras.js";
import type { DepsPublicacao } from "./deps.js";
import { falharPublicacao } from "./estado-peca.js";
import { prepararMidias, revogarLinks } from "./midia-publica.js";
import { motivoParaNaoPublicar, type CandidataPublicacao } from "./reivindicar.js";
import { marcarTokenInvalido } from "./token.js";

export type FimPublicacao = "publicada" | "falhou" | "pendente";

interface PecaPub {
  id: string; estado: string; formato: "carrossel" | "reel"; legenda: string;
  contaId: string; igUserId: string | null; handle: string; chave: string;
  igContainerId: string | null; tentativas: number; iniciadaEm: Date | null; alvo: Date;
}

// Erro de espera (contêiner recusado ou lento): a Meta não publicou nada nesta espera.
class ErroEspera extends Error {}

// Falhas passageiras seguidas na consulta de status antes de desistir (cada volta espera INTERVALO_STATUS_MS).
const FALHAS_DE_STATUS_TOLERADAS = 5;

// Outra execução reivindicou a peça (o carimbo `publicacao_iniciada_em` mudou): esta para sem mexer em nada.
class PerdeuPosse extends Error {
  constructor(id: string) {
    super(`a publicação de ${id} passou para outra execução`);
  }
}

async function carregar(id: string): Promise<PecaPub | null> {
  const r = await pool.query<{
    id: string; estado: string; formato: "carrossel" | "reel"; legenda: string | null; conta_id: string; ig_user_id: string | null;
    handle: string; chave: string; ig_container_id: string | null; publicar_tentativas: number;
    publicacao_iniciada_em: Date | null; alvo: Date;
  }>(
    `SELECT pc.id, pc.estado, pc.formato, pc.legenda, c.id AS conta_id, c.ig_user_id, c.handle, s.chave,
            pc.ig_container_id, pc.publicar_tentativas, pc.publicacao_iniciada_em, coalesce(pc.publicar_em, o.horario) AS alvo
       FROM peca pc JOIN ocorrencia o ON o.id = pc.ocorrencia_id
       JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
      WHERE pc.id = $1`,
    [id],
  );
  const l = r.rows[0];
  if (!l) return null;
  return {
    id: l.id, estado: l.estado, formato: l.formato, legenda: l.legenda ?? "", contaId: l.conta_id, igUserId: l.ig_user_id,
    handle: l.handle, chave: l.chave, igContainerId: l.ig_container_id, tentativas: l.publicar_tentativas,
    iniciadaEm: l.publicacao_iniciada_em, alvo: l.alvo,
  };
}

// Estado atual da conta e da vaga, para reconferir se ainda pode publicar.
async function carregarCandidata(id: string): Promise<CandidataPublicacao | null> {
  const r = await pool.query<CandidataPublicacao>(
    `SELECT c.modo, c.ativa, c.token_estado, o.pulada, coalesce(pc.publicar_em, o.horario) AS alvo
       FROM peca pc JOIN ocorrencia o ON o.id = pc.ocorrencia_id
       JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
      WHERE pc.id = $1`,
    [id],
  );
  return r.rows[0] ?? null;
}

const atrasoMs = (alvo: Date, agora: Date): number => agora.getTime() - alvo.getTime();
const passouDoLimite = (ms: number): boolean => ms > ATRASO_MAX_MIN * 60_000;
const msgAtraso = (ms: number): string => `atraso de ${Math.floor(ms / 60_000)} min, acima de ${ATRASO_MAX_MIN}: não publicado`;
const mensagem = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// Cerca de posse: toda escrita desta execução exige que a peça ainda tenha o carimbo lido no início
// (publicacao_iniciada_em, gravado a cada reivindicação). O Date do JS só tem milissegundos: o carimbo é
// truncado neles antes de comparar, para um valor gravado com microssegundos (now() cru) ainda casar.
const DONO = "estado = 'publicando' AND date_trunc('milliseconds', publicacao_iniciada_em) IS NOT DISTINCT FROM";

async function renovarPublicacao(p: PecaPub, agora: Date): Promise<void> {
  const r = await pool.query(
    `UPDATE peca SET publicando_ate = $2::timestamptz + make_interval(mins => $3::int), atualizado_em = now()
      WHERE id = $1 AND ${DONO} $4`,
    [p.id, agora, LEASE_PUBLICACAO_MIN, p.iniciadaEm],
  );
  if (!r.rowCount) throw new PerdeuPosse(p.id);
}

// Para no que vier primeiro: as voltas (nos testes `esperar` não espera) ou o prazo no relógio.
// `prazo` deixa vários contêineres (os filhos do carrossel) dividirem uma espera só.
async function esperarPronto(
  p: PecaPub, token: string, containerId: string, maxMs: number, d: DepsPublicacao, prazo = d.agora().getTime() + maxMs,
): Promise<"FINISHED" | "PUBLISHED"> {
  const voltas = Math.ceil(maxMs / INTERVALO_STATUS_MS);
  let falhasSeguidas = 0;
  for (let i = 0; i <= voltas; i++) {
    let s: Awaited<ReturnType<typeof d.ig.statusContainer>>;
    try {
      s = await d.ig.statusContainer(token, containerId);
      falhasSeguidas = 0;
    } catch (e) {
      // Consulta de status é leitura: queda de rede, 5xx ou 429 passam; o contêiner segue na Meta e a próxima volta
      // pergunta de novo. Erro definitivo (token inválido, 4xx) e falha repetida seguem falhando a peça.
      const passageiro = e instanceof ErroIg && !e.tokenInvalido && (e.incerto || e.http === 429);
      if (!passageiro || ++falhasSeguidas > FALHAS_DE_STATUS_TOLERADAS) throw e;
      await renovarPublicacao(p, d.agora());
      if (i === voltas || d.agora().getTime() >= prazo) throw e;
      await d.esperar(INTERVALO_STATUS_MS);
      continue;
    }
    if (s.status === "FINISHED" || s.status === "PUBLISHED") return s.status;
    if (s.status === "ERROR" || s.status === "EXPIRED") {
      throw new ErroEspera(`a Meta recusou a mídia (${s.status}${s.detalhe ? `: ${s.detalhe}` : ""})`);
    }
    await renovarPublicacao(p, d.agora());
    if (i === voltas || d.agora().getTime() >= prazo) break;
    await d.esperar(INTERVALO_STATUS_MS);
  }
  throw new ErroEspera(`a Meta não terminou de processar em ${Math.round(maxMs / 60_000)} min`);
}

// Sem cerca de posse: post que saiu precisa ficar gravado, seja qual for a execução.
// Quem chama tem prova de que saiu: o mediaId devolvido pelo media_publish ou o status PUBLISHED do contêiner.
async function registrarPublicada(p: PecaPub, token: string, mediaId: string | null, d: DepsPublicacao): Promise<FimPublicacao> {
  const permalink = mediaId ? await d.ig.permalink(token, mediaId).catch(() => null) : null;
  const params = [p.id, mediaId, permalink, d.agora()];
  const fim = await comTransacao(async (c): Promise<FimPublicacao> => {
    const r = await c.query(
      `UPDATE peca SET estado = 'publicada', ig_media_id = $2, permalink = $3, publicada_em = $4, publicando_ate = NULL,
              erro = NULL, atualizado_em = now()
        WHERE id = $1 AND estado = 'publicando'`,
      params,
    );
    if (r.rowCount) {
      await registrarEvento(
        { nivel: "info", tipo: "peca_publicada", contaId: p.contaId, pecaId: p.id, mensagem: `${p.chave} publicada em @${p.handle}${permalink ? `: ${permalink}` : ""}` },
        c,
      );
      return "publicada";
    }
    // A peça saiu de 'publicando' por outro caminho (outra execução falhou ou mexeu nela) enquanto o post saía.
    const atual = (await c.query<{ estado: string; ig_media_id: string | null }>(
      "SELECT estado, ig_media_id FROM peca WHERE id = $1 FOR UPDATE", [p.id],
    )).rows[0];
    if (!atual) {
      await registrarEvento(
        { nivel: "erro", tipo: "publicacao_sem_peca", contaId: p.contaId, mensagem: `${p.chave}: o post saiu${mediaId ? ` (${mediaId})` : ""}, mas a peça não existe mais; conferir no Instagram` },
        c,
      );
      return "pendente";
    }
    if (atual.estado === "falhou") {
      // Com a prova na mão, falha vira publicada: deixada como falha, o "publicar agora" faria um segundo post.
      await c.query(
        `UPDATE peca SET estado = 'publicada', ig_media_id = $2, permalink = $3, publicada_em = $4, publicando_ate = NULL,
                conferir_a_mao = false, erro = NULL, atualizado_em = now()
          WHERE id = $1 AND estado = 'falhou'`,
        params,
      );
      await registrarEvento(
        { nivel: "aviso", tipo: "publicacao_corrigida", contaId: p.contaId, pecaId: p.id, mensagem: `${p.chave}: o post saiu depois de a peça ter sido marcada como falha; corrigido para publicada${permalink ? `: ${permalink}` : ""}` },
        c,
      );
      return "publicada";
    }
    // Já publicada com este mesmo post (ou sem como comparar): outra execução fechou antes, nada a fazer.
    if (atual.estado === "publicada" && (!mediaId || !atual.ig_media_id || atual.ig_media_id === mediaId)) return "pendente";
    // Qualquer outro estado (ex.: voltou para 'programada') ou publicada com outro post: pode haver duplicata.
    await c.query("UPDATE peca SET conferir_a_mao = true, atualizado_em = now() WHERE id = $1 AND estado <> 'publicada'", [p.id]);
    await registrarEvento(
      { nivel: "erro", tipo: "publicacao_sem_dono", contaId: p.contaId, pecaId: p.id, mensagem: `${p.chave}: o post saiu${mediaId ? ` (${mediaId})` : ""} com a peça em '${atual.estado}'; pode haver post repetido: conferir no Instagram` },
      c,
    );
    return "pendente";
  });
  // Só revoga os links quando esta execução fechou a peça como publicada.
  if (fim === "publicada") await revogarLinks(p.id);
  return fim;
}

// Chama media_publish. Qualquer erro aqui vai para a reconciliação: só a Meta sabe se o post saiu.
// `p.tentativas` é o valor desta execução (a reconciliação recarrega a peça antes de chamar).
async function publicarContainer(p: PecaPub, token: string, containerId: string, d: DepsPublicacao): Promise<FimPublicacao> {
  const atraso = atrasoMs(p.alvo, d.agora());
  // Se já houve chamada de media_publish, o post pode ter saído: quem decide é a pessoa.
  if (passouDoLimite(atraso)) return falharPublicacao(p.id, msgAtraso(atraso), { conferir: p.tentativas > 0 });
  const n = await pool.query(
    `UPDATE peca SET publicar_tentativas = publicar_tentativas + 1,
            publicando_ate = $2::timestamptz + make_interval(mins => $3::int), atualizado_em = now()
      WHERE id = $1 AND ${DONO} $4`,
    [p.id, d.agora(), LEASE_PUBLICACAO_MIN, p.iniciadaEm],
  );
  if (!n.rowCount) return "pendente";
  let mediaId: string;
  try {
    mediaId = await d.ig.publicar(token, p.igUserId!, containerId);
  } catch (e) {
    if (e instanceof ErroIg && e.tokenInvalido) await marcarTokenInvalido(p.contaId, e.message);
    await d.esperar(ESPERA_ANTES_DE_CONFERIR_MS);
    return reconciliar(p.id, d);
  }
  try {
    return await registrarPublicada(p, token, mediaId, d);
  } catch (e) {
    // O post saiu; só a gravação falhou. Marcar para conferir impede qualquer republicação.
    await falharPublicacao(p.id, `o post saiu (${mediaId}), mas não consegui gravar: ${mensagem(e)}; conferir no Instagram`, { conferir: true })
      .catch(() => undefined);
    return "falhou";
  }
}

export async function executarPublicacao(id: string, d: DepsPublicacao): Promise<FimPublicacao> {
  const p = await carregar(id);
  if (!p || p.estado !== "publicando") return "pendente";
  if (!p.igUserId) return falharPublicacao(id, "a conta não tem o ID do Instagram configurado");
  let token: string | null;
  try {
    token = await d.lerToken(p.contaId);
  } catch (e) {
    return falharPublicacao(id, `erro ao ler o token: ${mensagem(e)}`);
  }
  if (!token) return falharPublicacao(id, "o token do Instagram não está no servidor (importar-token)");
  let containerId: string;
  let pronto: "FINISHED" | "PUBLISHED";
  try {
    let criado = p.igContainerId;
    if (!criado) {
      const midias = await prepararMidias(id, d.agora(), d.converter);
      if (p.formato === "carrossel") {
        const filhos: string[] = [];
        for (const m of midias) {
          filhos.push(await d.ig.criarImagemCarrossel(token, p.igUserId, m.url));
          await renovarPublicacao(p, d.agora());
        }
        const prazoFilhos = d.agora().getTime() + ESPERA_FILHO_MS;
        for (const f of filhos) await esperarPronto(p, token, f, ESPERA_FILHO_MS, d, prazoFilhos);
        criado = await d.ig.criarCarrossel(token, p.igUserId, filhos, p.legenda);
      } else {
        criado = await d.ig.criarReel(token, p.igUserId, midias[0]!.url, p.legenda);
      }
      // Antes de esperar e publicar: numa queda, a reconciliação pergunta à Meta por este contêiner.
      const r = await pool.query(`UPDATE peca SET ig_container_id = $2, atualizado_em = now() WHERE id = $1 AND ${DONO} $3`, [
        id, criado, p.iniciadaEm,
      ]);
      if (!r.rowCount) throw new PerdeuPosse(id);
      p.igContainerId = criado;
    }
    containerId = criado;
    pronto = await esperarPronto(p, token, containerId, p.formato === "reel" ? ESPERA_REEL_MS : ESPERA_CARROSSEL_MS, d);
  } catch (e) {
    // Tudo aqui é antes do media_publish: nada foi publicado.
    if (e instanceof PerdeuPosse) return "pendente";
    if (e instanceof ErroIg && e.tokenInvalido) await marcarTokenInvalido(p.contaId, e.message);
    if (e instanceof ErroIg || e instanceof ErroEspera) return falharPublicacao(id, e.message);
    return falharPublicacao(id, `erro interno ao publicar: ${mensagem(e)}`);
  }
  try {
    if (pronto === "PUBLISHED") return await reconciliar(id, d);
    return await publicarContainer(p, token, containerId, d);
  } catch (e) {
    // Daqui em diante o media_publish pode ter sido chamado: nunca falha simples (o "publicar agora" republicaria).
    if (e instanceof PerdeuPosse) return "pendente";
    try {
      return await falharPublicacao(id, `erro depois de chamar a publicação (${mensagem(e)}): conferir no Instagram`, { conferir: true });
    } catch {
      // Banco fora: a peça fica 'publicando' e a recuperação reconcilia quando o lease vencer.
      return "falhou";
    }
  }
}

// Para comparar legendas: o Instagram pode devolver com CRLF, espaços nas pontas ou espaços repetidos.
const normalizarLegenda = (t: string | null): string => (t ?? "").replace(/\r\n?/g, "\n").replace(/\s+/g, " ").trim();

// Posts da conta criados depois do início desta publicação (1 min de folga para diferença de relógio).
// Data ilegível conta como "depois": na dúvida, há post novo.
async function postsDepoisDoInicio(p: PecaPub, token: string, d: DepsPublicacao): Promise<MidiaRecente[]> {
  const desde = (p.iniciadaEm ?? p.alvo).getTime() - 60_000;
  return (await d.ig.midiasRecentes(token, p.igUserId!)).filter((m) => {
    const t = lerDataIg(m.timestamp);
    return Number.isNaN(t) || t >= desde;
  });
}

export async function reconciliar(id: string, d: DepsPublicacao): Promise<FimPublicacao> {
  const p = await carregar(id);
  if (!p || p.estado !== "publicando") return "pendente";
  const agora = d.agora();
  if (!p.igContainerId) {
    // Morreu antes de criar o contêiner que publica: nada saiu (filhos soltos expiram sozinhos na Meta).
    const atraso = atrasoMs(p.alvo, agora);
    if (passouDoLimite(atraso)) return falharPublicacao(id, msgAtraso(atraso));
    // `ig_container_id IS NULL` na própria escrita: se outra execução (mesmo carimbo) gravou o contêiner entre a
    // leitura e aqui, voltar para 'programada' geraria um segundo contêiner (dois posts). Aí não mexe: a
    // próxima recuperação reconcilia o contêiner gravado.
    await comTransacao(async (c) => {
      const r = await c.query(
        `UPDATE peca SET estado = 'programada', publicando_ate = NULL, atualizado_em = now()
          WHERE id = $1 AND ${DONO} $2 AND ig_container_id IS NULL`,
        [id, p.iniciadaEm],
      );
      if (r.rowCount) {
        await registrarEvento(
          { nivel: "aviso", tipo: "publicacao_retomada", contaId: p.contaId, pecaId: id, mensagem: `${p.chave}: a publicação parou antes de criar o post; tenta de novo no próximo minuto` },
          c,
        );
      }
    });
    return "pendente";
  }
  let token: string | null;
  try {
    token = await d.lerToken(p.contaId);
  } catch (e) {
    return falharPublicacao(id, `não deu para ler o token (${mensagem(e)}): conferir no Instagram`, { conferir: true });
  }
  if (!token || !p.igUserId) {
    return falharPublicacao(id, "não deu para conferir se o post saiu (sem token no servidor): conferir no Instagram", { conferir: true });
  }
  // Já houve chamada de media_publish: qualquer saída sem publicar pode esconder um post que saiu.
  const jaChamou = p.tentativas > 0;
  try {
    const st = await d.ig.statusContainer(token, p.igContainerId);
    if (st.status === "PUBLISHED") {
      // Pela legenda: um post feito à mão na mesma janela não é confundido com este.
      const legenda = normalizarLegenda(p.legenda);
      const candidatos = (await postsDepoisDoInicio(p, token, d).catch(() => [])).filter((m) => normalizarLegenda(m.caption) === legenda);
      const mediaId = candidatos.length === 1 ? candidatos[0]!.id : null;
      if (!mediaId) {
        await registrarEvento({
          nivel: "aviso", tipo: "publicacao_sem_link", contaId: p.contaId, pecaId: id,
          mensagem: `${p.chave}: a Meta confirma que o post saiu, mas não identifiquei qual; o link fica vazio`,
        });
      }
      return await registrarPublicada(p, token, mediaId, d);
    }
    if (st.status === "ERROR" || st.status === "EXPIRED") {
      return falharPublicacao(id, `a Meta recusou a mídia (${st.status}${st.detalhe ? `: ${st.detalhe}` : ""})`, { conferir: jaChamou });
    }
    // FINISHED ou IN_PROGRESS: a Meta diz que não publicou. Antes de publicar de novo, a conta e a vaga
    // precisam ainda permitir (a reivindicação conferiu isso há minutos ou horas; o modo pode ter mudado).
    const cand = await carregarCandidata(id);
    const motivo = cand ? motivoParaNaoPublicar(cand, d.agora()) : null;
    if (motivo) return falharPublicacao(id, motivo.texto, { conferir: jaChamou, nivel: motivo.nivel });
    // Duas travas antes de publicar de novo.
    if (p.tentativas >= PUBLICAR_MAX_TENTATIVAS) {
      return falharPublicacao(id, `a Meta não confirmou a publicação depois de ${PUBLICAR_MAX_TENTATIVAS} tentativas: conferir no Instagram`, { conferir: true });
    }
    if (jaChamou && (await postsDepoisDoInicio(p, token, d)).length > 0) {
      return falharPublicacao(id, "há post novo na conta depois do início desta publicação e a Meta não confirma que é este: conferir no Instagram", { conferir: true });
    }
    if (st.status === "IN_PROGRESS") {
      const r = await esperarPronto(p, token, p.igContainerId, p.formato === "reel" ? ESPERA_REEL_MS : ESPERA_CARROSSEL_MS, d);
      if (r === "PUBLISHED") return await reconciliar(id, d);
    }
    return await publicarContainer(p, token, p.igContainerId, d);
  } catch (e) {
    if (e instanceof PerdeuPosse) return "pendente";
    if (e instanceof ErroEspera) return falharPublicacao(id, e.message, { conferir: jaChamou });
    if (e instanceof ErroIg && e.tokenInvalido) await marcarTokenInvalido(p.contaId, e.message);
    return falharPublicacao(id, `não deu para saber se o post saiu (${mensagem(e)}): conferir no Instagram`, { conferir: true });
  }
}

// Peças em 'publicando' com lease vencido (o processo morreu). Reivindica renovando o lease, para dois ticks não pegarem a mesma.
// Não muda publicacao_iniciada_em: a recuperação continua a mesma execução (o mesmo contêiner).
export async function reivindicarRecuperacoes(agora: Date): Promise<string[]> {
  const r = await pool.query<{ id: string }>(
    `UPDATE peca SET publicando_ate = $1::timestamptz + make_interval(mins => $2::int), atualizado_em = now()
      WHERE estado = 'publicando' AND publicando_ate <= $1
        AND NOT EXISTS (SELECT 1 FROM ocorrencia o JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
                         WHERE o.id = peca.ocorrencia_id AND c.plataforma = 'tiktok')
      RETURNING id`,
    [agora, LEASE_PUBLICACAO_MIN],
  );
  return r.rows.map((x) => x.id);
}
