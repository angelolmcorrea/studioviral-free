import { randomBytes } from "node:crypto";
import { isIPv6 } from "node:net";
import type { FastifyRequest } from "fastify";
import { isProd } from "../config.js";
import * as usuariosDb from "../db/usuarios.js";
import type { UsuarioAtual } from "../types.js";

export const COOKIE_NOME = "sv_sessao";
export const SESSAO_DIAS = 30;
const TTL_MS = SESSAO_DIAS * 24 * 60 * 60 * 1000;

export function gerarToken(): string {
  return randomBytes(32).toString("base64url");
}

export function expiraEm(): Date {
  return new Date(Date.now() + TTL_MS);
}

export function cookieSessao(token: string): string {
  const p = [`${COOKIE_NOME}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${Math.floor(TTL_MS / 1000)}`];
  if (isProd) p.push("Secure");
  return p.join("; ");
}

export function cookieLimpo(): string {
  const p = [`${COOKIE_NOME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isProd) p.push("Secure");
  return p.join("; ");
}

export function lerCookie(header: string | undefined, nome: string): string | null {
  if (!header) return null;
  for (const par of header.split(";")) {
    const i = par.indexOf("=");
    if (i !== -1 && par.slice(0, i).trim() === nome) return par.slice(i + 1).trim() || null;
  }
  return null;
}

export async function resolverUsuario(req: FastifyRequest): Promise<UsuarioAtual | null> {
  const token = lerCookie(req.headers.cookie, COOKIE_NOME);
  if (!token) return null;
  return usuariosDb.buscarUsuarioDaSessao(token);
}

// Atrás do Caddy o IP real vem no último item do X-Forwarded-For.
export function clientIp(req: FastifyRequest): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.length > 0) {
    const partes = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (partes.length > 0) return partes[partes.length - 1]!;
  }
  return req.ip;
}

// Chave de limite por IP: IPv4 mapeado vira IPv4; IPv6 agrupa pelo /64 (um cliente controla o /64 inteiro).
export function chaveDeIp(ip: string): string {
  const mapeado = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapeado) return mapeado[1]!;
  if (!isIPv6(ip)) return ip;
  const [esq = "", dir = ""] = ip.split("::");
  const parte = (s: string): string[] => (s ? s.split(":") : []);
  const e = parte(esq);
  const d = ip.includes("::") ? parte(dir) : [];
  const hextets = ip.includes("::") ? [...e, ...Array(8 - e.length - d.length).fill("0"), ...d] : e;
  const quatro = hextets.slice(0, 4).map((h) => parseInt(h, 16).toString(16));
  return `${quatro.join(":")}::/64`;
}
