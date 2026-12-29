export const TIKTOK_LEGENDA_MAX = 2200;
export const TIKTOK_PARTE_BYTES = 10 * 1024 * 1024;
export const TIKTOK_LEASE_MIN = 20; // maior que a espera do processamento
export const TIKTOK_ESPERA_MS = 600_000; // até 10 min esperando PUBLISH_COMPLETE
export const TIKTOK_INTERVALO_MS = 5_000;
export const TIKTOK_RENOVAR_ANTES_H = 6; // renova o access token (24 h) quando faltam 6 h
export const TIKTOK_RETENTAR_MIN = 60;

export type PrivacidadeTikTok = "SELF_ONLY" | "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR";

export interface Parte { inicio: number; fim: number } // fim inclusivo, como no Content-Range

// total_chunk_count = floor(tamanho / parte); a última parte leva o resto. Vídeo menor que uma parte: parte única.
export function planejarPartes(tamanho: number, parte: number = TIKTOK_PARTE_BYTES): { tamanhoParte: number; partes: Parte[] } {
  if (tamanho <= parte) return { tamanhoParte: tamanho, partes: [{ inicio: 0, fim: tamanho - 1 }] };
  const n = Math.floor(tamanho / parte);
  const partes: Parte[] = [];
  for (let i = 0; i < n; i++) partes.push({ inicio: i * parte, fim: i === n - 1 ? tamanho - 1 : (i + 1) * parte - 1 });
  return { tamanhoParte: parte, partes };
}

export function cortarLegenda(legenda: string): string {
  return legenda.length <= TIKTOK_LEGENDA_MAX ? legenda : `${legenda.slice(0, TIKTOK_LEGENDA_MAX - 1)}…`;
}

export function escolherPrivacidade(desejada: string, permitidas: readonly string[]): string | null {
  return permitidas.includes(desejada) ? desejada : null;
}
