import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { resolverUsuario } from "./auth.js";
import type { Papel } from "../types.js";

const PAPEIS: readonly Papel[] = ["publico", "painel", "worker"];

const ehRotaApi = (url: string): boolean => url === "/api" || url.startsWith("/api/");
const ehRotaWorker = (url: string): boolean => url === "/api/worker" || url.startsWith("/api/worker/");

// Papel declarado de cada rota /api registrada. Usado pelo teste de permissões.
export const rotasApi = new Map<string, Papel>();

export function workerAutenticado(req: FastifyRequest): boolean {
  if (!config.workerTokenSha256) return false;
  const h = req.headers.authorization;
  if (typeof h !== "string" || !h.startsWith("Bearer ")) return false;
  const token = h.slice(7).trim();
  if (!token) return false;
  const calc = createHash("sha256").update(token).digest();
  const esperado = Buffer.from(config.workerTokenSha256, "hex");
  return calc.length === esperado.length && timingSafeEqual(calc, esperado);
}

// Rotas que o usuário com senha provisória ainda pode usar (o logout é público e já passa).
const LIBERADAS_NA_TROCA = new Set(["GET /api/me", "POST /api/senha"]);

export function registrarGate(app: FastifyInstance): void {
  // Negado por padrão: rota de /api sem papel válido derruba a subida do servidor.
  app.addHook("onRoute", (rota) => {
    if (!ehRotaApi(rota.url)) return;
    const papel = rota.config?.papel;
    const nome = `${String(rota.method)} ${rota.url}`;
    if (!papel) throw new Error(`rota ${nome} sem config.papel`);
    if (!PAPEIS.includes(papel)) throw new Error(`rota ${nome} com config.papel inválido`);
    // Worker só em /api/worker/ e /api/worker/ só para o worker: a fronteira fica visível na URL.
    if ((papel === "worker") !== ehRotaWorker(rota.url)) {
      throw new Error(`rota ${nome} fora do prefixo do papel ${papel}`);
    }
    for (const m of [rota.method].flat()) if (m !== "HEAD") rotasApi.set(`${m} ${rota.url}`, papel);
  });

  // A decisão usa a rota casada pelo router (já decodificada), nunca req.url cru.
  app.addHook("onRequest", async (req, reply) => {
    const rota = req.routeOptions.url;
    if (!rota || !ehRotaApi(rota)) return;
    const papel = req.routeOptions.config.papel;
    if (papel === "worker") {
      if (!workerAutenticado(req)) return reply.code(401).send({ error: "não autenticado" });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      const site = req.headers["sec-fetch-site"];
      if (site === "same-site" || site === "cross-site") return reply.code(403).send({ error: "origem não permitida" });
    }
    if (papel === "publico") return;
    const usuario = await resolverUsuario(req);
    if (!usuario) return reply.code(401).send({ error: "não autenticado" });
    req.usuario = usuario;
    if (usuario.trocarSenha && !LIBERADAS_NA_TROCA.has(`${req.method} ${rota}`)) {
      return reply.code(403).send({ error: "troque a senha para continuar" });
    }
  });
}
