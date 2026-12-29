// Regras do perfil da conta (parte 1 do caminho C). Puro: sem banco, sem disco.
import { erroHttp } from "./erros.js";

// Fontes com arquivo no worker (apps/worker/motor). Cópia em apps/worker/src/motor/fontes.ts; o teste de lá reprova divergência.
export const FONTES_PERMITIDAS = ["Archivo", "Montserrat", "Oswald", "Playfair Display", "Fredoka", "Bebas Neue"] as const;
export type Fonte = (typeof FONTES_PERMITIDAS)[number];

export const FICHA_CAMPOS = ["publico", "tom", "proibido", "cta", "idioma"] as const;
export type CampoFicha = (typeof FICHA_CAMPOS)[number];
export type Ficha = Record<CampoFicha, string> & { assinatura?: string };
export const ASSINATURA_MAX = 60;
export const FICHA_MAX = 2000;

export interface Identidade {
  corFundo: string; corTexto: string; corDestaque: string; corDestaque2: string; corNeutro: string;
  fonteTitulo: Fonte; fonteCorpo: Fonte;
}
const CORES = ["corFundo", "corTexto", "corDestaque", "corDestaque2", "corNeutro"] as const;

export const DOC_TITULO_MAX = 120;
export const DOC_MAX_BYTES = 64 * 1024;
export const DOCS_TOTAL_MAX_BYTES = 256 * 1024;
export const ASSET_MAX_BYTES = 5 * 1024 * 1024;
export const FUNDOS_MAX = 60;
export type TipoAsset = "logo" | "avatar" | "fundo";
export type TipoImagem = "png" | "jpeg" | "webp";
export const MIME_POR_TIPO: Record<TipoImagem, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

const HEX = /^#[0-9a-f]{6}$/;

function luminancia(hex: string): number {
  const canal = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal(1) + 0.7152 * canal(3) + 0.0722 * canal(5);
}

// Razão de contraste WCAG 2.x, de 1 a 21.
export function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a.toLowerCase()), luminancia(b.toLowerCase())];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function lerIdentidade(b: unknown): Identidade {
  const o = (b ?? {}) as Record<string, unknown>;
  const cor = {} as Record<(typeof CORES)[number], string>;
  for (const k of CORES) {
    const v = typeof o[k] === "string" ? (o[k] as string).toLowerCase() : "";
    if (!HEX.test(v)) throw erroHttp(422, `${k} deve ser uma cor #rrggbb`);
    cor[k] = v;
  }
  for (const k of ["fonteTitulo", "fonteCorpo"] as const) {
    if (!FONTES_PERMITIDAS.includes(o[k] as Fonte)) throw erroHttp(422, `${k} deve ser uma de: ${FONTES_PERMITIDAS.join(", ")}`);
  }
  const pares: Array<[string, string, number, string]> = [
    [cor.corTexto, cor.corFundo, 4.5, "texto sobre o fundo"],
    [cor.corDestaque, cor.corFundo, 3, "destaque sobre o fundo"],
    [cor.corDestaque2, cor.corFundo, 3, "destaque 2 sobre o fundo"],
    [cor.corNeutro, cor.corFundo, 3, "neutro sobre o fundo"], // texto de apoio: título secundário e numeração dos modelos
  ];
  for (const [a, f, min, nome] of pares) {
    const r = contraste(a, f);
    if (r < min) throw erroHttp(422, `contraste de ${nome} é ${r.toFixed(2)}:1, mínimo ${min}:1`);
  }
  return { ...cor, fonteTitulo: o.fonteTitulo as Fonte, fonteCorpo: o.fonteCorpo as Fonte };
}

export function lerFicha(b: unknown): Ficha {
  const o = (b ?? {}) as Record<string, unknown>;
  const f = {} as Ficha;
  for (const k of FICHA_CAMPOS) {
    const v = typeof o[k] === "string" ? (o[k] as string).trim() : "";
    if (!v || v.length > FICHA_MAX) throw erroHttp(422, `${k} é obrigatório, até ${FICHA_MAX} caracteres`);
    f[k] = v;
  }
  const a = typeof o.assinatura === "string" ? o.assinatura.trim() : "";
  if (a.length > ASSINATURA_MAX) throw erroHttp(422, `assinatura tem até ${ASSINATURA_MAX} caracteres`);
  if (a) f.assinatura = a;
  return f;
}

// Tipo pelos bytes mágicos; a extensão e o content-type não decidem.
export function tipoDaImagem(b: Buffer): TipoImagem | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}
