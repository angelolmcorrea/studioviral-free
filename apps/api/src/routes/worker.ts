import type { FastifyInstance, FastifyReply } from "fastify";
import type { Readable } from "node:stream";
import { historicoDaConta } from "../db/historico.js";
import { LEGENDA_MAX, LIMITE_BYTES, TIPO_POR_CONTENT_TYPE, concluirPedido, salvarMidia } from "../fila/deposito.js";
import { falharPedido, pegarPedido, registrarDesativado, registrarSinal, renovarLease } from "../fila/fila.js";
import { UUID, lerTexto } from "../lib/validacao.js";

// Número da tentativa (fencing): worker atrasado não mexe na tentativa de outro.
function lerTentativa(q: unknown): number | null {
  const v = (q as { tentativa?: unknown } | undefined)?.tentativa;
  if (typeof v !== "string" || !/^[0-9]+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 1 && n <= 32767 ? n : null;
}

function semTentativa(reply: FastifyReply) {
  return reply.code(422).send({ error: "informe ?tentativa=N (inteiro >= 1)" });
}

export async function workerRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/worker/sinal", { config: { papel: "worker" } }, async (req) => {
    const versao = lerTexto((req.body as { versao?: unknown } | undefined)?.versao, 60) || null;
    await registrarSinal(versao, new Date());
    return { ok: true };
  });

  app.post("/api/worker/desativado", { config: { papel: "worker" } }, async () => {
    await registrarDesativado(new Date());
    return { ok: true };
  });

  app.get<{ Querystring: { conta?: string; dias?: string } }>(
    "/api/worker/historico",
    { config: { papel: "worker" } },
    async (req, reply) => {
      const conta = typeof req.query.conta === "string" ? req.query.conta : "";
      if (!/^[a-z0-9-]{2,30}$/.test(conta)) return reply.code(422).send({ error: "informe ?conta=<id da conta>" });
      const dias = req.query.dias === undefined ? 60 : Number(req.query.dias);
      if (!Number.isInteger(dias) || dias < 1 || dias > 120) {
        return reply.code(422).send({ error: "dias deve ser inteiro de 1 a 120" });
      }
      const pecas = await historicoDaConta(conta, dias, new Date());
      if (!pecas) return reply.code(404).send({ error: "conta não encontrada" });
      return { pecas };
    },
  );

  app.post("/api/worker/pedidos/pegar", { config: { papel: "worker" } }, async (_req, reply) => {
    const pedido = await pegarPedido(new Date());
    if (!pedido) return reply.code(204).send();
    return { pedido };
  });

  app.post<{ Params: { id: string } }>(
    "/api/worker/pedidos/:id/renovar",
    { config: { papel: "worker" } },
    async (req, reply) => {
      if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "pedido não encontrado" });
      const tentativa = lerTentativa(req.query);
      if (tentativa === null) return semTentativa(reply);
      const ate = await renovarLease(req.params.id, tentativa, new Date());
      if (!ate) return reply.code(409).send({ error: "pedido não está em execução nesta tentativa" });
      return { leaseAte: ate.toISOString() };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/worker/pedidos/:id/falhar",
    { config: { papel: "worker" } },
    async (req, reply) => {
      if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "pedido não encontrado" });
      const tentativa = lerTentativa(req.query);
      if (tentativa === null) return semTentativa(reply);
      const b = (req.body ?? {}) as { erro?: unknown; definitivo?: unknown };
      const erro = lerTexto(b.erro, 2000).trim();
      if (!erro) return reply.code(422).send({ error: "informe o motivo em 'erro'" });
      if (b.definitivo !== undefined && typeof b.definitivo !== "boolean")
        return reply.code(422).send({ error: "definitivo deve ser true ou false" });
      const estado = await falharPedido(req.params.id, tentativa, erro, b.definitivo === true, new Date());
      if (!estado) return reply.code(409).send({ error: "pedido não está em execução nesta tentativa" });
      return { estado };
    },
  );

  // Corpo binário chega como stream (o bodyLimit do Fastify não vale aqui): o tamanho é conferido pelo
  // content-length na rota e, para corpo chunked, em salvarMidia.
  app.addContentTypeParser(["image/png", "image/jpeg", "video/mp4"], (_req, payload, done) => done(null, payload));

  app.put<{ Params: { id: string; ordem: string } }>(
    "/api/worker/pedidos/:id/midia/:ordem",
    { config: { papel: "worker" } },
    async (req, reply) => {
      const ordem = Number(req.params.ordem);
      if (!UUID.test(req.params.id) || !Number.isInteger(ordem) || ordem < 1 || ordem > 20) {
        return reply.code(404).send({ error: "não encontrado" });
      }
      const tentativa = lerTentativa(req.query);
      if (tentativa === null) return semTentativa(reply);
      const ct = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
      const tipo = TIPO_POR_CONTENT_TYPE[ct];
      if (!tipo) return reply.code(415).send({ error: "tipo de mídia não aceito" });
      const declarado = Number(req.headers["content-length"]);
      if (Number.isFinite(declarado) && declarado > LIMITE_BYTES[tipo]) {
        return reply.code(413).header("connection", "close").send({ error: `arquivo acima de ${Math.round(LIMITE_BYTES[tipo] / 1024 / 1024)} MB` });
      }
      const bytes = await salvarMidia(req.params.id, tentativa, ordem, tipo, req.body as Readable);
      return { ordem, tipo, bytes };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/worker/pedidos/:id/concluir",
    { config: { papel: "worker" } },
    async (req, reply) => {
      if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "pedido não encontrado" });
      const tentativa = lerTentativa(req.query);
      if (tentativa === null) return semTentativa(reply);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const titulo = typeof b.titulo === "string" ? b.titulo.trim() : "";
      const legenda = typeof b.legenda === "string" ? b.legenda : "";
      const { midias, post } = b;
      if (!titulo || titulo.length > 200) return reply.code(422).send({ error: "título obrigatório, até 200 caracteres" });
      if (!legenda.trim() || legenda.length > LEGENDA_MAX) {
        return reply.code(422).send({ error: `legenda obrigatória, até ${LEGENDA_MAX} caracteres` });
      }
      if (typeof midias !== "number" || !Number.isInteger(midias) || midias < 1 || midias > 20) {
        return reply.code(422).send({ error: "midias deve ser inteiro de 1 a 20" });
      }
      if (typeof post !== "object" || post === null || Array.isArray(post) || JSON.stringify(post).length > 65_536) {
        return reply.code(422).send({ error: "post deve ser um objeto de até 64 KB" });
      }
      return concluirPedido(req.params.id, tentativa, { titulo, legenda, post: post as Record<string, unknown>, midias });
    },
  );
}
