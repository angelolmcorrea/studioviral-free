import { test } from "node:test";
import assert from "node:assert/strict";
import { criarClienteYoutube, ErroYoutube } from "../src/youtube/cliente.js";

interface Chamada { url: string; init: RequestInit | undefined }
type Resp = { status?: number; corpo?: unknown; texto?: string; headers?: Record<string, string> };

function fetchFalso(respostas: Resp[]): { f: typeof fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(url), init });
    const r = respostas.shift() ?? { status: 200, corpo: {} };
    const texto = r.texto ?? (r.corpo === undefined ? "" : JSON.stringify(r.corpo));
    return new Response(r.status === 308 || r.status === 204 ? null : texto, { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { f, chamadas };
}
const opcoes = { clientId: "cid", clientSecret: "csec", redirectUri: "https://sv.teste/api/youtube/callback" };

test("autorizarUrl pede offline, consentimento e os dois escopos", () => {
  const u = new URL(criarClienteYoutube(opcoes, fetchFalso([]).f).autorizarUrl("est-1"));
  assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(u.searchParams.get("client_id"), "cid");
  assert.equal(u.searchParams.get("access_type"), "offline");
  assert.equal(u.searchParams.get("prompt"), "consent");
  assert.equal(u.searchParams.get("response_type"), "code");
  assert.equal(u.searchParams.get("state"), "est-1");
  assert.equal(u.searchParams.get("scope"), "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly");
});

test("trocarCodigo devolve os tokens e manda o segredo só no corpo", async () => {
  const { f, chamadas } = fetchFalso([{ corpo: { access_token: "A", refresh_token: "R", expires_in: 3599, scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly" } }]);
  const t = await criarClienteYoutube(opcoes, f).trocarCodigo("cod");
  assert.deepEqual(t, { accessToken: "A", refreshToken: "R", accessExpiraEmSeg: 3599 });
  assert.equal(chamadas[0]!.url, "https://oauth2.googleapis.com/token");
  assert.ok(!chamadas[0]!.url.includes("csec"));
  assert.match(String(chamadas[0]!.init?.body), /grant_type=authorization_code/);
});

test("trocarCodigo sem refresh_token falha (consentimento sem offline)", async () => {
  const { f } = fetchFalso([{ corpo: { access_token: "A", expires_in: 3599, scope: "https://www.googleapis.com/auth/youtube.upload" } }]);
  await assert.rejects(criarClienteYoutube(opcoes, f).trocarCodigo("cod"), (e: unknown) => e instanceof ErroYoutube && e.codigo === "sem_refresh");
});

test("trocarCodigo sem o escopo youtube.upload falha com escopo_insuficiente", async () => {
  const { f } = fetchFalso([{ corpo: { access_token: "A", refresh_token: "R", expires_in: 3599, scope: "https://www.googleapis.com/auth/youtube.readonly" } }]);
  await assert.rejects(criarClienteYoutube(opcoes, f).trocarCodigo("cod"), (e: unknown) => e instanceof ErroYoutube && e.codigo === "escopo_insuficiente");
});

test("renovar não devolve refresh token (a Google não rotaciona)", async () => {
  const { f } = fetchFalso([{ corpo: { access_token: "A2", expires_in: 3599 } }]);
  assert.deepEqual(await criarClienteYoutube(opcoes, f).renovar("R"), { accessToken: "A2", refreshToken: null, accessExpiraEmSeg: 3599 });
});

test("invalid_grant vira tokenInvalido", async () => {
  const { f } = fetchFalso([{ status: 400, corpo: { error: "invalid_grant", error_description: "Token has been expired or revoked." } }]);
  await assert.rejects(criarClienteYoutube(opcoes, f).renovar("R"), (e: unknown) => e instanceof ErroYoutube && e.tokenInvalido && !e.incerto);
});

test("canal lê id e nome; sem canal dá erro sem_canal", async () => {
  const ok = fetchFalso([{ corpo: { items: [{ id: "UC1", snippet: { title: "Meu Canal" } }] } }]);
  assert.deepEqual(await criarClienteYoutube(opcoes, ok.f).canal("tok"), { id: "UC1", nome: "Meu Canal" });
  assert.match(ok.chamadas[0]!.url, /channels\?part=snippet&mine=true/);
  const vazio = fetchFalso([{ corpo: { items: [] } }]);
  await assert.rejects(criarClienteYoutube(opcoes, vazio.f).canal("tok"), (e: unknown) => e instanceof ErroYoutube && e.codigo === "sem_canal");
});

test("abrirSessao devolve o Location e manda tamanho e privacidade", async () => {
  const { f, chamadas } = fetchFalso([{ status: 200, texto: "", headers: { Location: "https://upload.google.teste/sessao-1" } }]);
  const url = await criarClienteYoutube(opcoes, f).abrirSessao("tok", { titulo: "T", descricao: "D", privacidade: "private", tamanho: 1234 });
  assert.equal(url, "https://upload.google.teste/sessao-1");
  const h = chamadas[0]!.init!.headers as Record<string, string>;
  assert.equal(h["X-Upload-Content-Length"], "1234");
  assert.equal(h.Authorization, "Bearer tok");
  assert.equal(JSON.parse(String(chamadas[0]!.init!.body)).status.privacyStatus, "private");
  assert.match(chamadas[0]!.url, /uploadType=resumable&part=snippet,status/);
});

test("cota estourada vira cotaEstourada", async () => {
  const { f } = fetchFalso([{ status: 403, corpo: { error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } } }]);
  await assert.rejects(
    criarClienteYoutube(opcoes, f).abrirSessao("tok", { titulo: "T", descricao: "D", privacidade: "private", tamanho: 1 }),
    (e: unknown) => e instanceof ErroYoutube && e.cotaEstourada,
  );
});

test("enviarParte: 308 devolve quanto já chegou; 200 devolve o vídeo", async () => {
  const parcial = fetchFalso([{ status: 308, headers: { Range: "bytes=0-8388607" } }]);
  const c1 = criarClienteYoutube(opcoes, parcial.f);
  assert.deepEqual(await c1.enviarParte("https://u.teste/s", { inicio: 0, fim: 8388607, total: 10_000_000, dados: Buffer.alloc(8) }), { completo: false, recebidos: 8388608 });
  const h = parcial.chamadas[0]!.init!.headers as Record<string, string>;
  assert.equal(h["Content-Range"], "bytes 0-8388607/10000000");
  const fim = fetchFalso([{ status: 200, corpo: { id: "VID1", status: { privacyStatus: "private" } } }]);
  assert.deepEqual(
    await criarClienteYoutube(opcoes, fim.f).enviarParte("https://u.teste/s", { inicio: 0, fim: 9, total: 10, dados: Buffer.alloc(10) }),
    { completo: true, videoId: "VID1", privacidade: "private" },
  );
});

test("consultarSessao: 308 sem Range = nada recebido; 200 = completo; 404 = sessao_perdida", async () => {
  const a = fetchFalso([{ status: 308 }]);
  assert.deepEqual(await criarClienteYoutube(opcoes, a.f).consultarSessao("https://u.teste/s", 100), { completo: false, recebidos: 0 });
  assert.equal((a.chamadas[0]!.init!.headers as Record<string, string>)["Content-Range"], "bytes */100");
  const b = fetchFalso([{ status: 201, corpo: { id: "V2", status: { privacyStatus: "public" } } }]);
  assert.deepEqual(await criarClienteYoutube(opcoes, b.f).consultarSessao("https://u.teste/s", 100), { completo: true, videoId: "V2", privacidade: "public" });
  const c = fetchFalso([{ status: 404, texto: "" }]);
  await assert.rejects(criarClienteYoutube(opcoes, c.f).consultarSessao("https://u.teste/s", 100), (e: unknown) => e instanceof ErroYoutube && e.codigo === "sessao_perdida");
});

test("sem resposta (rede) é incerto", async () => {
  const f = (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch;
  await assert.rejects(criarClienteYoutube(opcoes, f).canal("tok"), (e: unknown) => e instanceof ErroYoutube && e.incerto);
});

test("rateLimitExceeded não é cota diária", async () => {
  const { f } = fetchFalso([{ status: 403, corpo: { error: { code: 403, message: "rate", errors: [{ reason: "rateLimitExceeded" }] } } }]);
  await assert.rejects(
    criarClienteYoutube(opcoes, f).abrirSessao("tok", { titulo: "T", descricao: "D", privacidade: "private", tamanho: 1 }),
    (e: unknown) => e instanceof ErroYoutube && !e.cotaEstourada,
  );
});

test("200 sem id do vídeo é incerto (não repetir às cegas)", async () => {
  const { f } = fetchFalso([{ status: 200, corpo: {} }]);
  await assert.rejects(
    criarClienteYoutube(opcoes, f).enviarParte("https://u.teste/s", { inicio: 0, fim: 9, total: 10, dados: Buffer.alloc(10) }),
    (e: unknown) => e instanceof ErroYoutube && e.incerto,
  );
});

test("estatisticas pede até 50 ids com o token e devolve views, curtidas e comentários", async () => {
  const { f, chamadas } = fetchFalso([{ corpo: { items: [
    { id: "V1", statistics: { viewCount: "120", likeCount: "7", commentCount: "3" } },
    { id: "V2", statistics: { viewCount: "5" } },
  ] } }]);
  const m = await criarClienteYoutube(opcoes, f).estatisticas("tok", ["V1", "V2", "V3"]);
  const u = new URL(chamadas[0]!.url);
  assert.equal(u.origin + u.pathname, "https://www.googleapis.com/youtube/v3/videos");
  assert.equal(u.searchParams.get("part"), "statistics");
  assert.equal(u.searchParams.get("id"), "V1,V2,V3");
  assert.equal((chamadas[0]!.init?.headers as Record<string, string>).Authorization, "Bearer tok");
  assert.deepEqual(m.get("V1"), { views: 120, curtidas: 7, comentarios: 3 });
  assert.deepEqual(m.get("V2"), { views: 5, curtidas: null, comentarios: null }); // curtidas ou comentários ocultos
  assert.equal(m.has("V3"), false); // vídeo apagado ou inacessível não vem na resposta
});

test("estatisticas recusa mais de 50 ids e propaga erro do Google como ErroYoutube", async () => {
  const cli = criarClienteYoutube(opcoes, fetchFalso([{ status: 403, corpo: { error: { code: 403, message: "cota", errors: [{ reason: "quotaExceeded" }] } } }]).f);
  await assert.rejects(cli.estatisticas("tok", Array.from({ length: 51 }, (_, i) => `V${i}`)), /50/);
  await assert.rejects(cli.estatisticas("tok", ["V1"]), (e: unknown) => e instanceof ErroYoutube && e.cotaEstourada);
});

test("revogar manda o token no corpo e trata token já revogado como sucesso", async () => {
  const { f, chamadas } = fetchFalso([{ status: 200, texto: "" }, { status: 400, corpo: { error: "invalid_token", error_description: "Token expired or revoked" } }]);
  const cli = criarClienteYoutube(opcoes, f);
  await cli.revogar("refresh-1");
  assert.equal(chamadas[0]!.url, "https://oauth2.googleapis.com/revoke");
  assert.ok(!chamadas[0]!.url.includes("refresh-1"));
  assert.match(String(chamadas[0]!.init?.body), /token=refresh-1/);
  await cli.revogar("refresh-2"); // não lança
});

test("revogar com falha de rede lança ErroYoutube incerto", async () => {
  const f = (async () => { throw new Error("rede caiu"); }) as unknown as typeof fetch;
  await assert.rejects(criarClienteYoutube(opcoes, f).revogar("r"), (e: unknown) => e instanceof ErroYoutube && e.incerto);
});
