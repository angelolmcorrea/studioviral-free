// Contrato do carrossel.json escrito pela sessão (spec 2026-11-25, seção 3). Mensagens em português,
// uma por erro, para a rodada de correção.
export const MODELOS_CARROSSEL = ["capa", "miolo", "lista", "impacto", "final"] as const;
export type ModeloCarrossel = (typeof MODELOS_CARROSSEL)[number];

export interface ItemCarrossel { titulo: string; texto: string }
export interface SlideCarrossel {
  modelo: ModeloCarrossel;
  titulo?: string;
  texto?: string;
  itens?: ItemCarrossel[];
  destaques: string[];
  busca?: string[];
}
export interface PecaCarrossel { titulo: string; legenda: string; slides: SlideCarrossel[] }

export const LIMITES = { titulo: 80, texto: 240, legenda: 2200, pecaTitulo: 120, destaque: 40, busca: 60, minSlides: 4, maxSlides: 10 } as const;
const COM_IMAGEM: readonly string[] = ["capa", "impacto", "final"];

const eObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function texto(o: Record<string, unknown>, campo: string, max: number, rotulo: string, erros: string[], obrigatorio: boolean): string | undefined {
  const v = o[campo];
  if (v === undefined || v === null || v === "") {
    if (obrigatorio) erros.push(`${rotulo}: "${campo}" é obrigatório`);
    return undefined;
  }
  if (typeof v !== "string") {
    erros.push(`${rotulo}: "${campo}" deve ser texto`);
    return undefined;
  }
  if (v.trim() === "") {
    if (obrigatorio) erros.push(`${rotulo}: "${campo}" não pode ficar em branco`);
    return undefined;
  }
  if (v.length > max) erros.push(`${rotulo}: "${campo}" tem ${v.length} caracteres; o limite é ${max}`);
  return v;
}

export function validarCarrossel(json: unknown): { ok: true; peca: PecaCarrossel } | { ok: false; erros: string[] } {
  const erros: string[] = [];
  if (!eObj(json)) return { ok: false, erros: ["O carrossel.json deve ser um objeto com titulo, legenda e slides"] };
  const titulo = texto(json, "titulo", LIMITES.pecaTitulo, "Peça", erros, true);
  const legenda = texto(json, "legenda", LIMITES.legenda, "Peça", erros, true);
  const brutos = json.slides;
  if (!Array.isArray(brutos)) {
    erros.push('Peça: "slides" deve ser uma lista');
    return { ok: false, erros };
  }
  if (brutos.length < LIMITES.minSlides || brutos.length > LIMITES.maxSlides) {
    erros.push(`Peça: são ${brutos.length} slides; devem ser entre ${LIMITES.minSlides} e ${LIMITES.maxSlides}`);
  }
  const slides: SlideCarrossel[] = [];
  brutos.forEach((b, i) => {
    const r = `Slide ${i + 1}`;
    if (!eObj(b)) {
      erros.push(`${r}: deve ser um objeto`);
      return;
    }
    const modelo = b.modelo;
    if (typeof modelo !== "string" || !(MODELOS_CARROSSEL as readonly string[]).includes(modelo)) {
      erros.push(`${r}: modelo "${String(modelo)}" inválido; use ${MODELOS_CARROSSEL.join(", ")}`);
      return;
    }
    const m = modelo as ModeloCarrossel;
    if (i === 0 && m !== "capa") erros.push(`O primeiro slide deve ser "capa" (veio "${m}")`);
    if (i === brutos.length - 1 && m !== "final") erros.push(`O último slide deve ser "final" (veio "${m}")`);
    const tit = texto(b, "titulo", LIMITES.titulo, r, erros, m === "capa" || m === "final");
    const txt = texto(b, "texto", LIMITES.texto, r, erros, m === "miolo" || m === "impacto");
    if (m === "lista" && tit !== undefined) erros.push(`${r}: "titulo" não é usado em lista; ponha o título em cada item`);
    if (m === "capa" && txt !== undefined) erros.push(`${r}: a capa não usa "texto"; o gancho vai em "titulo"`);

    let itens: ItemCarrossel[] | undefined;
    if (b.itens !== undefined && m !== "lista") erros.push(`${r}: "itens" só existe no modelo lista`);
    if (m === "lista") {
      if (!Array.isArray(b.itens) || b.itens.length < 1 || b.itens.length > 3) {
        erros.push(`${r}: a lista precisa de 1 a 3 itens`);
      } else {
        const lidos: ItemCarrossel[] = [];
        b.itens.forEach((it: unknown, j: number) => {
          const ri = `${r}, item ${j + 1}`;
          if (!eObj(it)) {
            erros.push(`${ri}: deve ser um objeto com titulo e texto`);
            return;
          }
          const ti = texto(it, "titulo", LIMITES.titulo, ri, erros, true);
          const tx = texto(it, "texto", LIMITES.texto, ri, erros, true);
          if (ti !== undefined && tx !== undefined) lidos.push({ titulo: ti, texto: tx });
        });
        itens = lidos;
      }
    }

    let busca: string[] | undefined;
    if (b.busca !== undefined) {
      if (!COM_IMAGEM.includes(m)) erros.push(`${r}: "busca" só existe em capa, impacto e final`);
      else if (!Array.isArray(b.busca) || b.busca.some((t) => typeof t !== "string" || t.trim() === "" || t.length > LIMITES.busca)) {
        erros.push(`${r}: "busca" deve ser uma lista de termos de até ${LIMITES.busca} caracteres`);
      } else if (b.busca.length > 2) erros.push(`${r}: "busca" aceita no máximo 2 termos`);
      else busca = b.busca as string[];
    }

    let destaques: string[] = [];
    if (b.destaques !== undefined) {
      if (!Array.isArray(b.destaques) || b.destaques.some((d) => typeof d !== "string" || d === "")) {
        erros.push(`${r}: "destaques" deve ser uma lista de textos`);
      } else if (b.destaques.length > 3) {
        erros.push(`${r}: "destaques" aceita no máximo 3 por slide`);
      } else {
        destaques = b.destaques as string[];
        // Capa e final levam o texto principal em titulo; lista, nos itens: o destaque vale para qualquer campo exibido.
        const campos = [tit, txt, ...(itens ?? []).flatMap((x) => [x.titulo, x.texto])].filter((x): x is string => typeof x === "string");
        for (const d of destaques) {
          if (d.length > LIMITES.destaque) erros.push(`${r}: o destaque "${d.slice(0, 20)}..." passa de ${LIMITES.destaque} caracteres`);
          else if (!campos.some((c) => c.includes(d))) erros.push(`${r}: o destaque "${d}" não aparece no texto do slide`);
        }
      }
    }

    slides.push({
      modelo: m,
      ...(tit !== undefined && m !== "lista" ? { titulo: tit } : {}),
      ...(txt !== undefined ? { texto: txt } : {}),
      ...(itens ? { itens } : {}),
      destaques,
      ...(busca ? { busca } : {}),
    });
  });
  if (erros.length > 0 || titulo === undefined || legenda === undefined) return { ok: false, erros };
  return { ok: true, peca: { titulo, legenda, slides } };
}
