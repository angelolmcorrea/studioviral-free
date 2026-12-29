import { createReadStream } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { BlocoPedido } from "../chat/parser.js";
import type { TurnoChat } from "../chat/prompt.js";

export type Formato = "carrossel" | "reel";
export type Modo = "ensaio" | "direto" | "veto" | "aprovar" | "desligado";

export interface PedidoWorker {
  id: string;
  tipo: "gerar_peca";
  tentativa: number;
  leaseAte: string;
  prazoLimite: string;
  conta: { id: string; nome: string; handle: string; modo: Modo };
  slot: { chave: string; formato: Formato; pilar: string };
  ocorrencia: { id: string; data: string; horario: string };
  briefing: string | null;
  design: {
    id: string; nome: string; motor: "carrossel";
    instrucoesMd: string; aviso: string | null;
    cores: "conta" | "design" | "so_destaque"; fontes: "conta" | "design"; exige: Array<"avatar" | "logo" | "fundos">;
  };
  // Perfil da conta (parte 1 do caminho C). Nenhum motor lê ainda; a parte 2 passa a usar.
  perfil?: {
    identidade: { corFundo: string; corTexto: string; corDestaque: string; corDestaque2: string; corNeutro: string; fonteTitulo: string; fonteCorpo: string } | null;
    ficha: { publico: string; tom: string; proibido: string; cta: string; idioma: string; assinatura?: string } | null;
    documentos: Array<{ titulo: string; conteudoMd: string }>;
    assets: Array<{ id: string; tipo: "logo" | "avatar" | "fundo"; mime: string; largura: number; altura: number }>;
    completo: boolean;
  };
}

export interface ItemHistorico {
  horario: string;
  formato: Formato | null;
  estado: string;
  titulo: string | null;
  tema: string | null;
  slug: string | null;
}

export interface DadosConclusao { titulo: string; legenda: string; post: Record<string, unknown>; midias: number }

// O que o worker decide com cada resposta (contrato do README da API):
// conflito (409) = parar e descartar; recusado (4xx) = bug do worker; instavel = 5xx ou rede.
// instavel com rede:true = a conexão caiu no meio do envio (não dá para saber se a API aplicou): não repetir upload.
// instavel com rede:false = 5xx ou falha ao conectar (nada foi enviado): seguro repetir.
export type Resposta<T> =
  | { tipo: "ok"; corpo: T }
  | { tipo: "vazio" }
  | { tipo: "conflito"; erro: string }
  | { tipo: "recusado"; status: number; erro: string }
  | { tipo: "instavel"; erro: string; rede: boolean };

export interface ApiWorker {
  sinal(versao: string): Promise<Resposta<{ ok: true }>>;
  pegar(): Promise<Resposta<{ pedido: PedidoWorker }>>;
  renovar(id: string, tentativa: number): Promise<Resposta<{ leaseAte: string }>>;
  falhar(id: string, tentativa: number, erro: string, definitivo: boolean): Promise<Resposta<{ estado: string }>>;
  // signal: abortado (renovar = 409) corta o envio em andamento e devolve conflito.
  subirMidia(id: string, tentativa: number, ordem: number, arquivo: string, contentType: string, bytes: number, signal?: AbortSignal): Promise<Resposta<{ bytes: number }>>;
  concluir(id: string, tentativa: number, d: DadosConclusao): Promise<Resposta<{ pecaId: string; estado: string }>>;
  historico(conta: string, dias: number): Promise<Resposta<{ pecas: ItemHistorico[] }>>;
  pegarChat(): Promise<Resposta<{ turno: TurnoChat }>>;
  responderChat(id: number, tentativa: number, texto: string, pedido: BlocoPedido | null): Promise<Resposta<{ ok: true }>>;
  falharChat(id: number, tentativa: number, erro: string): Promise<Resposta<{ estado: string }>>;
  pegarMiniatura(): Promise<Resposta<{ design: { id: string; nome: string; motor: "carrossel"; formato: Formato; instrucoesMd: string; } }>>;
  enviarMiniatura(id: string, png: Buffer): Promise<Resposta<{ ok: true }>>;
  falharMiniatura(id: string, erro: string): Promise<Resposta<{ ok: true }>>;
}

const TIMEOUT_MS = 30_000;
const TIMEOUT_UPLOAD_MS = 15 * 60_000;
const TIMEOUT_CONCLUIR_MS = 3 * 60_000; // a API calcula o sha256 de cada mídia

function interpretar<T>(status: number, texto: string): Resposta<T> {
  if (status === 204) return { tipo: "vazio" };
  let corpo: unknown = null;
  try {
    corpo = texto ? JSON.parse(texto) : null;
  } catch {
    /* corpo não-JSON (ex.: 502 do Caddy) */
  }
  const e = (corpo as { error?: unknown } | null)?.error;
  const erro = typeof e === "string" ? e : texto.slice(0, 300);
  if (status >= 200 && status < 300) return { tipo: "ok", corpo: corpo as T };
  if (status === 409) return { tipo: "conflito", erro };
  if (status >= 500) return { tipo: "instavel", erro: `HTTP ${status}: ${erro}`, rede: false };
  return { tipo: "recusado", status, erro };
}

export class ClienteApi implements ApiWorker {
  constructor(private readonly base: string, private readonly token: string) {}

  private async json<T>(metodo: "GET" | "POST" | "PUT", caminho: string, corpo?: unknown, timeoutMs = TIMEOUT_MS): Promise<Resposta<T>> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.token}` };
    if (corpo !== undefined) headers["content-type"] = "application/json";
    try {
      const r = await fetch(this.base + caminho, {
        method: metodo,
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return interpretar<T>(r.status, await r.text());
    } catch (e) {
      return { tipo: "instavel", erro: `rede: ${(e as Error).message}`, rede: true };
    }
  }

  // Asset da conta (avatar/logo/fundo) com o token do worker; erro de rede ou HTTP lança.
  async baixarAsset(contaId: string, assetId: string): Promise<Buffer> {
    const r = await fetch(`${this.base}/api/worker/contas/${encodeURIComponent(contaId)}/assets/${encodeURIComponent(assetId)}`, {
      headers: { authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }

  // PNG pequeno (teto de 2 MB na API) em memória: PUT image/png.
  private async png<T>(caminho: string, bytes: Buffer): Promise<Resposta<T>> {
    try {
      const r = await fetch(this.base + caminho, {
        method: "PUT",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "image/png" },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return interpretar<T>(r.status, await r.text());
    } catch (e) {
      return { tipo: "instavel", erro: `rede: ${(e as Error).message}`, rede: true };
    }
  }

  // Upload por node:http: controla o content-length e devolve a queda da conexão como erro de rede
  // (atrás do Caddy um 413 pode chegar assim; o executor não repete upload caído).
  private arquivo<T>(caminho: string, arq: string, tipo: string, bytes: number, signal?: AbortSignal): Promise<Resposta<T>> {
    return new Promise((resolve) => {
      const abortado: Resposta<T> = { tipo: "conflito", erro: "envio abortado: o pedido não é mais desta tentativa" };
      if (signal?.aborted) {
        resolve(abortado);
        return;
      }
      let feito = false;
      const fim = (r: Resposta<T>) => {
        if (!feito) {
          feito = true;
          signal?.removeEventListener("abort", aoAbortar);
          resolve(r);
        }
      };
      function aoAbortar() {
        fim(abortado);
        req.destroy();
      }
      const url = new URL(this.base + caminho);
      const mod = url.protocol === "https:" ? https : http;
      const req = mod.request(
        url,
        {
          method: "PUT",
          agent: false, // sem keep-alive: socket velho reaproveitado viraria ECONNRESET (rede:true)
          timeout: TIMEOUT_UPLOAD_MS,
          headers: { authorization: `Bearer ${this.token}`, "content-type": tipo, "content-length": String(bytes) },
        },
        (res) => {
          const partes: Buffer[] = [];
          res.on("data", (c: Buffer) => partes.push(c));
          res.on("end", () => fim(interpretar<T>(res.statusCode ?? 0, Buffer.concat(partes).toString("utf8"))));
          res.on("error", (e) => fim({ tipo: "instavel", erro: `rede: ${e.message}`, rede: true }));
          res.on("close", () => fim({ tipo: "instavel", erro: "rede: conexão fechada sem resposta", rede: true }));
        },
      );
      signal?.addEventListener("abort", aoAbortar, { once: true });
      req.on("timeout", () => req.destroy(new Error("timeout do upload")));
      req.on("error", (e) => {
        // Falha ao conectar: nenhum corpo saiu, repetir é seguro.
        const code = (e as NodeJS.ErrnoException).code ?? "";
        const antesDoEnvio = code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EAI_AGAIN";
        fim({ tipo: "instavel", erro: `rede: ${code ? `${code} ` : ""}${e.message}`, rede: !antesDoEnvio });
      });
      const caiu = () => fim({ tipo: "instavel", erro: "rede: conexão fechada sem resposta", rede: true });
      req.on("close", caiu);
      createReadStream(arq).on("error", (e) => req.destroy(e)).pipe(req);
    });
  }

  sinal(versao: string) {
    return this.json<{ ok: true }>("POST", "/api/worker/sinal", { versao });
  }
  pegar() {
    return this.json<{ pedido: PedidoWorker }>("POST", "/api/worker/pedidos/pegar");
  }
  renovar(id: string, tentativa: number) {
    return this.json<{ leaseAte: string }>("POST", `/api/worker/pedidos/${id}/renovar?tentativa=${tentativa}`);
  }
  falhar(id: string, tentativa: number, erro: string, definitivo: boolean) {
    return this.json<{ estado: string }>("POST", `/api/worker/pedidos/${id}/falhar?tentativa=${tentativa}`, {
      erro: erro.slice(0, 2000), definitivo,
    });
  }
  subirMidia(id: string, tentativa: number, ordem: number, arquivo: string, contentType: string, bytes: number, signal?: AbortSignal) {
    return this.arquivo<{ bytes: number }>(`/api/worker/pedidos/${id}/midia/${ordem}?tentativa=${tentativa}`, arquivo, contentType, bytes, signal);
  }
  concluir(id: string, tentativa: number, d: DadosConclusao) {
    return this.json<{ pecaId: string; estado: string }>("POST", `/api/worker/pedidos/${id}/concluir?tentativa=${tentativa}`, d, TIMEOUT_CONCLUIR_MS);
  }
  historico(conta: string, dias: number) {
    return this.json<{ pecas: ItemHistorico[] }>("GET", `/api/worker/historico?conta=${encodeURIComponent(conta)}&dias=${dias}`);
  }
  pegarChat() {
    return this.json<{ turno: TurnoChat }>("POST", "/api/worker/chat/pegar");
  }
  responderChat(id: number, tentativa: number, texto: string, pedido: BlocoPedido | null) {
    return this.json<{ ok: true }>("POST", `/api/worker/chat/${id}/responder?tentativa=${tentativa}`, pedido ? { texto, pedido } : { texto });
  }
  falharChat(id: number, tentativa: number, erro: string) {
    return this.json<{ estado: string }>("POST", `/api/worker/chat/${id}/falhar?tentativa=${tentativa}`, { erro: erro.slice(0, 2000) });
  }
  pegarMiniatura() {
    return this.json<{ design: { id: string; nome: string; motor: "carrossel"; formato: Formato; instrucoesMd: string; } }>("POST", "/api/worker/miniaturas/pegar");
  }
  enviarMiniatura(id: string, png: Buffer) {
    return this.png<{ ok: true }>(`/api/worker/designs/${id}/miniatura`, png);
  }
  falharMiniatura(id: string, erro: string) {
    return this.json<{ ok: true }>("POST", `/api/worker/designs/${id}/miniatura-falhou`, { erro: erro.slice(0, 2000) });
  }
}
