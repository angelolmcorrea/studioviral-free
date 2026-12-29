import type { ImagemBaixada } from "./commons.js";

export interface ImagemSlide { arquivo: string; credito: string | null; fundoId: string | null }

const COM_IMAGEM = new Set(["capa", "impacto", "final"]);

// Escolhe a imagem de cada slide que a pede (capa, impacto, final).
// - Com fundos da conta: um por slide, sem repetir na peça enquanto houver; ordem de preferência = fora de
//   `recentes` (ordem do banco), depois os recentes do usado há mais tempo ao mais novo (`recentes` vem do mais
//   antigo ao mais novo, como fundosRecentes). Acabando os fundos, recomeça pela ordem. Nunca chama `buscar`.
// - Sem fundos: `buscar` com os 2 primeiros termos; vazio ou erro = slide sem fundo (não falha a peça).
export async function escolherImagens(o: {
  slides: Array<{ modelo: string; busca?: string[] }>;
  fundosConta: Array<{ id: string; arquivo: string }>;
  recentes: string[];
  buscar: (slideIdx: number, termos: string[]) => Promise<ImagemBaixada[]>;
}): Promise<{ porSlide: Map<number, ImagemSlide>; creditos: string[] }> {
  const porSlide = new Map<number, ImagemSlide>();
  const creditos: string[] = [];

  const nomeDe = (f: { id: string; arquivo: string }) => [f.id, f.arquivo, f.arquivo.split(/[\\/]/).pop() ?? ""];
  const posRecente = (f: { id: string; arquivo: string }) => {
    const nomes = nomeDe(f);
    return o.recentes.findIndex((r) => nomes.includes(r));
  };
  const ordem = [
    ...o.fundosConta.filter((f) => posRecente(f) < 0),
    ...o.fundosConta.filter((f) => posRecente(f) >= 0).sort((a, b) => posRecente(a) - posRecente(b)),
  ];
  let proximo = 0;

  for (let i = 0; i < o.slides.length; i++) {
    const s = o.slides[i]!;
    if (!COM_IMAGEM.has(s.modelo)) continue;
    if (ordem.length > 0) {
      const f = ordem[proximo % ordem.length]!;
      proximo++;
      porSlide.set(i, { arquivo: f.arquivo, credito: null, fundoId: f.id });
      continue;
    }
    const termos = (s.busca ?? []).slice(0, 2);
    if (termos.length === 0) continue;
    let achadas: ImagemBaixada[] = [];
    try {
      achadas = await o.buscar(i, termos);
    } catch {
      achadas = [];
    }
    const img = achadas[0];
    if (!img) continue;
    porSlide.set(i, { arquivo: img.arquivo, credito: img.credito || null, fundoId: null });
    if (img.credito && !creditos.includes(img.credito)) creditos.push(img.credito);
  }
  return { porSlide, creditos };
}
