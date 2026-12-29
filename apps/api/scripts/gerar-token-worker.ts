// Uso: pnpm --filter @studioviral/api gerar-token-worker
// O token vai no worker.env do PC; o sha256 vai em WORKER_TOKEN_SHA256 no .env da API. Nunca no Git.
import { createHash, randomBytes } from "node:crypto";

const token = randomBytes(32).toString("base64url");
console.log("Token do worker (.env do worker):");
console.log(token);
console.log("");
console.log("WORKER_TOKEN_SHA256 (.env da API):");
console.log(createHash("sha256").update(token).digest("hex"));
