import { instanteSP } from "./datas.js";
import { GERAR_DE_NOVO_MIN, GERAR_DE_NOVO_MIN_ENSAIO } from "./regras.js";
import type { Conta } from "./tipos.js";

// `hoje` = dia de SP (AAAA-MM-DD). A API confere o horário mínimo; aqui só some o botão no passado.
export function podeAgendarEm(dia: string, hoje: string): boolean {
  return dia >= hoje;
}

export interface FormAvulso {
  dia: string;
  hora: string;
  briefing: string;
}

// Espelha apps/api/src/db/avulsos.ts: mesmo mínimo do "gerar de novo". Devolve a mensagem ou null.
export function validarAvulso(f: FormAvulso, c: Conta, agora: Date): string | null {
  if (!c.ativa || c.modo === "desligado") return "A conta está desligada.";
  if (f.briefing.trim().length < 3) return "Descreva o tema em pelo menos 3 caracteres.";
  if (!f.dia || !f.hora) return "Informe o dia e a hora.";
  const minimo = c.modo === "ensaio" ? GERAR_DE_NOVO_MIN_ENSAIO : GERAR_DE_NOVO_MIN;
  if (instanteSP(f.dia, f.hora).getTime() < agora.getTime() + minimo * 60_000) {
    return `Horário perto demais: a peça precisa de ${minimo} min para ser gerada.`;
  }
  return null;
}

// Chave de idempotência do pedido: a mesma chave, a mesma peça (clique duplo não cria duas).
export function novaChave(): string {
  return crypto.randomUUID();
}

// Chave de envio: reenviar os MESMOS dados reaproveita a chave (protege o clique duplo e o timeout);
// mudar qualquer dado depois de uma tentativa troca a chave, senão o servidor devolveria a peça antiga.
export function chaveParaEnvio(
  anterior: { assinatura: string; chave: string } | null,
  assinatura: string,
  gerar: () => string = novaChave,
): { assinatura: string; chave: string } {
  if (anterior && anterior.assinatura === assinatura) return anterior;
  return { assinatura, chave: gerar() };
}
