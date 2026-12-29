import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Design, PadraoDesign } from "./tipos";

// Lista de designs e padrões; recarrega a cada 10 s enquanto houver miniatura pendente (o worker gera em segundo plano).
export function useDesigns() {
  const [dados, setDados] = useState<{ designs: Design[]; padroes: PadraoDesign[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const ultima = useRef(0);
  // Só a última requisição aplica: resposta atrasada de uma anterior é descartada.
  const carregar = useCallback(() => {
    const n = ++ultima.current;
    api.designs().then(
      (r) => { if (n === ultima.current) { setDados(r); setErro(null); } },
      (e: unknown) => { if (n === ultima.current) setErro(e instanceof Error ? e.message : String(e)); },
    );
  }, []);
  useEffect(carregar, [carregar]);
  const pendente = dados?.designs.some((d) => d.miniaturaEstado === "pendente" || d.miniaturaEstado === "gerando") ?? false;
  useEffect(() => {
    if (!pendente) return;
    const t = setInterval(carregar, 10_000);
    return () => clearInterval(t);
  }, [pendente, carregar]);
  return { designs: dados?.designs ?? [], padroes: dados?.padroes ?? [], carregado: dados !== null, erro, recarregar: carregar };
}

export type EstadoDesigns = ReturnType<typeof useDesigns>;
