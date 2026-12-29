export const LIMITE_RELOGIO_MS = 5 * 60_000;

// Quando este processo subiu. Mutável só para o teste: dá tolerância ao relógio logo depois de um restart.
export const estadoProcesso = { inicio: Date.now() };

export interface SaudeRelogio {
  ok: boolean;
  ultimaVolta: string | null;
  idadeSeg: number;
}

// A idade conta da volta mais recente OU do início do processo (o que for mais novo): depois de um deploy
// o relógio tem 5 min para a primeira volta, em vez de reprovar o health por uma volta antiga do processo anterior.
export function saudeDoRelogio(agora: number, ultimaVolta: Date | null, inicio: number, limiteMs = LIMITE_RELOGIO_MS): SaudeRelogio {
  const referencia = Math.max(ultimaVolta?.getTime() ?? 0, inicio);
  const idadeMs = agora - referencia;
  return {
    ok: idadeMs <= limiteMs,
    ultimaVolta: ultimaVolta ? ultimaVolta.toISOString() : null,
    idadeSeg: Math.max(0, Math.round(idadeMs / 1000)),
  };
}
