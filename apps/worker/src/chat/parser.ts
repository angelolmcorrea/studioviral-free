export interface BlocoPedido {
  formato: "carrossel";
  dia: string;
  hora: string;
  tema: string;
}

export interface RespostaChat {
  texto: string;
  pedido: BlocoPedido | null;
}

const RE_BLOCO = /```pedido_pronto[ \t]*\r?\n([\s\S]*?)\r?\n?```/g;
const TEXTO_PADRAO = "Pronto. Confira o pedido abaixo e confirme.";

function lerBloco(json: string): BlocoPedido | null {
  let o: unknown;
  try {
    o = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof o !== "object" || o === null) return null;
  const b = o as Record<string, unknown>;
  if (b.formato !== "carrossel") return null; // esta versão não gera Reel
  if (typeof b.dia !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.dia)) return null;
  if (typeof b.hora !== "string" || !/^\d{2}:\d{2}$/.test(b.hora)) return null;
  if (typeof b.tema !== "string") return null;
  const tema = b.tema.trim();
  if (tema.length < 3 || tema.length > 2000) return null;
  return { formato: b.formato, dia: b.dia, hora: b.hora, tema };
}

// Separa o texto da resposta do bloco `pedido_pronto` (vale o último). A API revalida tudo: aqui só se
// descarta o que nem tem a forma certa.
export function lerRespostaChat(saida: string): RespostaChat {
  const blocos = [...saida.matchAll(RE_BLOCO)];
  const ultimo = blocos.at(-1);
  const pedido = ultimo ? lerBloco(ultimo[1]!) : null;
  const texto = saida.replace(RE_BLOCO, "").trim();
  if (!texto && pedido) return { texto: TEXTO_PADRAO, pedido };
  return { texto, pedido };
}
