export const CONFIRMA_MS = 5000; // a confirmação armada se desfaz sozinha
export const CLIQUE_MIN_MS = 500; // segundo clique mais rápido que isso é duplo clique acidental

export type Decisao = "armar" | "ignorar" | "executar";

export function decidirClique<T>(armada: T | null, alvo: T, armadoEm: number, agora: number): Decisao {
  if (armada !== alvo) return "armar";
  if (agora - armadoEm < CLIQUE_MIN_MS) return "ignorar";
  return "executar";
}
