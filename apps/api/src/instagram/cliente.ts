// Instagram API with Instagram Login (graph.instagram.com).
import { lerDataIg } from "../lib/datas.js";

export const IG_BASE = "https://graph.instagram.com/v25.0";
const IG_REFRESH = "https://graph.instagram.com/refresh_access_token";
const MAX_PAGINAS_POSTS = 10; // 50 por página: 500 posts cobrem com folga a janela de 30 dias

export type StatusContainer = "FINISHED" | "IN_PROGRESS" | "ERROR" | "EXPIRED" | "PUBLISHED";
const STATUS: readonly StatusContainer[] = ["FINISHED", "IN_PROGRESS", "ERROR", "EXPIRED", "PUBLISHED"];

export class ErroIg extends Error {
  constructor(mensagem: string, readonly codigo: number | null, readonly http: number | null) {
    super(mensagem);
    this.name = "ErroIg";
  }
  // OAuthException 190: token expirado, revogado ou inválido.
  get tokenInvalido(): boolean {
    return this.codigo === 190;
  }
  // Sem resposta ou 5xx: não dá para saber se a Meta executou o pedido.
  get incerto(): boolean {
    return this.http === null || this.http >= 500;
  }
}

export interface MidiaRecente { id: string; caption: string | null; permalink: string | null; timestamp: string }

export interface NumerosContaIg { alcance: number | null; views: number | null; visitasPerfil: number | null; contasEngajadas: number | null }
export interface AlcancePorTipo { seguidores: number | null; naoSeguidores: number | null }
export interface PostIg { id: string; tipo: string; timestamp: string; permalink: string | null; legenda: string | null }
export interface NumerosPostIg {
  alcance: number | null; curtidas: number | null; comentarios: number | null;
  salvos: number | null; compartilhamentos: number | null; views: number | null;
}

interface MetricaIg {
  name?: unknown;
  values?: { value?: unknown }[];
  total_value?: { value?: unknown; breakdowns?: { results?: { dimension_values?: unknown[]; value?: unknown }[] }[] };
}

const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const unix = (d: Date): string => String(Math.floor(d.getTime() / 1000));

function porNome(data: MetricaIg[] | undefined, rotulo: string): Map<string, number | null> {
  if (!Array.isArray(data)) throw new ErroIg(`Instagram API [${rotulo}]: resposta sem lista`, null, 200);
  const m = new Map<string, number | null>();
  for (const x of data) if (typeof x.name === "string") m.set(x.name, numero(x.values?.[0]?.value ?? x.total_value?.value));
  return m;
}

export interface ClienteIg {
  eu(token: string): Promise<{ userId: string; username: string }>;
  criarImagemCarrossel(token: string, igUserId: string, url: string): Promise<string>;
  criarCarrossel(token: string, igUserId: string, filhos: string[], legenda: string): Promise<string>;
  criarReel(token: string, igUserId: string, url: string, legenda: string): Promise<string>;
  statusContainer(token: string, id: string): Promise<{ status: StatusContainer; detalhe: string }>;
  publicar(token: string, igUserId: string, containerId: string): Promise<string>;
  permalink(token: string, mediaId: string): Promise<string | null>;
  midiasRecentes(token: string, igUserId: string): Promise<MidiaRecente[]>;
  seguidores(token: string, igUserId: string): Promise<number | null>;
  insightsConta(token: string, igUserId: string, desde: Date, ate: Date): Promise<NumerosContaIg>;
  alcancePorTipo(token: string, igUserId: string, desde: Date, ate: Date): Promise<AlcancePorTipo>;
  listarPosts(token: string, igUserId: string, desde: Date): Promise<PostIg[]>;
  insightsPost(token: string, mediaId: string): Promise<NumerosPostIg>;
  renovarToken(token: string): Promise<{ accessToken: string; expiraEmSeg: number }>;
}

export function criarClienteIg(f: typeof fetch = fetch, timeoutMs = 30_000): ClienteIg {
  // campos null: GET da URL como veio (paging.next da Meta já traz o access_token).
  async function chamar<T>(
    token: string, metodo: "GET" | "POST", url: string, rotulo: string, campos: Record<string, string> | null = {},
  ): Promise<T> {
    const params = new URLSearchParams({ ...campos, access_token: token });
    const limpar = (t: string): string => {
      if (!token) return t;
      return t.split(token).join("[TOKEN]").split(encodeURIComponent(token)).join("[TOKEN]");
    };
    let r: Response;
    try {
      r = campos === null
        ? await f(url, { signal: AbortSignal.timeout(timeoutMs) })
        : metodo === "GET"
          ? await f(`${url}?${params}`, { signal: AbortSignal.timeout(timeoutMs) })
          : await f(url, { method: "POST", body: params, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new ErroIg(limpar(`Instagram API [${rotulo}]: sem resposta (${msg})`), null, null);
    }
    let texto: string;
    try {
      texto = await r.text();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new ErroIg(limpar(`Instagram API [${rotulo}]: resposta cortada (${msg})`), null, null);
    }
    let corpo: unknown = null;
    try {
      corpo = texto ? JSON.parse(texto) : null;
    } catch {
      /* corpo que não é JSON: a mensagem usa o texto cru */
    }
    if (!r.ok) {
      const err = (corpo as { error?: { message?: string; code?: number; error_user_msg?: string } } | null)?.error;
      const msg = err?.error_user_msg || err?.message || texto.slice(0, 300) || `HTTP ${r.status}`;
      const cod = typeof err?.code === "number" ? err.code : null;
      throw new ErroIg(limpar(`Instagram API [${rotulo}]: ${msg}${cod !== null ? ` (código ${cod})` : ""}`), cod, r.status);
    }
    if (corpo === null || typeof corpo !== "object") throw new ErroIg(`Instagram API [${rotulo}]: resposta vazia`, null, r.status);
    return corpo as T;
  }
  const api = (c: string): string => `${IG_BASE}/${c}`;
  const id = (r: { id?: unknown }, rotulo: string): string => {
    if (typeof r.id !== "string" || !r.id) throw new ErroIg(`Instagram API [${rotulo}]: resposta sem id`, null, 200);
    return r.id;
  };

  return {
    async eu(token) {
      const r = await chamar<{ user_id?: unknown; id?: unknown; username?: unknown }>(token, "GET", api("me"), "me", { fields: "user_id,username" });
      return { userId: String(r.user_id ?? r.id ?? ""), username: String(r.username ?? "") };
    },
    async criarImagemCarrossel(token, igUserId, url) {
      return id(await chamar(token, "POST", api(`${igUserId}/media`), "media", { image_url: url, is_carousel_item: "true" }), "media");
    },
    async criarCarrossel(token, igUserId, filhos, legenda) {
      return id(
        await chamar(token, "POST", api(`${igUserId}/media`), "media", { media_type: "CAROUSEL", children: filhos.join(","), caption: legenda }),
        "media",
      );
    },
    async criarReel(token, igUserId, url, legenda) {
      return id(await chamar(token, "POST", api(`${igUserId}/media`), "media", { media_type: "REELS", video_url: url, caption: legenda }), "media");
    },
    async statusContainer(token, containerId) {
      const r = await chamar<{ status_code?: unknown; status?: unknown }>(token, "GET", api(containerId), "status", { fields: "status_code,status" });
      const s = String(r.status_code ?? "");
      if (!STATUS.includes(s as StatusContainer)) throw new ErroIg(`Instagram API [status]: status desconhecido '${s}'`, null, 200);
      return { status: s as StatusContainer, detalhe: String(r.status ?? "") };
    },
    async publicar(token, igUserId, containerId) {
      return id(await chamar(token, "POST", api(`${igUserId}/media_publish`), "media_publish", { creation_id: containerId }), "media_publish");
    },
    async permalink(token, mediaId) {
      const r = await chamar<{ permalink?: unknown }>(token, "GET", api(mediaId), "permalink", { fields: "permalink" });
      return typeof r.permalink === "string" ? r.permalink : null;
    },
    async midiasRecentes(token, igUserId) {
      const r = await chamar<{ data?: { id: string; caption?: string; permalink?: string; timestamp: string }[] }>(
        token, "GET", api(`${igUserId}/media`), "media recentes", { fields: "id,caption,permalink,timestamp", limit: "10" },
      );
      if (r.data !== undefined && !Array.isArray(r.data)) throw new ErroIg("Instagram API [media recentes]: resposta sem lista", null, 200);
      return (r.data ?? []).map((m) => ({ id: m.id, caption: m.caption ?? null, permalink: m.permalink ?? null, timestamp: m.timestamp }));
    },
    async seguidores(token, igUserId) {
      const r = await chamar<{ followers_count?: unknown }>(token, "GET", api(igUserId), "seguidores", { fields: "followers_count" });
      return numero(r.followers_count);
    },
    async insightsConta(token, igUserId, desde, ate) {
      const r = await chamar<{ data?: MetricaIg[] }>(token, "GET", api(`${igUserId}/insights`), "insights conta", {
        metric: "reach,views,profile_views,accounts_engaged", period: "day", metric_type: "total_value", since: unix(desde), until: unix(ate),
      });
      const m = porNome(r.data, "insights conta");
      return {
        alcance: m.get("reach") ?? null, views: m.get("views") ?? null,
        visitasPerfil: m.get("profile_views") ?? null, contasEngajadas: m.get("accounts_engaged") ?? null,
      };
    },
    async alcancePorTipo(token, igUserId, desde, ate) {
      const r = await chamar<{ data?: MetricaIg[] }>(token, "GET", api(`${igUserId}/insights`), "alcance por tipo", {
        metric: "reach", breakdown: "follow_type", period: "day", metric_type: "total_value", since: unix(desde), until: unix(ate),
      });
      if (!Array.isArray(r.data)) throw new ErroIg("Instagram API [alcance por tipo]: resposta sem lista", null, 200);
      // Sem nenhum resultado é "sem dado" (nulo); havendo algum, a Meta omite a dimensão que deu zero.
      const resultados = r.data[0]?.total_value?.breakdowns?.[0]?.results ?? [];
      if (resultados.length === 0) return { seguidores: null, naoSeguidores: null };
      let seguidores = 0;
      let naoSeguidores = 0;
      for (const b of resultados) {
        const v = numero(b.value) ?? 0;
        if (b.dimension_values?.[0] === "FOLLOWER") seguidores = v;
        else if (b.dimension_values?.[0] === "NON_FOLLOWER") naoSeguidores = v;
      }
      return { seguidores, naoSeguidores };
    },
    // Pagina (mais novo primeiro) até a página cujo último post é anterior a `desde`, sem próxima, ou o teto de páginas.
    async listarPosts(token, igUserId, desde) {
      type Pagina = {
        data?: { id: string; media_product_type?: string; timestamp: string; permalink?: string; caption?: string }[];
        paging?: { next?: unknown };
      };
      const posts: PostIg[] = [];
      let proxima: string | null = null;
      for (let pagina = 0; pagina < MAX_PAGINAS_POSTS; pagina++) {
        const r: Pagina = proxima === null
          ? await chamar<Pagina>(token, "GET", api(`${igUserId}/media`), "media lista", { fields: "id,media_product_type,timestamp,permalink,caption", limit: "50" })
          : await chamar<Pagina>(token, "GET", proxima, "media lista", null);
        if (!Array.isArray(r.data)) throw new ErroIg("Instagram API [media lista]: resposta sem lista", null, 200);
        for (const m of r.data) {
          posts.push({ id: m.id, tipo: m.media_product_type ?? "FEED", timestamp: m.timestamp, permalink: m.permalink ?? null, legenda: m.caption ?? null });
        }
        const ultimo = r.data[r.data.length - 1];
        if (!ultimo || lerDataIg(ultimo.timestamp) < desde.getTime()) break;
        proxima = typeof r.paging?.next === "string" && r.paging.next ? r.paging.next : null;
        if (proxima === null) break;
      }
      return posts;
    },
    async insightsPost(token, mediaId) {
      const r = await chamar<{ data?: MetricaIg[] }>(token, "GET", api(`${mediaId}/insights`), "insights post", {
        metric: "reach,likes,comments,saved,shares,views",
      });
      const m = porNome(r.data, "insights post");
      return {
        alcance: m.get("reach") ?? null, curtidas: m.get("likes") ?? null, comentarios: m.get("comments") ?? null,
        salvos: m.get("saved") ?? null, compartilhamentos: m.get("shares") ?? null, views: m.get("views") ?? null,
      };
    },
    async renovarToken(token) {
      const r = await chamar<{ access_token?: unknown; expires_in?: unknown }>(token, "GET", IG_REFRESH, "refresh_access_token", {
        grant_type: "ig_refresh_token",
      });
      const exp = Number(r.expires_in);
      if (typeof r.access_token !== "string" || !r.access_token || !Number.isFinite(exp) || exp <= 0) {
        throw new ErroIg("Instagram API [refresh_access_token]: resposta sem token", null, 200);
      }
      return { accessToken: r.access_token, expiraEmSeg: exp };
    },
  };
}
