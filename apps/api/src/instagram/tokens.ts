import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

const ID_CONTA = /^[a-z0-9-]{2,30}$/;

function arquivo(contaId: string): string {
  if (!ID_CONTA.test(contaId)) throw new Error(`conta inválida: ${contaId}`);
  return path.join(config.secretsDir, `ig-${contaId}.json`);
}

// Token de 60 dias da Instagram API with Instagram Login. Nunca vai para log nem para o banco.
export async function lerToken(contaId: string): Promise<string | null> {
  const arq = arquivo(contaId);
  try {
    const j = JSON.parse(await readFile(arq, "utf8")) as { accessToken?: unknown };
    return typeof j.accessToken === "string" && j.accessToken ? j.accessToken : null;
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
}

// Escrita atômica (tmp + rename): uma queda no meio nunca deixa o arquivo pela metade.
export async function gravarToken(contaId: string, accessToken: string): Promise<void> {
  const arq = arquivo(contaId);
  await mkdir(config.secretsDir, { recursive: true, mode: 0o700 });
  // O mkdir não corrige o modo de uma pasta que já existia. No Windows o chmod não vale: ignora.
  await chmod(config.secretsDir, 0o700).catch(() => {});
  const tmp = `${arq}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify({ accessToken }), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, arq);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

// Só para desfazer uma gravação cujo restante falhou (conta criada e revertida).
export async function apagarToken(contaId: string): Promise<void> {
  await rm(arquivo(contaId), { force: true });
}
