import http from "node:http";
import type { AddressInfo } from "node:net";

export interface Recebido { metodo: string; url: string; headers: http.IncomingHttpHeaders; corpo: Buffer }
export type Responder = (r: Recebido) => { status: number; json?: unknown; derrubar?: boolean };

// API falsa: grava o que chegou e responde o que o teste mandar. derrubar = corta a conexão sem resposta.
export async function servidorFalso(responder: Responder): Promise<{ url: string; recebidos: Recebido[]; fechar: () => Promise<void> }> {
  const recebidos: Recebido[] = [];
  const srv = http.createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (c: Buffer) => partes.push(c));
    req.on("end", () => {
      const r: Recebido = { metodo: req.method!, url: req.url!, headers: req.headers, corpo: Buffer.concat(partes) };
      recebidos.push(r);
      const out = responder(r);
      if (out.derrubar) {
        req.socket.destroy();
        return;
      }
      if (out.json === undefined) {
        res.writeHead(out.status);
        res.end();
        return;
      }
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
  const { port } = srv.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    recebidos,
    fechar: () => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); }),
  };
}
