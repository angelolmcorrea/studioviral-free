import { miniaturaUrl, rotuloMiniatura } from "../lib/designs";
import type { Design } from "../lib/tipos";

// Caixa 4:5 (o antigo é 1080x1350; o frame do infográfico, 9:16, entra cortado). Sem imagem: texto do estado.
export function MiniaturaDesign({ design }: { design: Design }) {
  const rotulo = rotuloMiniatura(design);
  return (
    <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl border border-filete bg-fundo">
      {design.miniaturaEstado === "pronta" ? (
        <img src={miniaturaUrl(design)} alt="" loading="lazy" className="h-full w-full object-cover object-top" />
      ) : (
        <p className="m-0 flex h-full items-center justify-center p-3 text-center text-xs text-apoio [overflow-wrap:anywhere]">{rotulo}</p>
      )}
    </div>
  );
}
