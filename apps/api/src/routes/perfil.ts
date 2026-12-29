import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyInstance, FastifyReply } from "fastify";
import { criarDocumento, editarDocumento, gravarPerfil, lerDocumento, lerPerfil, removerDocumento } from "../db/perfil.js";
import { gravarAsset, localizarAsset, removerAsset } from "../db/perfil-assets.js";
import { ASSET_MAX_BYTES, lerFicha, lerIdentidade, type TipoAsset } from "../lib/perfil-regras.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTA_ID = /^[a-z0-9-]{2,30}$/;
const TIPOS_ASSET: readonly TipoAsset[] = ["logo", "avatar", "fundo"];
type P = { Params: { id: string } };
type PD = { Params: { id: string; docId: string } };
type PA = { Params: { id: string; assetId: string } };

const naoAchou = (reply: FastifyReply, o: string) => reply.code(404).send({ error: `${o} não encontrado` });

async function servir(reply: FastifyReply, contaId: string, assetId: string) {
  const a = await localizarAsset(contaId, assetId);
  // Linha sem arquivo (disco limpo à mão, restauração parcial) é 404, não 500 do stream.
  if (!(await stat(a.caminho).catch(() => null))?.isFile()) return naoAchou(reply, "imagem");
  return reply.header("content-type", a.mime).header("cache-control", "private, max-age=300").send(createReadStream(a.caminho));
}

export async function perfilRoutes(app: FastifyInstance): Promise<void> {
  app.get<P>("/api/contas/:id/perfil", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id)) return naoAchou(reply, "conta");
    return lerPerfil(req.params.id);
  });

  app.put<P>("/api/contas/:id/perfil", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id)) return naoAchou(reply, "conta");
    const b = (req.body ?? {}) as { identidade?: unknown; ficha?: unknown };
    await gravarPerfil(req.params.id, lerIdentidade(b.identidade), lerFicha(b.ficha));
    return lerPerfil(req.params.id);
  });

  app.post<P>("/api/contas/:id/documentos", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id)) return naoAchou(reply, "conta");
    return reply.code(201).send(await criarDocumento(req.params.id, req.body as never));
  });

  app.get<PD>("/api/contas/:id/documentos/:docId", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id) || !UUID.test(req.params.docId)) return naoAchou(reply, "documento");
    return lerDocumento(req.params.id, req.params.docId);
  });

  app.put<PD>("/api/contas/:id/documentos/:docId", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id) || !UUID.test(req.params.docId)) return naoAchou(reply, "documento");
    await editarDocumento(req.params.id, req.params.docId, req.body as never);
    return { ok: true };
  });

  app.delete<PD>("/api/contas/:id/documentos/:docId", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id) || !UUID.test(req.params.docId)) return naoAchou(reply, "documento");
    await removerDocumento(req.params.id, req.params.docId);
    return { ok: true };
  });

  app.get<PA>("/api/contas/:id/assets/:assetId", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id) || !UUID.test(req.params.assetId)) return naoAchou(reply, "imagem");
    return servir(reply, req.params.id, req.params.assetId);
  });

  app.delete<PA>("/api/contas/:id/assets/:assetId", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id) || !UUID.test(req.params.assetId)) return naoAchou(reply, "imagem");
    await removerAsset(req.params.id, req.params.assetId);
    return { ok: true };
  });

  // Upload em Buffer com teto; escopo próprio para não colidir com o parser de stream de routes/worker.ts.
  await app.register(async (w) => {
    w.addContentTypeParser(["image/png", "image/jpeg", "image/webp"], { parseAs: "buffer", bodyLimit: ASSET_MAX_BYTES + 1024 },
      (_req, body, done) => done(null, body));
    w.post<P & { Querystring: { tipo?: string } }>("/api/contas/:id/assets", { config: { papel: "painel" } }, async (req, reply) => {
      if (!CONTA_ID.test(req.params.id)) return naoAchou(reply, "conta");
      const tipo = req.query.tipo as TipoAsset;
      if (!TIPOS_ASSET.includes(tipo)) return reply.code(422).send({ error: "tipo deve ser logo, avatar ou fundo" });
      if (!Buffer.isBuffer(req.body)) return reply.code(415).send({ error: "envie a imagem com content-type image/png, image/jpeg ou image/webp" });
      return reply.code(201).send({ asset: await gravarAsset(req.params.id, tipo, req.body) });
    });
  });

  app.get<PA>("/api/worker/contas/:id/assets/:assetId", { config: { papel: "worker" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id) || !UUID.test(req.params.assetId)) return naoAchou(reply, "imagem");
    return servir(reply, req.params.id, req.params.assetId);
  });
}
