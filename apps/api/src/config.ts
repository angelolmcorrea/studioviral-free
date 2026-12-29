import path from "node:path";
import dotenv from "dotenv";
import { erroDeConfig } from "./config-regras.js";

dotenv.config({ quiet: true });

export const isProd = process.env.NODE_ENV === "production";

export const config = {
  port: Number(process.env.PORT || 3024),
  // Quem expõe a API é o servidor web na frente dela (Caddy, Nginx). Evite 0.0.0.0: abriria a porta para a rede toda.
  host: process.env.HOST || "127.0.0.1",
  databaseUrl: process.env.DATABASE_URL || "",
  mediaDir: path.resolve(process.env.MEDIA_DIR || "./media"),
  // sha256 (hex) do token do worker; vazio = rotas do worker sempre 401.
  workerTokenSha256: (process.env.WORKER_TOKEN_SHA256 || "").trim().toLowerCase(),
  // Endereço público da API (https://studioviral.exemplo.com.br): a Meta busca a mídia por ele.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, ""),
  // Tokens do Instagram (um arquivo por conta, permissão 600). Fora do banco e do Git.
  secretsDir: path.resolve(process.env.SECRETS_DIR || "./secrets"),
  // https://ntfy.sh/<tópico aleatório longo>; vazio = sem aviso no celular.
  ntfyUrl: (process.env.NTFY_URL || "").trim(),
  // Quem opera esta instalação e o e-mail de contato: aparecem em /privacidade e /termos (exigidas por TikTok e Google).
  operadorNome: (process.env.OPERADOR_NOME || "").trim(),
  operadorContato: (process.env.OPERADOR_CONTATO || "").trim(),
  // Build do painel (apps/web/dist). Vazio = a API não serve o painel (em dev quem serve é o Vite).
  webDistDir: (process.env.WEB_DIST_DIR || "").trim(),
  // Ping do healthchecks.io a cada volta boa do relógio. Vazio = sem monitor externo. É segredo.
  healthcheckUrl: (process.env.HEALTHCHECK_URL || "").trim(),
  // TikTok (Content Posting API). Vazio = ninguém conecta conta; contas já conectadas seguem pelo arquivo de token.
  tiktokClientKey: (process.env.TIKTOK_CLIENT_KEY || "").trim(),
  tiktokClientSecret: (process.env.TIKTOK_CLIENT_SECRET || "").trim(),
  // Igual ao cadastrado no app do TikTok: https://studioviral.exemplo.com.br/api/tiktok/callback
  tiktokRedirectUri: (process.env.TIKTOK_REDIRECT_URI || "").trim(),
  // SELF_ONLY até a auditoria do app; depois PUBLIC_TO_EVERYONE.
  tiktokPrivacidade: (process.env.TIKTOK_PRIVACIDADE || "SELF_ONLY").trim(),
  // YouTube Data API v3. Vazio = ninguém conecta conta; contas já conectadas seguem pelo arquivo de token.
  youtubeClientId: (process.env.YOUTUBE_CLIENT_ID || "").trim(),
  youtubeClientSecret: (process.env.YOUTUBE_CLIENT_SECRET || "").trim(),
  // Igual ao cadastrado no cliente OAuth: https://studioviral.exemplo.com.br/api/youtube/callback
  youtubeRedirectUri: (process.env.YOUTUBE_REDIRECT_URI || "").trim(),
  // 'private' até a auditoria do projeto no Google; depois 'public'.
  youtubePrivacidade: (process.env.YOUTUBE_PRIVACIDADE || "private").trim(),
  // Cota diária do projeto (padrão do Google: 10000). Sobe quando o aumento for aprovado.
  youtubeCotaDia: Number(process.env.YOUTUBE_COTA_DIA || 10_000),
};

if (!config.databaseUrl) throw new Error("DATABASE_URL não definido");
if (!Number.isInteger(config.port) || config.port <= 0) throw new Error("PORT inválida");
if (config.workerTokenSha256 && !/^[0-9a-f]{64}$/.test(config.workerTokenSha256)) {
  throw new Error("WORKER_TOKEN_SHA256 inválido (esperado sha256 em hex)");
}
if (config.publicBaseUrl && !/^https:\/\/[^/]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.publicBaseUrl)) {
  throw new Error("PUBLIC_BASE_URL inválido (https://dominio, sem caminho)");
}

const erro = erroDeConfig({ prod: isProd, publicBaseUrl: config.publicBaseUrl, healthcheckUrl: config.healthcheckUrl });
if (erro) throw new Error(erro);
if (!["SELF_ONLY", "PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR"].includes(config.tiktokPrivacidade)) {
  throw new Error("TIKTOK_PRIVACIDADE inválida");
}
if (!["private", "unlisted", "public"].includes(config.youtubePrivacidade)) {
  throw new Error("YOUTUBE_PRIVACIDADE inválida");
}
if (!Number.isInteger(config.youtubeCotaDia) || config.youtubeCotaDia <= 0) {
  throw new Error("YOUTUBE_COTA_DIA inválida");
}
