import path from "node:path";
import sharp from "sharp";

// Sem cache do libvips: no Windows ele segura o PNG aberto entre rodadas (o Chrome regrava o
// mesmo nome e o motor apaga a entrega) e pode devolver o resultado da versão anterior.
sharp.cache(false);

// QC do PNG: tamanho exato e conteúdo além do fundo (pelo menos 0,5% dos pixels amostrados).
const MIN_FRACAO_DIFERENTE = 0.005;

// Devolve "" se passou, ou o motivo.
export async function conferirImagem(arquivo: string, largura: number, altura: number): Promise<string> {
  const nome = path.basename(arquivo);
  let meta;
  try {
    meta = await sharp(arquivo).metadata();
  } catch {
    return `não gerou ${nome}`;
  }
  if (meta.width !== largura || meta.height !== altura) return `tamanho ${meta.width}x${meta.height} em ${nome}`;
  const { data, info } = await sharp(arquivo).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  // Percorre a imagem inteira (a cada 4 px): a grade 24x24 de antes caía só no fundo de um slide de texto
  // curto e reprovava peça boa. Vazia = quase todo pixel igual ao fundo (a cor mais comum).
  const contagem = new Map<number, number>();
  let total = 0;
  for (let y = 0; y < info.height; y += 4) {
    for (let x = 0; x < info.width; x += 4) {
      const i = (y * info.width + x) * info.channels;
      const cor = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
      contagem.set(cor, (contagem.get(cor) ?? 0) + 1);
      total++;
    }
  }
  const fundo = Math.max(...contagem.values());
  const diferente = (total - fundo) / total;
  if (diferente < MIN_FRACAO_DIFERENTE) {
    return `imagem quase vazia (${(diferente * 100).toFixed(2)}% fora do fundo) em ${nome}`;
  }
  return "";
}
