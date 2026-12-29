import { DIAS_CURTOS, diaDaSemana } from "./datas.js";
import type { MensagemChat, PedidoPronto } from "./tipos.js";

export const ESPERA_MAX_MS = 120_000; // depois disso o painel desiste de esperar e mostra o plano B

const ultimaDoUsuario = (ms: MensagemChat[]): MensagemChat | undefined => [...ms].reverse().find((m) => m.papel === "usuario");

// O agente ainda deve uma resposta à última mensagem do usuário.
export function aguardando(ms: MensagemChat[]): boolean {
  const u = ultimaDoUsuario(ms);
  return !!u && (u.turno === "pendente" || u.turno === "em_execucao");
}

export function turnoFalhou(ms: MensagemChat[]): boolean {
  return ultimaDoUsuario(ms)?.turno === "falhou";
}

// n = quantas consultas seguidas já foram feitas esperando: 2 s, 2 s, 3 s, 3 s, depois 5 s.
export function intervaloConsultaMs(n: number): number {
  return n < 2 ? 2000 : n < 4 ? 3000 : 5000;
}

export function resumoDoPedido(p: PedidoPronto): string {
  const formato = p.formato === "carrossel" ? "Carrossel" : "Reel";
  const [, m, d] = p.dia.split("-");
  return `${formato} · ${DIAS_CURTOS[diaDaSemana(p.dia)]} ${d}/${m} às ${p.hora} · ${p.tema}`;
}
