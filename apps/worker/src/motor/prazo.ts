// Instante limite do render (T-15, ou T no ensaio). Cada processo roda com min(timeout próprio, o que resta).
export interface Prazo {
  restaMs(): number;
  timeout(proprioMs: number): number;
}

export function criarPrazo(ate: Date | null | undefined, agora: () => Date = () => new Date()): Prazo {
  const restaMs = () => (ate ? ate.getTime() - agora().getTime() : Infinity);
  return {
    restaMs,
    timeout: (proprioMs) => Math.max(1_000, Math.min(proprioMs, restaMs())),
  };
}

export const minutos = (ms: number): string => (Number.isFinite(ms) ? `${Math.floor(ms / 60_000)} min` : "sem limite");
