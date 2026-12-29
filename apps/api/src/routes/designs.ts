import type { FastifyInstance } from "fastify";
import {
  arquivarDesign, conferirDesignParaSlot, conferirEdicaoDePadrao, criarDesign, definirPadrao, editarDesign, falharMiniatura, gravarMiniatura,
  lerDadosDesign, lerDesign, listarDesigns, MINIATURA_MAX_BYTES, pegarMiniatura,
} from "../db/designs.js";
import { pool } from "../db/pool.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTA_ID = /^[a-z0-9-]{2,30}$/;

const lerDesignId = (b: unknown): string | null | "invalido" => {
  const v = (b as { designId?: unknown } | undefined)?.designId;
  if (v === null) return null;
  return typeof v === "string" && UUID.test(v) ? v : "invalido";
};

export async function designsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { conta?: string; formato?: string; arquivados?: string } }>("/api/designs", { config: { papel: "painel" } }, async (req, reply) => {
    const { conta, formato } = req.query;
    if (conta !== undefined && !CONTA_ID.test(conta)) return reply.code(422).send({ error: "conta inválida" });
    if (formato !== undefined && formato !== "carrossel" && formato !== "reel") return reply.code(422).send({ error: "formato inválido" });
    const designs = await listarDesigns({ conta, formato, incluirArquivados: req.query.arquivados === "1" });
    const p = await pool.query<{ conta_id: string; formato: string; design_id: string }>("SELECT conta_id, formato, design_id FROM conta_design_padrao");
    return { designs, padroes: p.rows.map((x) => ({ contaId: x.conta_id, formato: x.formato, designId: x.design_id })) };
  });

  app.post("/api/designs", { config: { papel: "painel" } }, async (req, reply) => {
    return reply.code(201).send({ design: await criarDesign(lerDadosDesign(req.body)) });
  });

  app.put<{ Params: { id: string } }>("/api/designs/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "design não encontrado" });
    const dados = lerDadosDesign(req.body);
    await conferirEdicaoDePadrao(req.params.id, dados);
    return { design: await editarDesign(req.params.id, dados) };
  });

  app.delete<{ Params: { id: string } }>("/api/designs/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "design não encontrado" });
    await arquivarDesign(req.params.id);
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/api/contas/:id/design-padrao", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id)) return reply.code(404).send({ error: "conta não encontrada" });
    const b = (req.body ?? {}) as { formato?: unknown };
    const designId = lerDesignId(req.body);
    if (b.formato !== "carrossel" && b.formato !== "reel") return reply.code(422).send({ error: "formato deve ser carrossel ou reel" });
    if (typeof designId !== "string") return reply.code(422).send({ error: "informe o designId" });
    await definirPadrao(req.params.id, b.formato, designId);
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/api/slots/:id/design", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "slot não encontrado" });
    const designId = lerDesignId(req.body);
    if (designId === "invalido") return reply.code(422).send({ error: "informe designId (uuid) ou null" });
    const s = (await pool.query<{ conta_id: string; formato: "carrossel" | "reel" }>("SELECT conta_id, formato FROM slot WHERE id = $1", [req.params.id])).rows[0];
    if (!s) return reply.code(404).send({ error: "slot não encontrado" });
    if (designId) await conferirDesignParaSlot(pool, designId, s.conta_id, s.formato);
    await pool.query("UPDATE slot SET design_id = $2 WHERE id = $1", [req.params.id, designId]);
    return { ok: true };
  });

  // Escolha vale para a próxima geração; pedido já em execução segue com o design que pegou.
  app.put<{ Params: { id: string } }>("/api/ocorrencias/:id/design", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "ocorrência não encontrada" });
    const designId = lerDesignId(req.body);
    if (designId === "invalido") return reply.code(422).send({ error: "informe designId (uuid) ou null" });
    const o = (await pool.query<{ conta_id: string; formato: "carrossel" | "reel" }>(
      "SELECT s.conta_id, s.formato FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE o.id = $1", [req.params.id])).rows[0];
    if (!o) return reply.code(404).send({ error: "ocorrência não encontrada" });
    if (designId) await conferirDesignParaSlot(pool, designId, o.conta_id, o.formato);
    await pool.query("UPDATE ocorrencia SET design_id = $2 WHERE id = $1", [req.params.id, designId]);
    return { ok: true };
  });

  // Miniatura no painel: PNG do banco; o `?v=` da URL (atualizadoEm) invalida o cache.
  app.get<{ Params: { id: string } }>("/api/designs/:id/miniatura", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "não encontrado" });
    const png = (await pool.query<{ png: Buffer | null }>("SELECT miniatura_png AS png FROM design WHERE id = $1", [req.params.id])).rows[0]?.png;
    if (!png) return reply.code(404).send({ error: "sem miniatura" });
    return reply.header("content-type", "image/png").header("cache-control", "private, max-age=300").header("x-content-type-options", "nosniff").send(png);
  });

  app.post<{ Params: { id: string } }>("/api/designs/:id/miniatura", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "design não encontrado" });
    const r = await pool.query(
      "UPDATE design SET miniatura_estado = 'pendente', miniatura_motivo = NULL, miniatura_pedida_em = now() WHERE id = $1 AND NOT arquivado",
      [req.params.id],
    );
    if (!r.rowCount) return reply.code(404).send({ error: "design não encontrado" });
    return { ok: true, design: await lerDesign(req.params.id) };
  });

  // ---- rotas do worker (miniatura) ----
  await app.register(async (w) => {
    // Corpo PNG em Buffer, com teto; escopo próprio para não colidir com o parser de stream de routes/worker.ts.
    w.addContentTypeParser("image/png", { parseAs: "buffer", bodyLimit: MINIATURA_MAX_BYTES + 1024 }, (_req, body, done) => done(null, body));

    w.post("/api/worker/miniaturas/pegar", { config: { papel: "worker" } }, async (_req, reply) => {
      const d = await pegarMiniatura();
      return d ? { design: d } : reply.code(204).send();
    });

    w.put<{ Params: { id: string } }>("/api/worker/designs/:id/miniatura", { config: { papel: "worker" } }, async (req, reply) => {
      if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "design não encontrado" });
      if (!Buffer.isBuffer(req.body)) return reply.code(415).send({ error: "envie o PNG com content-type image/png" });
      const r = await gravarMiniatura(req.params.id, req.body);
      if (r === "descartada") return reply.code(409).send({ error: "o design mudou: miniatura antiga descartada" });
      return { ok: true };
    });

    w.post<{ Params: { id: string } }>("/api/worker/designs/:id/miniatura-falhou", { config: { papel: "worker" } }, async (req, reply) => {
      if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "design não encontrado" });
      const erro = (req.body as { erro?: unknown } | undefined)?.erro;
      const r = await falharMiniatura(req.params.id, typeof erro === "string" && erro ? erro : "erro sem detalhe");
      if (r === "descartada") return reply.code(409).send({ error: "o design mudou: resultado antigo descartado" });
      return { ok: true };
    });
  });
}
