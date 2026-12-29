import type { CoresDesign, Design, Formato, PadraoDesign } from "./tipos";

export interface OpcaoDesign { design: Design; padrao: boolean }

const serve = (d: Design, conta: string, formato: Formato) =>
  !d.arquivado && d.formato === formato && (d.contasPermitidas === null || d.contasPermitidas.includes(conta));

// Designs que a conta pode usar naquele formato; o padrão vem primeiro.
export function opcoesDoSeletor(designs: Design[], padroes: PadraoDesign[], conta: string, formato: Formato): OpcaoDesign[] {
  const idPadrao = padroes.find((p) => p.contaId === conta && p.formato === formato)?.designId ?? null;
  return designs
    .filter((d) => serve(d, conta, formato))
    .map((design) => ({ design, padrao: design.id === idPadrao }))
    .sort((a, b) => Number(b.padrao) - Number(a.padrao));
}

// O design que valeria para a peça: a escolha, se ainda serve; senão o padrão da conta e do formato.
export function designEfetivo(designs: Design[], padroes: PadraoDesign[], conta: string, formato: Formato, escolhido: string | null): Design | null {
  const escolha = escolhido ? designs.find((d) => d.id === escolhido) : undefined;
  if (escolha && serve(escolha, conta, formato)) return escolha;
  const idPadrao = padroes.find((p) => p.contaId === conta && p.formato === formato)?.designId;
  return designs.find((d) => d.id === idPadrao) ?? null;
}

// O que gravar na ocorrência. Escolher o padrão (null) só vale null se o slot não tem design próprio;
// com design no slot, null voltaria a seguir o slot, então grava o id explícito do padrão.
export function escolhaDaOcorrencia(escolha: string | null, designSlotId: string | null | undefined, idPadrao: string | undefined): string | null {
  if (escolha !== null) return escolha;
  return designSlotId && idPadrao ? idPadrao : null;
}

export const miniaturaUrl = (d: Design): string => `/api/designs/${encodeURIComponent(d.id)}/miniatura?v=${encodeURIComponent(d.atualizadoEm)}`;

export function rotuloMiniatura(d: Design): string {
  if (d.miniaturaEstado === "pendente" || d.miniaturaEstado === "gerando") return "Gerando miniatura...";
  if (d.miniaturaEstado === "falhou") return `Miniatura falhou${d.miniaturaMotivo ? `: ${d.miniaturaMotivo}` : ""}`;
  return "";
}

export const MD_MAX_BYTES = 32 * 1024;

// Valida o arquivo antes de ler: só .md/.markdown/.txt e até 32 KB. Devolve a mensagem de erro, ou null se serve.
export function conferirArquivoMd(arq: { name: string; size: number }): string | null {
  if (!/\.(md|markdown|txt)$/i.test(arq.name)) return "Use um arquivo .md ou .txt.";
  if (arq.size > MD_MAX_BYTES) return "O arquivo passa de 32 KB.";
  return null;
}

// Decodifica os bytes do arquivo como UTF-8 estrito (sem BOM) e recusa NUL, como a API.
export function decodificarMd(bytes: Uint8Array): { texto: string } | { erro: string } {
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return { erro: "O arquivo não está em UTF-8. Salve-o em UTF-8 e tente de novo." };
  }
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  if (texto.includes("\u0000")) return { erro: "O arquivo tem caractere inválido." };
  return { texto };
}

export const bytesUtf8 = (s: string): number => new TextEncoder().encode(s).length;

export const rotuloFormatoDesign = (d: Pick<Design, "formato">): string => (d.formato === "reel" ? "Reel" : "Carrossel");

const ROTULO_CORES: Record<CoresDesign, string> = { conta: "Cores da conta", so_destaque: "Só o destaque da conta", design: "Visual próprio" };

// Resumo do que o design herda e exige do perfil da conta.
export function rotuloHeranca(d: Pick<Design, "cores" | "fontes" | "exige">): string {
  const partes = [ROTULO_CORES[d.cores]];
  if (d.fontes === "conta") partes.push("fonte da conta");
  if (d.exige.length) partes.push(`exige ${d.exige.join(" e ")}`);
  return partes.join(" · ");
}
