import type { IdentidadeConta } from "./tipos";

// Espelho de apps/api/src/lib/perfil-regras.ts (a API é quem decide; isto só antecipa no formulário).
export const FONTES = ["Archivo", "Montserrat", "Oswald", "Playfair Display", "Fredoka", "Bebas Neue"] as const;
export const FICHA_MAX = 2000;
export const ASSINATURA_MAX = 60;
export const DOC_MAX_BYTES = 64 * 1024;
export const ASSET_MAX_BYTES = 5 * 1024 * 1024;
const HEX = /^#[0-9a-fA-F]{6}$/;

function lum(hex: string): number {
  const c = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(1) + 0.7152 * c(3) + 0.0722 * c(5);
}
export function contraste(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export interface ParContraste { nome: string; razao: number; minimo: number; ok: boolean }
export function avaliarContraste(i: IdentidadeConta): ParContraste[] {
  const pares: Array<[string, string, number]> = [
    ["Texto sobre o fundo", i.corTexto, 4.5], ["Destaque sobre o fundo", i.corDestaque, 3], ["Destaque 2 sobre o fundo", i.corDestaque2, 3],
    ["Neutro (texto de apoio) sobre o fundo", i.corNeutro, 3],
  ];
  return pares.map(([nome, cor, minimo]) => {
    if (!HEX.test(cor) || !HEX.test(i.corFundo)) return { nome, razao: 0, minimo, ok: false };
    const razao = contraste(cor, i.corFundo);
    return { nome, razao, minimo, ok: razao >= minimo };
  });
}

export const rotuloFaltando = (f: string[]): string => (f.length ? `Falta: ${f.join(", ")}` : "");

export function tamanhoLegivel(b: number): string {
  const fmt = (n: number) => n.toFixed(1).replace(".", ",");
  return b >= 1024 * 1024 ? `${fmt(b / 1024 / 1024)} MB` : `${fmt(b / 1024)} KB`;
}
