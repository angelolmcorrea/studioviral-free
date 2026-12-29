import type { FastifyInstance } from "fastify";
import { abrirConversa, conversaAtual, encerrarConversa, enviarMensagem, lerConversa } from "../db/conversas.js";
import { pegarTurno, responderTurno, falharTurno } from "../db/chat-fila.js";
import { UUID, lerTexto } from "../lib/validacao.js";

const CONTA_ID = /^[a-z0-9-]{2,30}$/;

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/conversas", { config: { papel: "painel" } }, async (req, reply) => {
    const contaId = (req.body as { contaId?: unknown } | undefined)?.contaId;
    if (typeof contaId !== "string" || !CONTA_ID.test(contaId)) return reply.code(422).send({ error: "informe a conta" });
    const r = await abrirConversa(req.usuario!.id, contaId, new Date());
    return reply.code(r.criada ? 201 : 200).send({ conversa: r.conversa });
  });

  app.get<{ Querystring: { conta?: string } }>("/api/conversas/atual", { config: { papel: "painel" } }, async (req, reply) => {
    const conta = req.query.conta;
    if (typeof conta !== "string" || !CONTA_ID.test(conta)) return reply.code(422).send({ error: "informe ?conta=<id da conta>" });
    return { conversa: await conversaAtual(req.usuario!.id, conta, new Date()) };
  });

  app.get<{ Params: { id: string } }>("/api/conversas/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "conversa não encontrada" });
    return { conversa: await lerConversa(req.params.id, req.usuario!.id, new Date()) };
  });

  app.post<{ Params: { id: string } }>("/api/conversas/:id/mensagens", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "conversa não encontrada" });
    const texto = (req.body as { texto?: unknown } | undefined)?.texto;
    if (typeof texto !== "string") return reply.code(422).send({ error: "informe o texto" });
    return reply.code(201).send({ mensagem: await enviarMensagem(req.params.id, req.usuario!.id, texto, new Date()) });
  });

  app.post<{ Params: { id: string } }>("/api/conversas/:id/encerrar", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "conversa não encontrada" });
    await encerrarConversa(req.params.id, req.usuario!.id);
    return { ok: true };
  });

  // ---- worker (faixa própria do chat)
  const tentativaDe = (q: unknown): number | null => {
    const v = (q as { tentativa?: unknown } | undefined)?.tentativa;
    if (typeof v !== "string" || !/^[0-9]+$/.test(v)) return null;
    const n = Number(v);
    return Number.isSafeInteger(n) && n >= 1 && n <= 32767 ? n : null;
  };

  app.post("/api/worker/chat/pegar", { config: { papel: "worker" } }, async (_req, reply) => {
    const turno = await pegarTurno(new Date());
    if (!turno) return reply.code(204).send();
    return { turno };
  });

  app.post<{ Params: { id: string } }>("/api/worker/chat/:id/responder", { config: { papel: "worker" } }, async (req, reply) => {
    if (!/^[0-9]{1,15}$/.test(req.params.id)) return reply.code(404).send({ error: "turno não encontrado" });
    const tentativa = tentativaDe(req.query);
    if (tentativa === null) return reply.code(422).send({ error: "informe ?tentativa=N (inteiro >= 1)" });
    const b = (req.body ?? {}) as { texto?: unknown; pedido?: unknown };
    const texto = lerTexto(b.texto, 4000).trim();
    if (!texto) return reply.code(422).send({ error: "informe o texto da resposta" });
    const ok = await responderTurno(Number(req.params.id), tentativa, texto, b.pedido, new Date());
    if (!ok) return reply.code(409).send({ error: "o turno não está em execução nesta tentativa" });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/worker/chat/:id/falhar", { config: { papel: "worker" } }, async (req, reply) => {
    if (!/^[0-9]{1,15}$/.test(req.params.id)) return reply.code(404).send({ error: "turno não encontrado" });
    const tentativa = tentativaDe(req.query);
    if (tentativa === null) return reply.code(422).send({ error: "informe ?tentativa=N (inteiro >= 1)" });
    const erro = lerTexto((req.body as { erro?: unknown } | undefined)?.erro, 2000).trim();
    if (!erro) return reply.code(422).send({ error: "informe o motivo em 'erro'" });
    const estado = await falharTurno(Number(req.params.id), tentativa, erro);
    if (!estado) return reply.code(409).send({ error: "o turno não está em execução nesta tentativa" });
    return { estado };
  });
}
