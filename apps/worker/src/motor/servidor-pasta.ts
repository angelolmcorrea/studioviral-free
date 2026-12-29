import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

// Servidor HTTP local, só durante o screenshot do carrossel. Aberto por file://, o HTML (escrito pela
// sessão, que lê a web) podia mostrar outro arquivo local num <iframe>/<img> e o conteúdo sair no PNG.
// Por http, o Chrome não carrega file:// e a CSP fecha o resto: só a própria pasta, data: e as fontes
// do Google que o modelo v4 usa (Archivo).
export const CSP =
  "default-src 'self' data: 'unsafe-inline'; img-src 'self' data:; font-src 'self' data: https://fonts.gstatic.com; " +
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'";

const TIPOS: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".woff": "font/woff",
  ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
};

export interface ServidorPasta { url: string; log: string[]; fechar: () => Promise<void> }

const dentro = (alvo: string, raiz: string) => {
  const rel = path.relative(raiz, alvo);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

// Caminho pedido -> arquivo real dentro de `raiz`, ou null. Recusa "..", barra invertida, unidade,
// caminho absoluto, byte nulo e link/junção que resolva para fora da pasta.
export async function resolverDentro(raizReal: string, urlPath: string): Promise<string | null> {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.split("?")[0]!);
  } catch {
    return null;
  }
  if (!rel.startsWith("/") || rel.startsWith("//") || /[\\\0:]/.test(rel)) return null;
  const partes = rel.slice(1).split("/");
  if (partes.some((p) => p === ".." || p === ".")) return null;
  const alvo = path.resolve(raizReal, ...partes);
  if (!dentro(alvo, raizReal)) return null;
  try {
    const real = await realpath(alvo);
    if (!dentro(real, raizReal)) return null;
    return (await stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

export async function servirPasta(raiz: string): Promise<ServidorPasta> {
  const raizReal = await realpath(raiz);
  const log: string[] = [];
  const srv = http.createServer((req, res) => {
    const responder = (status: number) => {
      log.push(`${status} ${req.url}`);
      res.writeHead(status, { "content-security-policy": CSP, "x-content-type-options": "nosniff" });
      res.end();
    };
    if (req.method !== "GET" && req.method !== "HEAD") return responder(405);
    void resolverDentro(raizReal, req.url ?? "/").then((arq) => {
      if (!arq) return responder(404);
      log.push(`200 ${req.url}`);
      res.writeHead(200, {
        "content-type": TIPOS[path.extname(arq).toLowerCase()] ?? "application/octet-stream",
        "content-security-policy": CSP,
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      });
      if (req.method === "HEAD") return res.end();
      createReadStream(arq).on("error", () => res.destroy()).pipe(res);
    });
  });
  await new Promise<void>((ok, erro) => {
    srv.once("error", erro);
    srv.listen(0, "127.0.0.1", () => ok());
  });
  const { port } = srv.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    log,
    fechar: () => new Promise<void>((ok) => {
      srv.closeAllConnections();
      srv.close(() => ok());
    }),
  };
}
