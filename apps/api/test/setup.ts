import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import dotenv from "dotenv";

// O .env de quem instalou não muda o resultado dos testes.
for (const k of ["WEB_DIST_DIR", "OPERADOR_NOME", "OPERADOR_CONTATO"]) process.env[k] ??= "";
// Precisa rodar antes de qualquer import de src/: os testes importam "./setup.js" (ou "./helpers.js") primeiro.
dotenv.config({ quiet: true });
if (!process.env.DATABASE_URL_TEST) throw new Error("DATABASE_URL_TEST não definido no apps/api/.env");
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
process.env.NODE_ENV = "test";
const dirMidia = mkdtempSync(path.join(tmpdir(), "studioviral-media-"));
process.env.MEDIA_DIR = dirMidia;
const dirSecrets = mkdtempSync(path.join(tmpdir(), "studioviral-secrets-"));
process.env.SECRETS_DIR = dirSecrets;
process.on("exit", () => rmSync(dirSecrets, { recursive: true, force: true }));
process.env.PUBLIC_BASE_URL = "https://sv.teste";
process.env.NTFY_URL = "";
// Sem isso, cada processo de teste deixa uma pasta temporária para sempre.
process.on("exit", () => rmSync(dirMidia, { recursive: true, force: true }));

export const TOKEN_WORKER = "token-de-teste-do-worker";
process.env.WORKER_TOKEN_SHA256 = createHash("sha256").update(TOKEN_WORKER).digest("hex");
