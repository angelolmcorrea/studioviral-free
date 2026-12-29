import { randomBytes } from "node:crypto";
import sharp from "sharp";

export async function pngRuido(arquivo: string, w = 1080, h = 1350): Promise<void> {
  await sharp(randomBytes(w * h * 3), { raw: { width: w, height: h, channels: 3 } }).png().toFile(arquivo);
}

export async function pngSolido(arquivo: string, w = 1080, h = 1350): Promise<void> {
  await sharp({ create: { width: w, height: h, channels: 3, background: "#F9F9FA" } }).png().toFile(arquivo);
}
