import type { Conta, Modo } from "./tipos.js";

// Espelham apps/api/src/db/contas.ts (MODOS_DA_TELA).
export const MODOS_DA_TELA: Modo[] = ["ensaio", "direto", "veto", "desligado"];

export const ROTULO_MODO: Record<Modo, string> = {
  ensaio: "Ensaio: gera e mostra, não publica",
  direto: "Direto: publica sozinho no horário",
  veto: "Veto: publica, salvo se vetada antes",
  aprovar: "Aprovar",
  desligado: "Desligado: não gera nem publica",
};

export function situacaoToken(c: Conta, agora: Date): { texto: string; nivel: "ok" | "alerta" | "erro" } {
  if (c.tokenEstado === "invalido") return { texto: "Token inválido", nivel: "erro" };
  if (c.tokenEstado === "ausente") return { texto: "Sem token", nivel: "erro" };
  if (!c.tokenExpiraEm) return { texto: "Validade desconhecida", nivel: "alerta" };
  const dias = Math.floor((Date.parse(c.tokenExpiraEm) - agora.getTime()) / 86_400_000);
  if (dias < 0) return { texto: "Token vencido", nivel: "erro" };
  return { texto: dias === 0 ? "Vence hoje" : `Vence em ${dias} ${dias === 1 ? "dia" : "dias"}`, nivel: dias < 14 ? "alerta" : "ok" };
}

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sab"];
export const DIAS_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function chaveDoSlot(diaSemana: number, hora: string): string {
  return `${DIAS[diaSemana]}-${hora.replace(":", "")}`;
}
