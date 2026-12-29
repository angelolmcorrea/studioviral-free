export const YT_TITULO_MAX = 100;
export const YT_DESCRICAO_MAX = 5000;
export const YT_PARTE_BYTES = 8 * 1024 * 1024; // múltiplo de 256 KiB, exigência do upload resumable
export const YT_CUSTO_UPLOAD = 1600; // unidades de cota por videos.insert
export const YT_LEASE_MIN = 30;
export const YT_RENOVAR_ANTES_MS = 5 * 60_000; // renova o access token (1 h) quando faltam 5 min
export const YT_TENTATIVAS_MAX = 5; // retomadas de uma sessão interrompida antes de virar conferir_a_mao
export const YT_METRICAS_INTERVALO_H = 6; // cada vídeo é lido no máximo a cada 6 h
export const YT_METRICAS_JANELA_DIAS = 60; // vídeos publicados há mais que isso deixam de ser lidos
export const YT_METRICAS_LOTE = 50; // ids por chamada de videos.list
export const YT_CUSTO_LISTA = 1; // unidades de cota de uma chamada de videos.list

export type PrivacidadeYoutube = "private" | "unlisted" | "public";

// Corta em unidades UTF-16 sem deixar um high surrogate solto no fim (emoji partido).
function cortar(t: string, max: number): string {
  const c = t.slice(0, max);
  const u = c.charCodeAt(c.length - 1);
  return u >= 0xd800 && u <= 0xdbff ? c.slice(0, -1) : c;
}

const SEM_ANGULOS = (t: string): string => t.replace(/[<>]/g, "");

// O YouTube recusa < e > em título e descrição.
export function tituloDaLegenda(legenda: string): string {
  const linha = legenda.split("\n").map((l) => SEM_ANGULOS(l).trim()).find((l) => l.length > 0);
  if (!linha) return "Reel";
  return linha.length <= YT_TITULO_MAX ? linha : `${cortar(linha, YT_TITULO_MAX - 1)}…`;
}

export function descricaoDaLegenda(legenda: string): string {
  const fim = "\n\n#Shorts";
  const corpo = cortar(SEM_ANGULOS(legenda).trim(), YT_DESCRICAO_MAX - fim.length);
  return `${corpo}${fim}`;
}

export interface Parte { inicio: number; fim: number } // fim inclusivo, como no Content-Range

export function proximaParte(recebidos: number, total: number, parte: number = YT_PARTE_BYTES): Parte {
  return { inicio: recebidos, fim: Math.min(recebidos + parte, total) - 1 };
}

// A Google zera a cota à meia-noite do Pacífico.
export function diaPacifico(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d);
}
