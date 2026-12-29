import type { Modo } from "./tipos.js";
import { ROTULO_MODO } from "./contas.js";

// "Veto: publica, salvo se vetada antes" -> "Veto"
export function rotuloCurto(m: Modo): string {
  return ROTULO_MODO[m].split(":")[0] ?? ROTULO_MODO[m];
}

export type TeclaMenu = "ArrowDown" | "ArrowUp" | "Home" | "End";

// Índice da opção que recebe o foco depois da tecla; as setas dão a volta.
export function proximoIndice(atual: number, total: number, tecla: TeclaMenu): number {
  if (total <= 0) return -1;
  if (tecla === "Home") return 0;
  if (tecla === "End") return total - 1;
  if (tecla === "ArrowDown") return (atual + 1) % total;
  return (atual - 1 + total) % total;
}
