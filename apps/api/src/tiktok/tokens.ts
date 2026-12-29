import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

const ID_CONTA = /^[a-z0-9-]{2,30}$/;

function arquivo(contaId: string): string {
  if (!ID_CONTA.test(contaId)) throw new Error(`conta inválida: ${contaId}`);
  return path.join(config.secretsDir, `tiktok-${contaId}.json`);
}

export interface ParDeTokens { accessToken: string; refreshToken: string }

// Mesmo desenho do token do Instagram: um arquivo por conta, modo 600, fora do banco e do Git.
export async function lerTokensTikTok(contaId: string): Promise<ParDeTokens | null> {
  try {
    const j = JSON.parse(await readFile(arquivo(contaId), "utf8")) as { accessToken?: unknown; refreshToken?: unknown };
    if (typeof j.accessToken !== "string" || !j.accessToken || typeof j.refreshToken !== "string" || !j.refreshToken) return null;
    return { accessToken: j.accessToken, refreshToken: j.refreshToken };
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
}

// Escrita atômica (tmp + rename). O refresh token é rotativo: perder a escrita no meio perderia a conta.
export async function gravarTokensTikTok(contaId: string, t: ParDeTokens): Promise<void> {
  const arq = arquivo(contaId);
  await mkdir(config.secretsDir, { recursive: true, mode: 0o700 });
  await chmod(config.secretsDir, 0o700).catch(() => {});
  const tmp = `${arq}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(t), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, arq);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}
