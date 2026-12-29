import { somarDias } from "./datas.js";
import type { Dia } from "./tipos.js";

export interface Ponto { x: number; y: number }

// Um valor por dia de `de` a `ate` (inclusive); null no dia sem dado.
export function serieDoPeriodo(de: string, ate: string, dias: Dia[], campo: "alcance" | "views"): (number | null)[] {
  const porDia = new Map(dias.map((d) => [d.dia, d[campo]]));
  const out: (number | null)[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) out.push(porDia.get(d) ?? null);
  return out;
}

// Topo do eixo: o menor 1, 2 ou 5 × 10^k que cobre o maior valor (nunca menos que 1).
export function maximoArredondado(valores: (number | null)[]): number {
  const max = Math.max(0, ...valores.filter((v): v is number => v !== null));
  if (max <= 1) return 1;
  const pot = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * pot >= max) return m * pot;
  return 10 * pot;
}

export function pontos(valores: (number | null)[], largura: number, altura: number, max: number): (Ponto | null)[] {
  const n = valores.length;
  return valores.map((v, i) => {
    if (v === null) return null;
    const x = n === 1 ? largura / 2 : (i * largura) / (n - 1);
    return { x, y: altura - (v / max) * altura };
  });
}

export function trechos(pts: (Ponto | null)[]): Ponto[][] {
  const out: Ponto[][] = [];
  let atual: Ponto[] = [];
  for (const p of pts) {
    if (p) atual.push(p);
    else if (atual.length) {
      out.push(atual);
      atual = [];
    }
  }
  if (atual.length) out.push(atual);
  return out;
}

const n2 = (v: number): string => String(Number(v.toFixed(2)));
const par = (p: Ponto): string => `${n2(p.x)},${n2(p.y)}`;

// Curva suave que passa por todos os pontos (Catmull-Rom convertido em Bézier cúbica).
export function caminhoSuave(t: Ponto[]): string {
  if (t.length === 0) return "";
  let d = `M${par(t[0]!)}`;
  for (let i = 0; i < t.length - 1; i++) {
    const p0 = t[i - 1] ?? t[i]!, p1 = t[i]!, p2 = t[i + 1]!, p3 = t[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${par(c1)} ${par(c2)} ${par(p2)}`;
  }
  return d;
}

export function caminhoArea(t: Ponto[], base: number): string {
  if (t.length === 0) return "";
  const ultimo = t[t.length - 1]!, primeiro = t[0]!;
  return `${caminhoSuave(t)} L${n2(ultimo.x)},${n2(base)} L${n2(primeiro.x)},${n2(base)} Z`;
}
