import type { Conta, EstadoOcorrencia, Metrica, Resumo } from "./tipos.js";

export type Acao = "vetar" | "publicarAgora" | "reprogramar" | "gerarDeNovo" | "conferido";

// Decisão de 11/11: só arrastam a vaga (sem peça) e a peça programada. O resto vira ação na tela Peça.
// A programada só arrasta se a conta publica e a peça não pede conferência (a API recusa reprogramar nesses casos).
export function podeArrastar(i: { estado: EstadoOcorrencia; pecaId: string | null; conferirAMao: boolean }, c: Conta): boolean {
  if (i.estado === "vaga" && i.pecaId === null) return true;
  return i.estado === "programada" && publica(c) && !i.conferirAMao;
}

// `hoje` = dia de SP (AAAA-MM-DD). A API ainda recusa horário perto demais; aqui só barra o passado.
export function podeSoltarEm(dia: string, hoje: string): boolean {
  return dia >= hoje;
}

// Conta TikTok não usa o token da Meta (a API também não o exige; o estado do TikTok é conferido na publicação).
const publica = (c: Conta): boolean =>
  c.ativa && (c.modo === "direto" || c.modo === "veto") && (c.plataforma === "tiktok" || c.tokenEstado === "ok");
const gera = (c: Conta): boolean => c.ativa && c.modo !== "desligado";

// Folga mínima até o horário para gerar de novo (espelha apps/api/src/relogio/regras.ts).
export const GERAR_DE_NOVO_MIN = 45;
export const GERAR_DE_NOVO_MIN_ENSAIO = 30;

// Verdadeiro quando o horário da ocorrência já não dá tempo: a tela pede um horário novo antes de gerar.
export function gerarPedeHorario(horarioOcorrenciaIso: string, c: Conta, agora: Date): boolean {
  const folga = c.modo === "ensaio" ? GERAR_DE_NOVO_MIN_ENSAIO : GERAR_DE_NOVO_MIN;
  return new Date(horarioOcorrenciaIso).getTime() < agora.getTime() + folga * 60_000;
}

// Espelha apps/api/src/db/acoes-peca.ts e vetarPeca (db/painel.ts).
// Peça de vídeo importado: gerar de novo apagaria o vídeo enviado (a API recusa com 409).
const importada = (post: unknown): boolean =>
  typeof post === "object" && post !== null && (post as { importado?: unknown }).importado === true;

export function acoesDaPeca(p: { estado: EstadoOcorrencia; conferirAMao: boolean; post?: unknown }, c: Conta): Acao[] {
  const a: Acao[] = [];
  if (p.estado === "programada") a.push("vetar");
  if (["ensaio", "programada", "vetada", "falhou"].includes(p.estado) && !p.conferirAMao && publica(c)) a.push("publicarAgora", "reprogramar");
  if (!["publicada", "publicando"].includes(p.estado) && !p.conferirAMao && gera(c) && !importada(p.post)) a.push("gerarDeNovo");
  if (p.conferirAMao && p.estado !== "publicando") a.push("conferido");
  return a;
}

// Ocorrência sem peça cuja geração falhou: a tela Peça não existe para ela, então a ação fica no painel lateral.
export function acoesSemPeca(i: { estado: EstadoOcorrencia; pecaId: string | null }, c: Conta): Acao[] {
  return i.estado === "falhou" && i.pecaId === null && gera(c) ? ["gerarDeNovo"] : [];
}

// Vaga que ainda não virou pedido em execução nem peça: dá para editar tema, formato (só avulsa) e horário.
// "gerando" fica de fora (a API também recusa com 409 enquanto o worker está com ela).
export function podeEditarPedido(i: { estado: EstadoOcorrencia; pecaId: string | null }, c: Conta): boolean {
  return i.estado === "vaga" && i.pecaId === null && gera(c);
}

// Descartar apaga a peça (se houver) e tira a ocorrência do cronograma (inclusive uma já "pulada"). Só antes de publicar: a API também recusa
// peça publicada, em publicação, a conferir no Instagram e pedido em execução ("gerando").
export function podeDescartar(i: { estado: EstadoOcorrencia; pecaId: string | null; conferirAMao: boolean }): boolean {
  if (i.conferirAMao) return false;
  if (i.pecaId === null) return i.estado === "vaga" || i.estado === "falhou" || i.estado === "pulada";
  return ["ensaio", "programada", "vetada", "falhou"].includes(i.estado);
}

// Link do post no Instagram, só para peça publicada e só se for do Instagram (o link vem do banco; não confia no esquema).
export function linkDoPost(i: { estado: EstadoOcorrencia; permalink?: string | null }): string | null {
  return i.estado === "publicada" && i.permalink?.startsWith("https://www.instagram.com/") ? i.permalink : null;
}

// Texto do item no cronograma: título da peça pronta, senão o tema pedido (avulsa ou vaga da grade editada), senão o pilar do slot.
export function rotuloDoItem(i: { titulo: string | null; briefing?: string | null; avulsa?: boolean; slot: { pilar: string } }): string {
  return i.titulo ?? i.briefing ?? (i.avulsa ? "Peça avulsa" : i.slot.pilar);
}

// Variação contra o período anterior; null quando a comparação engana (cobertura diferente, base zero, sem dado).
export function variacao(r: Resumo, m: Metrica): number | null {
  const atual = r.periodo.totais[m];
  const antes = r.anterior.totais[m];
  const cobAtual = r.periodo.totais.diasComDado[m];
  const cobAntes = r.anterior.totais.diasComDado[m];
  if (atual === null || antes === null || cobAtual === 0 || cobAtual !== cobAntes || antes === 0) return null;
  return (atual - antes) / antes;
}

export interface Fonte { afirmacao: string; url: string; veiculo: string | null; data: string | null }

// `post` vem do post.json da geração; formato não garantido, então lê com cuidado.
export function lerFontes(post: unknown): Fonte[] {
  const lista = (post as { fontes?: unknown } | null)?.fontes;
  if (!Array.isArray(lista)) return [];
  const out: Fonte[] = [];
  for (const f of lista) {
    if (!f || typeof f !== "object") continue;
    const o = f as Record<string, unknown>;
    if (typeof o.url !== "string" || !o.url.startsWith("https://")) continue;
    out.push({
      afirmacao: typeof o.afirmacao === "string" ? o.afirmacao : "",
      url: o.url,
      veiculo: typeof o.veiculo === "string" ? o.veiculo : null,
      data: typeof o.data === "string" ? o.data : null,
    });
  }
  return out;
}

export const ROTULO_ESTADO: Record<EstadoOcorrencia, string> = {
  vaga: "Vaga", gerando: "Gerando", ensaio: "Ensaio", programada: "Programado", publicando: "Publicando",
  publicada: "Publicado", falhou: "Falhou", vetada: "Vetado", pulada: "Pulado", perdida: "Perdido",
};

// Cor do estado (sempre com o texto ao lado).
export const COR_ESTADO: Record<EstadoOcorrencia, string> = {
  vaga: "#656B74", gerando: "#00A3C4", ensaio: "#B26800", programada: "var(--color-tinta)", publicando: "var(--color-tinta)",
  publicada: "#15924F", falhou: "#C93C34", vetada: "#656B74", pulada: "#656B74", perdida: "#C93C34",
};
