import { executarColetaConta, executarColetaPosts, reivindicarColetas } from "../metricas/coleta.js";
import { materializarOcorrencias } from "../agenda/ocorrencias.js";
import { pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { config } from "../config.js";
import { criarAvisoNtfy, enviarAvisos, type Avisar } from "../avisos/ntfy.js";
import { depsPadrao, type DepsPublicacao } from "../publicacao/deps.js";
import { limparLinksVencidos } from "../publicacao/midia-publica.js";
import { executarPublicacao, reconciliar, reivindicarRecuperacoes } from "../publicacao/publicar.js";
import { reivindicarPublicacoes } from "../publicacao/reivindicar.js";
import { criarClienteTikTok } from "../tiktok/cliente.js";
import { executarTiktok, reconciliarTiktok, reivindicarRecuperacoesTiktok, reivindicarTiktok, type DepsTikTok } from "../tiktok/publicar.js";
import { criarClienteYoutube } from "../youtube/cliente.js";
import { executarYoutube, reconciliarYoutube, reivindicarRecuperacoesYoutube, reivindicarYoutube, type DepsYoutube } from "../youtube/publicar.js";
import { coletarMetricasYoutube, reivindicarMetricasYoutube } from "../youtube/metricas.js";
import { lerTokensTikTok } from "../tiktok/tokens.js";
import { renovarTokensTikTok } from "../tiktok/token.js";
import { avisarTokens, renovarTokens } from "../publicacao/token.js";
import { avisarPedidosParados, avisarPerdidas } from "./avisos.js";
import { criarPedidosDeGeracao, expirarPedidos } from "./pedidos.js";

export interface DepsTick extends DepsPublicacao {
  avisar: Avisar | null;
  // Envio ao TikTok. Ausente = os passos do TikTok não rodam (testes antigos seguem iguais).
  tiktok?: DepsTikTok;
  // Envio ao YouTube. Ausente = os passos do YouTube não rodam.
  youtube?: DepsYoutube;
  // Roda a publicação fora da volta: a espera do reel (até 10 min) não pode travar o relógio.
  despachar: (tarefa: () => Promise<unknown>) => void;
  // Verdadeiro depois do SIGTERM: não reivindica trabalho novo (a peça segue programada para o próximo processo).
  pausado?: () => boolean;
}

export function depsPadraoTick(): DepsTick {
  return {
    ...depsPadrao(),
    avisar: config.ntfyUrl ? criarAvisoNtfy(config.ntfyUrl) : null,
    tiktok: {
      tiktok: criarClienteTikTok({ clientKey: config.tiktokClientKey, clientSecret: config.tiktokClientSecret, redirectUri: config.tiktokRedirectUri }),
      lerToken: async (id) => (await lerTokensTikTok(id))?.accessToken ?? null,
      esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
      agora: () => new Date(),
    },
    youtube: {
      youtube: criarClienteYoutube({ clientId: config.youtubeClientId, clientSecret: config.youtubeClientSecret, redirectUri: config.youtubeRedirectUri }),
      agora: () => new Date(),
    },
    despachar: (t) => {
      void t().catch((e: unknown) => console.error("tarefa despachada:", e));
    },
  };
}

let padrao: DepsTick | null = null;

export interface ResultadoTick {
  ocorrencias: number; pedidosCriados: number; devolvidos: number; falhos: number;
  publicacoes: number; recuperadas: number; tokensRenovados: number; coletas: number; avisos: number; notificados: number;
  // Quantos passos desta volta estouraram e caíram no valor padrão (a saúde do relógio usa isto).
  passosFalhos: number;
}

// Roda um passo isolado: se estourar, as demais etapas da volta seguem (claim, recuperação, avisos de celular).
// O evento de falha é registrado no máximo uma vez por hora por passo, para a falha persistente não lotar o painel.
async function passo<T>(nome: string, fn: () => Promise<T>, padrao: T, falhas?: { n: number }): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (falhas) falhas.n++;
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`relógio: passo ${nome} falhou:`, e);
    await registrarFalhaDePasso(nome, msg).catch(() => {});
    return padrao;
  }
}

async function registrarFalhaDePasso(nome: string, msg: string): Promise<void> {
  const r = await pool.query(
    `SELECT 1 FROM evento WHERE tipo = 'relogio_passo_falhou' AND mensagem LIKE $1 AND em > now() - interval '60 minutes' LIMIT 1`,
    [`Passo ${nome} %`],
  );
  if (r.rowCount) return;
  await registrarEvento({ nivel: "erro", tipo: "relogio_passo_falhou", mensagem: `Passo ${nome} do relógio falhou: ${msg}` });
}

// Uma volta do relógio. Função de `agora` para ser testável sem esperar o tempo passar.
export async function tick(agora: Date, d?: DepsTick): Promise<ResultadoTick> {
  const deps = d ?? (padrao ??= depsPadraoTick());
  const falhas = { n: 0 };
  const p = <T>(nome: string, fn: () => Promise<T>, def: T): Promise<T> => passo(nome, fn, def, falhas);
  const ocorrencias = await p("ocorrencias", () => materializarOcorrencias(agora), 0);
  const pedidosCriados = await p("pedidos", () => criarPedidosDeGeracao(agora), 0);
  const { devolvidos, falhos } = await p("expiracao", () => expirarPedidos(agora), { devolvidos: 0, falhos: 0 });

  // Lido antes de CADA passo que reivindica: um SIGTERM no meio da volta já para os passos seguintes.
  const pausado = (): boolean => deps.pausado?.() ?? false;
  const publicar = pausado() ? [] : await p("publicacao", () => reivindicarPublicacoes(agora), [] as string[]);
  for (const id of publicar) deps.despachar(() => executarPublicacao(id, deps));
  const retomar = pausado() ? [] : await p("recuperacao", () => reivindicarRecuperacoes(agora), [] as string[]);
  for (const id of retomar) deps.despachar(() => reconciliar(id, deps));

  // TikTok: três passos isolados (um que quebra não derruba o Instagram nem os outros).
  const tt = deps.tiktok;
  if (tt) {
    const ttEnviar = pausado() ? [] : await p("tiktok", () => reivindicarTiktok(agora), [] as string[]);
    for (const id of ttEnviar) deps.despachar(() => executarTiktok(id, tt));
    const ttRetomar = pausado() ? [] : await p("tiktok-recuperacao", () => reivindicarRecuperacoesTiktok(agora), [] as string[]);
    for (const id of ttRetomar) deps.despachar(() => reconciliarTiktok(id, tt));
    await p("tiktok-renovacao", () => renovarTokensTikTok(agora, tt), 0);
  }

  // YouTube: dois passos isolados (um que quebra não derruba Instagram, TikTok nem o outro passo).
  const yt = deps.youtube;
  if (yt) {
    const ytEnviar = pausado() ? [] : await p("youtube", () => reivindicarYoutube(agora), [] as string[]);
    for (const id of ytEnviar) deps.despachar(() => executarYoutube(id, yt));
    const ytRetomar = pausado() ? [] : await p("youtube-recuperacao", () => reivindicarRecuperacoesYoutube(agora), [] as string[]);
    for (const id of ytRetomar) deps.despachar(() => reconciliarYoutube(id, yt));
    const ytMetricas = pausado() ? [] : await p("youtube-metricas", () => reivindicarMetricasYoutube(agora), [] as Awaited<ReturnType<typeof reivindicarMetricasYoutube>>);
    for (const g of ytMetricas) deps.despachar(() => coletarMetricasYoutube(g, yt));
  }

  const tokensRenovados = await p("renovacao", () => renovarTokens(agora, deps), 0);
  // Coleta fora da volta: dezenas de chamadas à Meta não podem atrasar a publicação do minuto seguinte.
  const coletas = pausado() ? { conta: [], posts: [] } : await p("metricas", () => reivindicarColetas(agora), { conta: [], posts: [] });
  for (const id of coletas.conta) deps.despachar(() => executarColetaConta(id, agora, deps));
  for (const id of coletas.posts) deps.despachar(() => executarColetaPosts(id, agora, deps));
  const avisos =
    (await p("avisos-perdidas", () => avisarPerdidas(agora), 0)) +
    (await p("avisos-pedidos", () => avisarPedidosParados(agora), 0)) +
    (await p("avisos-tokens", () => avisarTokens(agora), 0));
  await p("limpeza", () => limparLinksVencidos(agora), undefined);
  // Por último: os erros desta volta (inclusive falhas de passo) já saem nela.
  const notificados = await p("notificacao", () => enviarAvisos(agora, deps.avisar), 0);
  return {
    ocorrencias, pedidosCriados, devolvidos, falhos,
    publicacoes: publicar.length, recuperadas: retomar.length, tokensRenovados,
    coletas: coletas.conta.length + coletas.posts.length, avisos, notificados,
    passosFalhos: falhas.n,
  };
}
