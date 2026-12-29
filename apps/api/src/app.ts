import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest, type FastifyServerOptions } from "fastify";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import { config, isProd } from "./config.js";
import { redigirUrl } from "./lib/log.js";
import { registrarGate } from "./lib/gate.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { workerRoutes } from "./routes/worker.js";
import { painelRoutes } from "./routes/painel.js";
import { chatRoutes } from "./routes/chat.js";
import { metricasRoutes } from "./routes/metricas.js";
import { metricasYoutubeRoutes } from "./routes/metricas-youtube.js";
import { publicoRoutes } from "./routes/publico.js";
import { paginasLegaisRoutes } from "./routes/paginas-legais.js";
import { usuariosRoutes } from "./routes/usuarios.js";
import { contasAdminRoutes } from "./routes/contas-admin.js";
import { designsRoutes } from "./routes/designs.js";
import { perfilRoutes } from "./routes/perfil.js";
import { criarClienteIg, type ClienteIg } from "./instagram/cliente.js";
import { tiktokRoutes } from "./routes/tiktok.js";
import { criarClienteTikTok, type ClienteTikTok } from "./tiktok/cliente.js";
import { youtubeRoutes } from "./routes/youtube.js";
import { criarClienteYoutube, type ClienteYoutube } from "./youtube/cliente.js";
import "./types.js";

// JSON.parse sem as chaves que servem a prototype pollution (como o parser padrão do Fastify).
export function lerJsonSeguro(texto: string): unknown {
  return JSON.parse(texto, (k, v) => (k === "__proto__" || k === "constructor" ? undefined : v));
}

// Serializador de request do log: igual ao padrão do pino, mas sem o token do link público de mídia.
export const serializers = {
  req: (req: FastifyRequest) => ({
    method: req.method,
    url: redigirUrl(req.url),
    host: req.headers.host,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort,
  }),
};

// logStream: só para testes que conferem o que vai para o log.
export interface OpcoesApp { ig?: ClienteIg; tiktok?: ClienteTikTok; youtube?: ClienteYoutube; logStream?: NodeJS.WritableStream }

export function buildApp(opcoes: OpcoesApp = {}): FastifyInstance {
  const logger: FastifyServerOptions["logger"] =
    opcoes.logStream
      ? { serializers, stream: opcoes.logStream }
      : process.env.NODE_ENV === "test"
      ? false
      : isProd
        ? { serializers }
        : { serializers, transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } } };
  const app = Fastify({ bodyLimit: 1024 * 1024, logger });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = typeof err.statusCode === "number" && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    // `mensagemSegura`: erro 5xx de propósito (ex.: a Meta não respondeu) cuja mensagem pode ir ao cliente.
    const expor = status < 500 || (err as { mensagemSegura?: boolean }).mensagemSegura === true;
    return reply.code(status).send({ error: expor ? err.message : "erro interno" });
  });

  // Corpo JSON vazio vale {}; malformado responde 400.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const texto = String(body);
    if (!texto.trim()) return done(null, {});
    try {
      done(null, lerJsonSeguro(texto));
    } catch {
      done(Object.assign(new Error("JSON inválido"), { statusCode: 400 }), undefined);
    }
  });

  registrarGate(app);

  // O painel é interno: nada dele (nem da API) deve ir para buscador.
  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("x-robots-tag", "noindex, nofollow");
    return payload;
  });
  app.register(healthRoutes);
  app.register(authRoutes);
  app.register(workerRoutes);
  app.register(painelRoutes);
  app.register(chatRoutes);
  app.register(metricasRoutes);
  app.register(metricasYoutubeRoutes);
  app.register(publicoRoutes);
  app.register(paginasLegaisRoutes);
  app.register(usuariosRoutes);
  app.register(designsRoutes);
  app.register(perfilRoutes);
  app.register(contasAdminRoutes, { ig: opcoes.ig ?? criarClienteIg() });
  app.register(tiktokRoutes, {
    tiktok: opcoes.tiktok ?? criarClienteTikTok({
      clientKey: config.tiktokClientKey, clientSecret: config.tiktokClientSecret, redirectUri: config.tiktokRedirectUri,
    }),
  });
  app.register(youtubeRoutes, {
    youtube: opcoes.youtube ?? criarClienteYoutube({
      clientId: config.youtubeClientId, clientSecret: config.youtubeClientSecret, redirectUri: config.youtubeRedirectUri,
    }),
  });

  if (config.webDistDir) {
    const raiz = path.resolve(config.webDistDir);
    const dirAssets = path.join(raiz, "assets") + path.sep;
    app.register(fastifyStatic, {
      root: raiz,
      dotfiles: "deny",
      cacheControl: false, // senão o plugin sobrescreve o cache-control de setHeaders
      // Só os assets do Vite (sob /assets/, com hash no nome) ficam em cache longo; o resto revalida.
      setHeaders: (res, caminho) => {
        res.setHeader("cache-control", path.resolve(caminho).startsWith(dirAssets) ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
  }

  // Rota do painel (GET, fora de /api, sem extensão) recebe o index.html; o resto é 404 JSON.
  app.setNotFoundHandler((req, reply) => {
    const pathname = req.url.split("?")[0] ?? "";
    const ehPaginaDoPainel =
      Boolean(config.webDistDir) &&
      (req.method === "GET" || req.method === "HEAD") &&
      pathname !== "/api" &&
      !pathname.startsWith("/api/") &&
      path.extname(pathname) === "";
    if (ehPaginaDoPainel) {
      reply.header("cache-control", "no-cache");
      return reply.sendFile("index.html");
    }
    return reply.code(404).send({ error: "não encontrado" });
  });

  return app;
}
