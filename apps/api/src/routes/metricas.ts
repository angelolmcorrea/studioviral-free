import type { FastifyInstance, FastifyReply } from "fastify";
import { somarDias } from "../lib/datas.js";
import { DATA } from "../lib/validacao.js";
import { contaExiste, diario, postsRecentes, resumo } from "../metricas/leitura.js";

const CONTA = /^[a-z0-9-]{2,30}$/;
const DIAS_RESUMO = [7, 14, 30];
const MAX_DIAS = 120;
const DIAS_TEXTO = /^\d{1,3}$/;

// Data real do calendário (rejeita 2026-02-30, mês 13, ano 0000 etc.).
const dataValida = (d: string): boolean =>
  DATA.test(d) && d >= "1900-01-01" && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && somarDias(d, 0) === d;

// Valida a conta: 422 se o formato é inválido, 404 se não existe. Devolve null quando já respondeu.
async function conta(v: unknown, reply: FastifyReply): Promise<string | null> {
  if (typeof v !== "string" || !CONTA.test(v)) {
    await reply.code(422).send({ error: "conta inválida" });
    return null;
  }
  if (!(await contaExiste(v))) {
    await reply.code(404).send({ error: "conta não encontrada" });
    return null;
  }
  return v;
}

export async function metricasRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { conta?: string; dias?: string } }>(
    "/api/metricas/resumo",
    { config: { papel: "painel" } },
    async (req, reply) => {
      const bruto = req.query.dias;
      if (bruto !== undefined && !DIAS_TEXTO.test(bruto)) return reply.code(422).send({ error: "dias deve ser 7, 14 ou 30" });
      const dias = Number(bruto ?? 7);
      if (!DIAS_RESUMO.includes(dias)) return reply.code(422).send({ error: "dias deve ser 7, 14 ou 30" });
      const id = await conta(req.query.conta, reply);
      if (!id) return reply;
      return resumo(id, dias, new Date());
    },
  );

  app.get<{ Querystring: { conta?: string; de?: string; ate?: string } }>(
    "/api/metricas/diario",
    { config: { papel: "painel" } },
    async (req, reply) => {
      const { de, ate } = req.query;
      if (!de || !ate || !dataValida(de) || !dataValida(ate)) {
        return reply.code(422).send({ error: "de e ate são obrigatórios no formato AAAA-MM-DD" });
      }
      const n = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000;
      if (!Number.isFinite(n) || n < 0 || n > MAX_DIAS - 1) {
        return reply.code(422).send({ error: `intervalo inválido (até ${MAX_DIAS} dias, de <= ate)` });
      }
      const id = await conta(req.query.conta, reply);
      if (!id) return reply;
      return { dias: await diario(id, de, ate) };
    },
  );

  app.get<{ Querystring: { conta?: string; dias?: string } }>(
    "/api/metricas/posts",
    { config: { papel: "painel" } },
    async (req, reply) => {
      const bruto = req.query.dias;
      if (bruto !== undefined && !DIAS_TEXTO.test(bruto)) {
        return reply.code(422).send({ error: `dias deve ser inteiro de 1 a ${MAX_DIAS}` });
      }
      const dias = Number(bruto ?? 30);
      if (!Number.isInteger(dias) || dias < 1 || dias > MAX_DIAS) {
        return reply.code(422).send({ error: `dias deve ser inteiro de 1 a ${MAX_DIAS}` });
      }
      const id = await conta(req.query.conta, reply);
      if (!id) return reply;
      return { posts: await postsRecentes(id, dias, new Date()) };
    },
  );
}
