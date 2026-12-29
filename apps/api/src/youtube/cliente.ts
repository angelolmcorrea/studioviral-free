// YouTube Data API v3 + OAuth do Google. Mesmas ideias do cliente do TikTok: erro tipado, sem token em mensagem.
import type { Parte } from "./regras.js";

const YT_AUTORIZAR = "https://accounts.google.com/o/oauth2/v2/auth";
const YT_OAUTH = "https://oauth2.googleapis.com/token";
const YT_API = "https://www.googleapis.com/youtube/v3";
const YT_REVOGAR = "https://oauth2.googleapis.com/revoke";
const YT_UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";
const ESCOPO_UPLOAD = "https://www.googleapis.com/auth/youtube.upload";
const ESCOPOS = `${ESCOPO_UPLOAD} https://www.googleapis.com/auth/youtube.readonly`;
const CODIGOS_TOKEN_INVALIDO = new Set(["invalid_grant", "authError", "invalid_token"]);
const CODIGOS_COTA = new Set(["quotaExceeded", "dailyLimitExceeded", "uploadLimitExceeded"]);

export class ErroYoutube extends Error {
  constructor(mensagem: string, readonly codigo: string | null, readonly http: number | null) {
    super(mensagem);
    this.name = "ErroYoutube";
  }
  get tokenInvalido(): boolean {
    return this.http === 401 || (this.codigo !== null && CODIGOS_TOKEN_INVALIDO.has(this.codigo));
  }
  get cotaEstourada(): boolean {
    return this.codigo !== null && CODIGOS_COTA.has(this.codigo);
  }
  // Sem resposta ou 5xx: não dá para saber se o Google executou o pedido.
  get incerto(): boolean {
    return this.http === null || this.http >= 500;
  }
}

export interface TokensYoutube { accessToken: string; refreshToken: string | null; accessExpiraEmSeg: number }
export interface CanalYoutube { id: string; nome: string }
export interface EstatisticasYoutube { views: number; curtidas: number | null; comentarios: number | null }
export interface PedidoVideoYt { titulo: string; descricao: string; privacidade: string; tamanho: number }
export interface ParteEnvioYt extends Parte { total: number; dados: Buffer }
export type ProgressoSessao = { completo: true; videoId: string; privacidade: string } | { completo: false; recebidos: number };

export interface ClienteYoutube {
  autorizarUrl(state: string): string;
  trocarCodigo(code: string): Promise<TokensYoutube & { refreshToken: string }>;
  renovar(refreshToken: string): Promise<TokensYoutube>;
  canal(token: string): Promise<CanalYoutube>;
  estatisticas(token: string, ids: string[]): Promise<Map<string, EstatisticasYoutube>>;
  revogar(token: string): Promise<void>;
  abrirSessao(token: string, p: PedidoVideoYt): Promise<string>;
  consultarSessao(sessionUrl: string, tamanho: number): Promise<ProgressoSessao>;
  enviarParte(sessionUrl: string, p: ParteEnvioYt): Promise<ProgressoSessao>;
}

export interface OpcoesYoutube { clientId: string; clientSecret: string; redirectUri: string }

export function criarClienteYoutube(o: OpcoesYoutube, f: typeof fetch = fetch, timeoutMs = 30_000): ClienteYoutube {
  // Erro de API: {error:{code,message,errors:[{reason}]}}. Erro OAuth: {error:"codigo", error_description}.
  function extrairErro(corpo: unknown): { codigo: string; mensagem: string } | null {
    const e = (corpo as { error?: unknown } | null)?.error;
    if (e === undefined || e === null) return null;
    if (typeof e === "string") return { codigo: e, mensagem: String((corpo as { error_description?: unknown }).error_description ?? e) };
    const obj = e as { message?: unknown; errors?: Array<{ reason?: unknown }> };
    const codigo = String(obj.errors?.[0]?.reason ?? "");
    return { codigo, mensagem: String(obj.message ?? (codigo || "erro")) };
  }

  async function pedir(rotulo: string, url: string, init: RequestInit, timeout = timeoutMs): Promise<{ r: Response; texto: string; corpo: unknown }> {
    let r: Response;
    try {
      r = await f(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      throw new ErroYoutube(`YouTube API [${rotulo}]: sem resposta (${e instanceof Error ? e.message : String(e)})`, null, null);
    }
    let texto = "";
    try {
      texto = await r.text();
    } catch (e) {
      throw new ErroYoutube(`YouTube API [${rotulo}]: resposta cortada (${e instanceof Error ? e.message : String(e)})`, null, null);
    }
    let corpo: unknown = null;
    try {
      corpo = texto ? JSON.parse(texto) : null;
    } catch {
      /* corpo que não é JSON: a mensagem usa o texto cru */
    }
    return { r, texto, corpo };
  }

  function falhar(rotulo: string, r: Response, texto: string, corpo: unknown): never {
    const e = extrairErro(corpo);
    const msg = e?.mensagem ?? (texto.slice(0, 300) || `HTTP ${r.status}`);
    throw new ErroYoutube(`YouTube API [${rotulo}]: ${msg}${e?.codigo ? ` (${e.codigo})` : ""}`, e?.codigo || null, r.status);
  }

  async function json<T>(rotulo: string, url: string, init: RequestInit): Promise<T> {
    const { r, texto, corpo } = await pedir(rotulo, url, init);
    if (!r.ok || extrairErro(corpo)) falhar(rotulo, r, texto, corpo);
    if (corpo === null || typeof corpo !== "object") throw new ErroYoutube(`YouTube API [${rotulo}]: resposta vazia`, null, r.status);
    return corpo as T;
  }

  const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

  async function oauth(rotulo: string, campos: Record<string, string>): Promise<{ tokens: TokensYoutube; scope: string }> {
    const form = new URLSearchParams({ client_id: o.clientId, client_secret: o.clientSecret, ...campos });
    const r = await json<{ access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; scope?: unknown }>(
      rotulo, YT_OAUTH, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString() },
    );
    if (typeof r.access_token !== "string") throw new ErroYoutube(`YouTube API [${rotulo}]: resposta sem token`, null, 200);
    return {
      tokens: {
        accessToken: r.access_token,
        refreshToken: typeof r.refresh_token === "string" ? r.refresh_token : null,
        accessExpiraEmSeg: Number(r.expires_in ?? 3600),
      },
      scope: typeof r.scope === "string" ? r.scope : "",
    };
  }

  // 200/201 = vídeo criado; 308 = faltam bytes (o Range diz quantos chegaram); 404/410 = sessão perdida.
  function lerProgresso(rotulo: string, r: Response, texto: string, corpo: unknown): ProgressoSessao {
    if (r.status === 308) {
      const m = /bytes=0-(\d+)/.exec(r.headers.get("Range") ?? "");
      return { completo: false, recebidos: m ? Number(m[1]) + 1 : 0 };
    }
    if (r.status === 200 || r.status === 201) {
      const v = corpo as { id?: unknown; status?: { privacyStatus?: unknown } } | null;
      if (typeof v?.id !== "string") throw new ErroYoutube(`YouTube API [${rotulo}]: resposta sem id do vídeo (o vídeo pode ter sido criado)`, "resposta_sem_id", null);
      return { completo: true, videoId: v.id, privacidade: String(v.status?.privacyStatus ?? "") };
    }
    if (r.status === 404 || r.status === 410) throw new ErroYoutube(`YouTube API [${rotulo}]: a sessão de upload não existe mais`, "sessao_perdida", r.status);
    return falhar(rotulo, r, texto, corpo);
  }

  return {
    autorizarUrl(state) {
      const p = new URLSearchParams({
        client_id: o.clientId, redirect_uri: o.redirectUri, response_type: "code", scope: ESCOPOS,
        access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
      });
      return `${YT_AUTORIZAR}?${p.toString()}`;
    },
    async trocarCodigo(code) {
      const { tokens: t, scope } = await oauth("token", { grant_type: "authorization_code", code, redirect_uri: o.redirectUri });
      // O usuário pode desmarcar a permissão de upload na tela do Google: sem ela a conta nunca publicaria.
      if (!scope.split(/\s+/).includes(ESCOPO_UPLOAD)) throw new ErroYoutube("YouTube API [token]: a permissão de enviar vídeos não foi concedida", "escopo_insuficiente", 200);
      if (t.refreshToken === null) throw new ErroYoutube("YouTube API [token]: a Google não devolveu refresh token", "sem_refresh", 200);
      return { ...t, refreshToken: t.refreshToken };
    },
    renovar: async (refreshToken) => (await oauth("refresh", { grant_type: "refresh_token", refresh_token: refreshToken })).tokens,
    async canal(token) {
      const r = await json<{ items?: Array<{ id?: unknown; snippet?: { title?: unknown } }> }>(
        "canal", `${YT_API}/channels?part=snippet&mine=true`, { method: "GET", headers: bearer(token) },
      );
      const c = r.items?.[0];
      if (typeof c?.id !== "string") throw new ErroYoutube("YouTube API [canal]: a conta Google não tem canal do YouTube", "sem_canal", 200);
      return { id: c.id, nome: String(c.snippet?.title ?? c.id) };
    },
    async estatisticas(token, ids) {
      if (ids.length > 50) throw new Error("videos.list aceita até 50 ids por chamada");
      const r = await json<{ items?: Array<{ id?: unknown; statistics?: { viewCount?: unknown; likeCount?: unknown; commentCount?: unknown } }> }>(
        "estatisticas", `${YT_API}/videos?part=statistics&id=${encodeURIComponent(ids.join(","))}&maxResults=50`, { method: "GET", headers: bearer(token) },
      );
      const n = (v: unknown): number | null => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
      const m = new Map<string, EstatisticasYoutube>();
      for (const it of r.items ?? []) {
        if (typeof it.id !== "string") continue;
        m.set(it.id, { views: n(it.statistics?.viewCount) ?? 0, curtidas: n(it.statistics?.likeCount), comentarios: n(it.statistics?.commentCount) });
      }
      return m;
    },
    // 200 = revogado; 400 invalid_token = já estava revogado ou vencido (o que queremos de qualquer jeito).
    async revogar(token) {
      const { r, texto, corpo } = await pedir("revogar", YT_REVOGAR, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(),
      });
      if (r.ok) return;
      if (extrairErro(corpo)?.codigo === "invalid_token") return;
      falhar("revogar", r, texto, corpo);
    },
    async abrirSessao(token, p) {
      const { r, texto, corpo } = await pedir("abrir", `${YT_UPLOAD}?uploadType=resumable&part=snippet,status`, {
        method: "POST",
        headers: {
          ...bearer(token), "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(p.tamanho), "X-Upload-Content-Type": "video/mp4",
        },
        body: JSON.stringify({
          snippet: { title: p.titulo, description: p.descricao, categoryId: "22" },
          status: { privacyStatus: p.privacidade, selfDeclaredMadeForKids: false },
        }),
      });
      if (!r.ok) falhar("abrir", r, texto, corpo);
      const loc = r.headers.get("Location");
      if (!loc) throw new ErroYoutube("YouTube API [abrir]: resposta sem a URL da sessão", null, r.status);
      return loc;
    },
    async consultarSessao(sessionUrl, tamanho) {
      const { r, texto, corpo } = await pedir("consultar", sessionUrl, {
        method: "PUT", headers: { "Content-Length": "0", "Content-Range": `bytes */${tamanho}` },
      });
      return lerProgresso("consultar", r, texto, corpo);
    },
    async enviarParte(sessionUrl, p) {
      const { r, texto, corpo } = await pedir("upload", sessionUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4", "Content-Length": String(p.dados.length), "Content-Range": `bytes ${p.inicio}-${p.fim}/${p.total}` },
        body: new Uint8Array(p.dados),
      }, Math.max(timeoutMs, 120_000));
      return lerProgresso("upload", r, texto, corpo);
    },
  };
}
