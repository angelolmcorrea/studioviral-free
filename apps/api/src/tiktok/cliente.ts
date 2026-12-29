// Content Posting API do TikTok (v2). Mesmas ideias do cliente do Instagram: erro tipado, sem token em mensagem.
import type { Parte } from "./regras.js";

export const TT_BASE = "https://open.tiktokapis.com/v2";
const TT_AUTORIZAR = "https://www.tiktok.com/v2/auth/authorize/";

export type StatusTikTok = "PROCESSING_UPLOAD" | "PROCESSING_DOWNLOAD" | "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" | "FAILED";
const STATUS: readonly StatusTikTok[] = ["PROCESSING_UPLOAD", "PROCESSING_DOWNLOAD", "SEND_TO_USER_INBOX", "PUBLISH_COMPLETE", "FAILED"];
const CODIGOS_TOKEN_INVALIDO = new Set(["access_token_invalid", "invalid_grant", "scope_not_authorized"]);

export class ErroTikTok extends Error {
  constructor(mensagem: string, readonly codigo: string | null, readonly http: number | null) {
    super(mensagem);
    this.name = "ErroTikTok";
  }
  get tokenInvalido(): boolean {
    return this.codigo !== null && CODIGOS_TOKEN_INVALIDO.has(this.codigo);
  }
  // Sem resposta ou 5xx: não dá para saber se o TikTok executou o pedido.
  get incerto(): boolean {
    return this.http === null || this.http >= 500;
  }
}

export interface TokensTikTok {
  accessToken: string; refreshToken: string; openId: string; accessExpiraEmSeg: number; refreshExpiraEmSeg: number;
}
export interface PedidoVideo { titulo: string; privacidade: string; tamanho: number; tamanhoParte: number; partes: number }
// Rascunho: o TikTok não aceita legenda nem privacidade aqui; quem posta define as duas no app.
export type PedidoRascunho = Pick<PedidoVideo, "tamanho" | "tamanhoParte" | "partes">;
export interface ParteEnvio extends Parte { total: number; dados: Buffer }

export interface ClienteTikTok {
  autorizarUrl(state: string): string;
  trocarCodigo(code: string): Promise<TokensTikTok>;
  renovar(refreshToken: string): Promise<TokensTikTok>;
  creatorInfo(token: string): Promise<{ privacidades: string[] }>;
  iniciarVideo(token: string, p: PedidoVideo): Promise<{ publishId: string; uploadUrl: string }>;
  iniciarRascunho(token: string, p: PedidoRascunho): Promise<{ publishId: string; uploadUrl: string }>;
  enviarParte(uploadUrl: string, p: ParteEnvio): Promise<void>;
  status(token: string, publishId: string): Promise<{ status: StatusTikTok; motivo: string }>;
}

export interface OpcoesTikTok { clientKey: string; clientSecret: string; redirectUri: string }

export function criarClienteTikTok(o: OpcoesTikTok, f: typeof fetch = fetch, timeoutMs = 30_000): ClienteTikTok {
  async function ler(r: Response, rotulo: string): Promise<{ texto: string; corpo: unknown }> {
    let texto: string;
    try {
      texto = await r.text();
    } catch (e) {
      throw new ErroTikTok(`TikTok API [${rotulo}]: resposta cortada (${e instanceof Error ? e.message : String(e)})`, null, null);
    }
    let corpo: unknown = null;
    try {
      corpo = texto ? JSON.parse(texto) : null;
    } catch {
      /* corpo que não é JSON: a mensagem usa o texto cru */
    }
    return { texto, corpo };
  }

  // Erro de API: {error:{code,message}} (code "ok" = sucesso). Erro OAuth: {error:"codigo", error_description}.
  function extrairErro(corpo: unknown): { codigo: string; mensagem: string } | null {
    const e = (corpo as { error?: unknown } | null)?.error;
    if (e === undefined || e === null) return null;
    if (typeof e === "string") return { codigo: e, mensagem: String((corpo as { error_description?: unknown }).error_description ?? e) };
    const obj = e as { code?: unknown; message?: unknown };
    const codigo = String(obj.code ?? "");
    return codigo === "ok" || codigo === "" ? null : { codigo, mensagem: String(obj.message ?? codigo) };
  }

  async function chamar<T>(rotulo: string, url: string, init: RequestInit): Promise<T> {
    let r: Response;
    try {
      r = await f(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new ErroTikTok(`TikTok API [${rotulo}]: sem resposta (${e instanceof Error ? e.message : String(e)})`, null, null);
    }
    const { texto, corpo } = await ler(r, rotulo);
    const erro = extrairErro(corpo);
    if (!r.ok || erro) {
      const msg = erro?.mensagem ?? (texto.slice(0, 300) || `HTTP ${r.status}`);
      throw new ErroTikTok(`TikTok API [${rotulo}]: ${msg}${erro ? ` (${erro.codigo})` : ""}`, erro?.codigo ?? null, r.status);
    }
    if (corpo === null || typeof corpo !== "object") throw new ErroTikTok(`TikTok API [${rotulo}]: resposta vazia`, null, r.status);
    return corpo as T;
  }

  const comToken = (token: string, corpo: unknown): RequestInit => ({
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(corpo),
  });

  async function oauth(rotulo: string, campos: Record<string, string>): Promise<TokensTikTok> {
    const form = new URLSearchParams({ client_key: o.clientKey, client_secret: o.clientSecret, ...campos });
    const r = await chamar<{ access_token?: unknown; refresh_token?: unknown; open_id?: unknown; expires_in?: unknown; refresh_expires_in?: unknown }>(
      rotulo, `${TT_BASE}/oauth/token/`,
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString() },
    );
    if (typeof r.access_token !== "string" || typeof r.refresh_token !== "string" || typeof r.open_id !== "string") {
      throw new ErroTikTok(`TikTok API [${rotulo}]: resposta sem token`, null, 200);
    }
    return {
      accessToken: r.access_token, refreshToken: r.refresh_token, openId: r.open_id,
      accessExpiraEmSeg: Number(r.expires_in ?? 86_400), refreshExpiraEmSeg: Number(r.refresh_expires_in ?? 31_536_000),
    };
  }

  return {
    autorizarUrl(state) {
      const p = new URLSearchParams({
        client_key: o.clientKey, scope: "user.info.basic,video.publish,video.upload", response_type: "code", redirect_uri: o.redirectUri, state,
      });
      return `${TT_AUTORIZAR}?${p.toString()}`;
    },
    trocarCodigo: (code) => oauth("token", { grant_type: "authorization_code", code, redirect_uri: o.redirectUri }),
    renovar: (refreshToken) => oauth("refresh", { grant_type: "refresh_token", refresh_token: refreshToken }),
    async creatorInfo(token) {
      const r = await chamar<{ data?: { privacy_level_options?: unknown } }>("creator_info", `${TT_BASE}/post/publish/creator_info/query/`, comToken(token, {}));
      const op = r.data?.privacy_level_options;
      return { privacidades: Array.isArray(op) ? op.map(String) : [] };
    },
    async iniciarVideo(token, p) {
      const r = await chamar<{ data?: { publish_id?: unknown; upload_url?: unknown } }>("init", `${TT_BASE}/post/publish/video/init/`, comToken(token, {
        post_info: { title: p.titulo, privacy_level: p.privacidade },
        source_info: { source: "FILE_UPLOAD", video_size: p.tamanho, chunk_size: p.tamanhoParte, total_chunk_count: p.partes },
      }));
      const d = r.data;
      if (typeof d?.publish_id !== "string" || typeof d.upload_url !== "string") throw new ErroTikTok("TikTok API [init]: resposta sem publish_id", null, 200);
      return { publishId: d.publish_id, uploadUrl: d.upload_url };
    },
    async iniciarRascunho(token, p) {
      const r = await chamar<{ data?: { publish_id?: unknown; upload_url?: unknown } }>("init rascunho", `${TT_BASE}/post/publish/inbox/video/init/`, comToken(token, {
        source_info: { source: "FILE_UPLOAD", video_size: p.tamanho, chunk_size: p.tamanhoParte, total_chunk_count: p.partes },
      }));
      const d = r.data;
      if (typeof d?.publish_id !== "string" || typeof d.upload_url !== "string") throw new ErroTikTok("TikTok API [init rascunho]: resposta sem publish_id", null, 200);
      return { publishId: d.publish_id, uploadUrl: d.upload_url };
    },
    async enviarParte(uploadUrl, p) {
      let r: Response;
      try {
        r = await f(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4", "Content-Length": String(p.dados.length), "Content-Range": `bytes ${p.inicio}-${p.fim}/${p.total}` },
          body: new Uint8Array(p.dados),
          signal: AbortSignal.timeout(Math.max(timeoutMs, 120_000)),
        });
      } catch (e) {
        throw new ErroTikTok(`TikTok API [upload]: sem resposta (${e instanceof Error ? e.message : String(e)})`, null, null);
      }
      if (r.status !== 201 && r.status !== 206) {
        const t = (await r.text().catch(() => "")).slice(0, 200);
        throw new ErroTikTok(`TikTok API [upload]: HTTP ${r.status} ${t}`.trim(), null, r.status);
      }
    },
    async status(token, publishId) {
      const r = await chamar<{ data?: { status?: unknown; fail_reason?: unknown } }>("status", `${TT_BASE}/post/publish/status/fetch/`, comToken(token, { publish_id: publishId }));
      const s = String(r.data?.status ?? "");
      if (!STATUS.includes(s as StatusTikTok)) throw new ErroTikTok(`TikTok API [status]: status desconhecido '${s}'`, null, 200);
      return { status: s as StatusTikTok, motivo: String(r.data?.fail_reason ?? "") };
    },
  };
}
