import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { resolverLink } from "../publicacao/midia-publica.js";

// Única rota aberta além do health: a Meta busca a mídia aqui. O segredo é o token de 256 bits na URL.
export async function publicoRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { arquivo: string } }>("/api/publico/midia/:arquivo", { config: { papel: "publico" } }, async (req, reply) => {
    const m = /^([A-Za-z0-9_-]{43})\.(jpg|mp4)$/.exec(req.params.arquivo);
    if (!m) return reply.code(404).send({ error: "não encontrado" });
    const alvo = await resolverLink(m[1]!, new Date());
    if (!alvo || (alvo.contentType === "video/mp4") !== (m[2] === "mp4")) return reply.code(404).send({ error: "não encontrado" });
    const st = await stat(alvo.caminho).catch(() => null);
    if (!st?.isFile()) return reply.code(404).send({ error: "não encontrado" });
    reply.header("cache-control", "no-store").header("x-robots-tag", "noindex").header("content-length", st.size);
    return reply.type(alvo.contentType).send(createReadStream(alvo.caminho));
  });
}
