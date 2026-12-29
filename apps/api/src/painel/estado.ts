export type EstadoOcorrencia =
  | "vaga" | "gerando" | "ensaio" | "programada" | "publicando" | "publicada"
  | "falhou" | "vetada" | "pulada" | "perdida";

export interface BaseEstado {
  horario: Date;
  pulada: boolean;
  pecaEstado: string | null;
  pedidoEstado: string | null;
}

// "perdida" = passou do horário sem pedido nem peça (o relógio não rodou a tempo, ex.: servidor fora do ar).
export function estadoDaOcorrencia(o: BaseEstado, agora: Date): EstadoOcorrencia {
  if (o.pecaEstado) return o.pecaEstado as EstadoOcorrencia;
  if (o.pulada) return "pulada";
  if (o.pedidoEstado === "em_execucao") return "gerando";
  if (o.pedidoEstado === "falhou") return "falhou";
  if (o.horario.getTime() <= agora.getTime()) return "perdida";
  return "vaga";
}
