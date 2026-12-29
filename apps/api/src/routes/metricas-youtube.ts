import type { FastifyInstance } from "fastify";
import { contaExiste } from "../metricas/leitura.js";
import { videosYoutube } from "../youtube/metricas.js";

const CONTA = /^[a-z0-9-]{2,30}$/;
const MAX_DIAS = 120;

export async function metricasYoutubeRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { conta?: string; dias?: string } }>(
    "/api/metricas/youtube", { config: { papel: "painel" } },
    async (req, reply) => {
      const bruto = req.query.dias;
      if (bruto !== undefined && !/^\d{1,3}$/.test(bruto)) return reply.code(422).send({ error: `dias deve ser inteiro de 1 a ${MAX_DIAS}` });
      const dias = Number(bruto ?? 30);
      if (!Number.isInteger(dias) || dias < 1 || dias > MAX_DIAS) return reply.code(422).send({ error: `dias deve ser inteiro de 1 a ${MAX_DIAS}` });
      const id = req.query.conta;
      if (typeof id !== "string" || !CONTA.test(id)) return reply.code(422).send({ error: "conta inválida" });
      if (!(await contaExiste(id))) return reply.code(404).send({ error: "conta não encontrada" });
      return { videos: await videosYoutube(id, dias, new Date()) };
    },
  );
}
