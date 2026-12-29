import { GERAR_DE_NOVO_MIN, GERAR_DE_NOVO_MIN_ENSAIO } from "./regras.js";
import type { Conta } from "./tipos.js";

const PASSO_MS = 5 * 60_000;

// Sugestão para "gerar de novo" com horário novo: agora + folga + 5 min, arredondado para cima ao próximo múltiplo de 5 min.
export function horarioSugerido(c: Conta, agora: Date): Date {
  const folga = c.modo === "ensaio" ? GERAR_DE_NOVO_MIN_ENSAIO : GERAR_DE_NOVO_MIN;
  return arredondar(agora.getTime() + (folga + 5) * 60_000);
}

export function arredondar(bruto: number): Date {
  return new Date(Math.ceil(bruto / PASSO_MS) * PASSO_MS);
}
