import { useEffect, useRef, useState } from "react";
import { CONFIRMA_MS, decidirClique } from "../lib/confirmacao";

// `clicar(alvo)` devolve true só no clique que deve executar a ação.
export function useConfirmacao<T>() {
  const [armada, setArmada] = useState<T | null>(null);
  const armadoEm = useRef(0);
  useEffect(() => {
    if (armada === null) return;
    const t = setTimeout(() => setArmada(null), CONFIRMA_MS);
    return () => clearTimeout(t);
  }, [armada]);
  const clicar = (alvo: T): boolean => {
    const d = decidirClique(armada, alvo, armadoEm.current, Date.now());
    if (d === "armar") {
      armadoEm.current = Date.now();
      setArmada(alvo);
      return false;
    }
    return d === "executar";
  };
  return { armada, clicar, desarmar: () => setArmada(null) };
}
