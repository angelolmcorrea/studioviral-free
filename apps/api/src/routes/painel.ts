import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { alterarModo, listarContas } from "../db/contas.js";
import { descartarOcorrencia, gerarDeNovo, marcarConferido, publicarAgora, reprogramarPeca } from "../db/acoes-peca.js";
import { alterarOcorrencia, cronograma, detalhePeca, sistema, tipoDaMidia, vetarPeca, type MudancaOcorrencia } from "../db/painel.js";
import { CONTENT_TYPE_POR_TIPO, LEGENDA_MAX, LIMITE_BYTES, dirPeca, salvarVideoImportado } from "../fila/deposito.js";
import { descartarStagingImportado, importarVideo } from "../db/importar-video.js";
import { criarSlot, editarSlot, lerDadosSlot, listarSlots, type DadosSlot } from "../db/slots.js";
import { criarAvulso } from "../db/avulsos.js";
import { DATA, UUID } from "../lib/validacao.js";

const MAX_DIAS_CRONOGRAMA = 62;

// "bytes=ini-fim", "bytes=ini-" ou "bytes=-n". null = sem Range (resposta inteira).
export function intervaloDeBytes(h: string | undefined, tam: number): { ini: number; fim: number } | "invalido" | null {
  if (!h) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(h.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let ini: number;
  let fim: number;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return "invalido";
    ini = Math.max(0, tam - n);
    fim = tam - 1;
  } else {
    ini = Number(m[1]);
    fim = m[2] === "" ? tam - 1 : Math.min(Number(m[2]), tam - 1);
  }
  if (ini >= tam || ini > fim) return "invalido";
  return { ini, fim };
}

export async function painelRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/contas", { config: { papel: "painel" } }, async () => ({ contas: await listarContas() }));

  app.patch<{ Params: { id: string } }>("/api/contas/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!/^[a-z0-9-]{2,30}$/.test(req.params.id)) return reply.code(404).send({ error: "conta não encontrada" });
    const modo = (req.body as { modo?: unknown } | undefined)?.modo;
    if (typeof modo !== "string") return reply.code(422).send({ error: "informe modo" });
    return { ok: true, ...(await alterarModo(req.params.id, modo)) };
  });

  const CONTA_ID = /^[a-z0-9-]{2,30}$/;

  app.get<{ Params: { id: string } }>("/api/contas/:id/slots", { config: { papel: "painel" } }, async (req, reply) => {
    const slots = CONTA_ID.test(req.params.id) ? await listarSlots(req.params.id) : null;
    if (!slots) return reply.code(404).send({ error: "conta não encontrada" });
    return { slots };
  });

  app.post<{ Params: { id: string } }>("/api/contas/:id/slots", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id)) return reply.code(404).send({ error: "conta não encontrada" });
    const dados = lerDadosSlot(req.body, false) as DadosSlot;
    const slot = await criarSlot(req.params.id, dados, new Date());
    return reply.code(201).send({ slot });
  });

  app.patch<{ Params: { id: string } }>("/api/slots/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "slot não encontrado" });
    const slot = await editarSlot(req.params.id, lerDadosSlot(req.body, true), new Date());
    return { slot };
  });

  app.get<{ Querystring: { de?: string; ate?: string; conta?: string } }>(
    "/api/cronograma",
    { config: { papel: "painel" } },
    async (req, reply) => {
      const { de, ate, conta } = req.query;
      if (conta !== undefined && !(typeof conta === "string" && /^[a-z0-9-]{2,30}$/.test(conta))) {
        return reply.code(422).send({ error: "conta inválida" });
      }
      if (!de || !ate || !DATA.test(de) || !DATA.test(ate)) {
        return reply.code(422).send({ error: "de e ate são obrigatórios no formato AAAA-MM-DD" });
      }
      const dias = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000;
      if (!Number.isFinite(dias) || dias < 0 || dias > MAX_DIAS_CRONOGRAMA - 1) {
        return reply.code(422).send({ error: `intervalo inválido (até ${MAX_DIAS_CRONOGRAMA} dias, de <= ate)` });
      }
      const contaId = conta ?? null;
      return { itens: await cronograma(de, ate, contaId, new Date()) };
    },
  );

  app.patch<{ Params: { id: string } }>("/api/ocorrencias/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "ocorrência não encontrada" });
    const b = (req.body ?? {}) as { horario?: unknown; pulada?: unknown; briefing?: unknown; formato?: unknown };
    const mudanca: MudancaOcorrencia = {};
    if (b.briefing !== undefined) {
      if (b.briefing === null) mudanca.briefing = null;
      else {
        const t = typeof b.briefing === "string" ? b.briefing.trim() : "";
        if (t.length > 2000) return reply.code(422).send({ error: "o tema passa de 2000 caracteres" });
        if (t.length < 3) return reply.code(422).send({ error: "descreva o tema em pelo menos 3 caracteres" });
        mudanca.briefing = t;
      }
    }
    if (b.formato !== undefined) {
      if (b.formato !== "carrossel" && b.formato !== "reel") return reply.code(422).send({ error: "formato deve ser carrossel ou reel" });
      mudanca.formato = b.formato;
    }
    if (b.horario !== undefined) {
      const d = typeof b.horario === "string" ? new Date(b.horario) : new Date(Number.NaN);
      if (Number.isNaN(d.getTime())) return reply.code(422).send({ error: "horario deve ser data ISO" });
      mudanca.horario = d;
    }
    if (b.pulada !== undefined) {
      if (typeof b.pulada !== "boolean") return reply.code(422).send({ error: "pulada deve ser true ou false" });
      mudanca.pulada = b.pulada;
    }
    if (Object.keys(mudanca).length === 0) {
      return reply.code(422).send({ error: "informe horario, pulada, briefing e/ou formato" });
    }
    await alterarOcorrencia(req.params.id, mudanca, new Date());
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/pecas/:id", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "peça não encontrada" });
    const peca = await detalhePeca(req.params.id);
    if (!peca) return reply.code(404).send({ error: "peça não encontrada" });
    return { peca };
  });

  app.get<{ Params: { id: string; ordem: string } }>(
    "/api/pecas/:id/midia/:ordem",
    { config: { papel: "painel" } },
    async (req, reply) => {
      const ordem = Number(req.params.ordem);
      if (!UUID.test(req.params.id) || !Number.isInteger(ordem) || ordem < 1 || ordem > 20) return reply.code(404).send({ error: "mídia não encontrada" });
      const tipo = await tipoDaMidia(req.params.id, ordem);
      if (!tipo) return reply.code(404).send({ error: "mídia não encontrada" });
      const arq = path.join(dirPeca(req.params.id), `${ordem}.${tipo}`);
      const st = await stat(arq).then((s) => (s.isFile() ? s : null), () => null);
      if (!st) return reply.code(404).send({ error: "arquivo da mídia não encontrado" });
      reply.header("cache-control", "private, max-age=3600");
      reply.header("accept-ranges", "bytes");
      reply.type(CONTENT_TYPE_POR_TIPO[tipo]);
      // Safari/iOS só toca mp4 se a resposta a "Range: bytes=..." for 206.
      const faixa = intervaloDeBytes(req.headers.range, st.size);
      if (faixa === "invalido") {
        return reply.code(416).header("content-range", `bytes */${st.size}`).send();
      }
      if (faixa) {
        reply.code(206).header("content-range", `bytes ${faixa.ini}-${faixa.fim}/${st.size}`).header("content-length", faixa.fim - faixa.ini + 1);
        return reply.send(createReadStream(arq, { start: faixa.ini, end: faixa.fim }));
      }
      reply.header("content-length", st.size);
      return reply.send(createReadStream(arq));
    },
  );

  app.post<{ Params: { id: string } }>("/api/pecas/:id/vetar", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "peça não encontrada" });
    const r = await vetarPeca(req.params.id);
    if (r === "nao_encontrada") return reply.code(404).send({ error: "peça não encontrada" });
    if (r === "estado_invalido") return reply.code(409).send({ error: "só peça programada pode ser vetada" });
    return { ok: true };
  });

  const lerHorario = (v: unknown): Date | null => {
    const d = typeof v === "string" ? new Date(v) : new Date(Number.NaN);
    return Number.isNaN(d.getTime()) ? null : d;
  };

  app.post<{ Params: { id: string } }>("/api/pecas/:id/publicar-agora", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "peça não encontrada" });
    await publicarAgora(req.params.id, new Date());
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/pecas/:id/reprogramar", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "peça não encontrada" });
    const horario = lerHorario((req.body as { horario?: unknown } | undefined)?.horario);
    if (!horario) return reply.code(422).send({ error: "horario deve ser data ISO" });
    await reprogramarPeca(req.params.id, horario, new Date());
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/pecas/:id/conferido", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "peça não encontrada" });
    const b = (req.body ?? {}) as { saiu?: unknown; permalink?: unknown };
    if (typeof b.saiu !== "boolean") return reply.code(422).send({ error: "saiu deve ser true ou false" });
    let permalink: string | undefined;
    if (b.permalink !== undefined) {
      if (typeof b.permalink !== "string" || b.permalink.length > 300 || !b.permalink.startsWith("https://www.instagram.com/")) {
        return reply.code(422).send({ error: "permalink deve ser um link do Instagram (https://www.instagram.com/...) de até 300 caracteres" });
      }
      permalink = b.permalink;
    }
    await marcarConferido(req.params.id, b.saiu, permalink, new Date());
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/ocorrencias/:id/gerar-de-novo", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "ocorrência não encontrada" });
    const bruto = (req.body as { horario?: unknown } | undefined)?.horario;
    let horario: Date | undefined;
    if (bruto !== undefined) {
      const h = lerHorario(bruto);
      if (!h) return reply.code(422).send({ error: "horario deve ser data ISO" });
      horario = h;
    }
    await gerarDeNovo(req.params.id, horario, new Date());
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/ocorrencias/:id/descartar", { config: { papel: "painel" } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return reply.code(404).send({ error: "ocorrência não encontrada" });
    await descartarOcorrencia(req.params.id);
    return { ok: true };
  });
  // Peça avulsa (fora da grade). Chat e formulário do calendário passam por aqui.
  app.post("/api/pedidos-avulsos", { config: { papel: "painel" } }, async (req, reply) => {
    const b = (req.body ?? {}) as { contaId?: unknown; formato?: unknown; horario?: unknown; briefing?: unknown; chave?: unknown; designId?: unknown };
    if (typeof b.contaId !== "string" || !CONTA_ID.test(b.contaId)) return reply.code(422).send({ error: "informe a conta" });
    if (b.formato !== "carrossel" && b.formato !== "reel") return reply.code(422).send({ error: "formato deve ser carrossel ou reel" });
    if (typeof b.horario !== "string" || !/(Z|[+-]\d{2}:\d{2})$/i.test(b.horario)) {
      return reply.code(422).send({ error: "horário precisa trazer o fuso (ex.: 2026-11-13T13:00:00Z)" });
    }
    const horario = new Date(b.horario);
    if (Number.isNaN(horario.getTime())) return reply.code(422).send({ error: "horário inválido" });
    const briefing = (typeof b.briefing === "string" ? b.briefing : "").trim();
    if (briefing.length > 2000) return reply.code(422).send({ error: "o tema passa de 2000 caracteres" });
    if (briefing.length < 3) return reply.code(422).send({ error: "descreva o tema em pelo menos 3 caracteres" });
    const chave = typeof b.chave === "string" ? b.chave : "";
    if (!/^[A-Za-z0-9-]{8,64}$/.test(chave)) return reply.code(422).send({ error: "chave inválida (8 a 64 letras, números ou hífen)" });
    const designId = b.designId === undefined || b.designId === null ? null : (typeof b.designId === "string" && UUID.test(b.designId) ? b.designId : undefined);
    if (designId === undefined) return reply.code(422).send({ error: "designId inválido" });
    const r = await criarAvulso({ contaId: b.contaId, formato: b.formato, horario, briefing, chave, designId }, new Date());
    return reply.code(r.repetido ? 200 : 201).send(r);
  });
  // Corpo do MP4 chega como stream (o bodyLimit de 1 MB não vale): o tamanho é conferido pelo content-length aqui
  // e, para corpo chunked, em salvarVideoImportado. O parser vive só neste plugin (o do worker é outro contexto).
  app.addContentTypeParser("video/mp4", (_req, payload, done) => done(null, payload));

  // Cabeçalho vem em encodeURIComponent; null = percent-encoding quebrado.
  const lerCabecalho = (v: unknown): string | null => {
    if (typeof v !== "string") return "";
    try {
      return decodeURIComponent(v).trim();
    } catch {
      return null;
    }
  };

  // Importar vídeo pronto para uma conta TikTok: cria a peça avulsa já completa.
  app.post<{ Params: { id: string } }>("/api/contas/:id/importar-video", { config: { papel: "painel" } }, async (req, reply) => {
    if (!CONTA_ID.test(req.params.id)) return reply.code(404).send({ error: "conta não encontrada" });
    const ct = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    if (ct !== "video/mp4") return reply.code(415).send({ error: "envie o arquivo como video/mp4" });
    const declarado = Number(req.headers["content-length"]);
    if (Number.isFinite(declarado) && declarado > LIMITE_BYTES.mp4) {
      return reply.code(413).header("connection", "close").send({ error: `arquivo acima de ${Math.round(LIMITE_BYTES.mp4 / 1024 / 1024)} MB` });
    }
    const titulo = lerCabecalho(req.headers["x-titulo"]);
    const legenda = lerCabecalho(req.headers["x-legenda"]);
    if (titulo === null || legenda === null) return reply.code(422).send({ error: "título ou legenda com codificação inválida" });
    if (!titulo || titulo.length > 200) return reply.code(422).send({ error: "título obrigatório, até 200 caracteres" });
    if (!legenda || legenda.length > LEGENDA_MAX) return reply.code(422).send({ error: `legenda obrigatória, até ${LEGENDA_MAX} caracteres` });
    const chave = typeof req.headers["x-chave"] === "string" ? req.headers["x-chave"] : "";
    if (!/^[A-Za-z0-9-]{8,64}$/.test(chave)) return reply.code(422).send({ error: "chave inválida (8 a 64 letras, números ou hífen)" });
    let horario: Date | null = null;
    const bruto = req.headers["x-horario"];
    if (typeof bruto === "string" && bruto !== "") {
      if (!/(Z|[+-]\d{2}:\d{2})$/i.test(bruto)) return reply.code(422).send({ error: "horário precisa trazer o fuso (ex.: 2026-11-13T13:00:00Z)" });
      horario = new Date(bruto);
      if (Number.isNaN(horario.getTime())) return reply.code(422).send({ error: "horário inválido" });
    }
    const arquivo = await salvarVideoImportado(req.body as Readable);
    try {
      const r = await importarVideo({ contaId: req.params.id, titulo, legenda, horario, chave, arquivo }, new Date());
      if (r.repetido) await descartarStagingImportado(arquivo);
      return reply.code(r.repetido ? 200 : 201).send(r);
    } catch (e) {
      await descartarStagingImportado(arquivo);
      throw e;
    }
  });

  app.get("/api/sistema", { config: { papel: "painel" } }, async () => sistema(new Date()));
}
