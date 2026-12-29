import { readFile } from "node:fs/promises";
import path from "node:path";

export interface PedidoMiniatura { id: string; nome: string; motor: "carrossel"; formato: "carrossel" | "reel" }

export const MINIATURA_MAX_BYTES = 2 * 1024 * 1024;

// A miniatura do carrossel editorial é fixa: motor/carrossel/miniatura-editorial.png.
// Lança Error com o motivo legível (vai para design.miniatura_motivo).
export async function gerarMiniatura(p: PedidoMiniatura, dadosMotor: string): Promise<Buffer> {
  if (p.motor !== "carrossel") throw new Error(`sem miniatura para o motor ${String(p.motor)}`);
  const arq = path.join(dadosMotor, "carrossel", "miniatura-editorial.png");
  const png = await readFile(arq).catch(() => { throw new Error(`miniatura não encontrada: ${arq}`); });
  if (png.length > MINIATURA_MAX_BYTES) throw new Error("a miniatura passou de 2 MB");
  return png;
}
