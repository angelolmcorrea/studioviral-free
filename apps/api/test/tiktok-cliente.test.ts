import { test } from "node:test";
import assert from "node:assert/strict";
import { criarClienteTikTok, ErroTikTok } from "../src/tiktok/cliente.js";

interface Chamada { url: string; init: RequestInit | undefined }

function fetchFalso(respostas: Array<{ status?: number; corpo?: unknown; texto?: string }>): { f: typeof fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(url), init });
    const r = respostas.shift() ?? { status: 200, corpo: { error: { code: "ok" } } };
    const texto = r.texto ?? JSON.stringify(r.corpo ?? {});
    return new Response(texto, { status: r.status ?? 200 });
  }) as typeof fetch;
  return { f, chamadas };
}
const opcoes = { clientKey: "ck", clientSecret: "cs", redirectUri: "https://sv.teste/api/tiktok/callback" };

test("autorizarUrl leva client_key, escopos, redirect e state", () => {
  const c = criarClienteTikTok(opcoes, fetchFalso([]).f);
  const u = new URL(c.autorizarUrl("estado-1"));
  assert.equal(u.origin + u.pathname, "https://www.tiktok.com/v2/auth/authorize/");
  assert.equal(u.searchParams.get("client_key"), "ck");
  assert.equal(u.searchParams.get("scope"), "user.info.basic,video.publish,video.upload");
  assert.equal(u.searchParams.get("redirect_uri"), opcoes.redirectUri);
  assert.equal(u.searchParams.get("state"), "estado-1");
});

test("trocarCodigo devolve os tokens e nunca usa segredo na URL", async () => {
  const { f, chamadas } = fetchFalso([{ corpo: { access_token: "A", refresh_token: "R", open_id: "O", expires_in: 86400, refresh_expires_in: 31536000 } }]);
  const t = await criarClienteTikTok(opcoes, f).trocarCodigo("codigo");
  assert.deepEqual(t, { accessToken: "A", refreshToken: "R", openId: "O", accessExpiraEmSeg: 86400, refreshExpiraEmSeg: 31536000 });
  assert.equal(chamadas[0]!.url, "https://open.tiktokapis.com/v2/oauth/token/");
  assert.ok(!chamadas[0]!.url.includes("cs"));
  assert.match(String(chamadas[0]!.init?.body), /grant_type=authorization_code/);
});

test("erro OAuth (error string) vira ErroTikTok com código e tokenInvalido", async () => {
  const { f } = fetchFalso([{ status: 400, corpo: { error: "invalid_grant", error_description: "Refresh token is expired" } }]);
  await assert.rejects(criarClienteTikTok(opcoes, f).renovar("R"), (e: unknown) => {
    assert.ok(e instanceof ErroTikTok);
    assert.equal(e.codigo, "invalid_grant");
    assert.equal(e.tokenInvalido, true);
    assert.equal(e.incerto, false);
    return true;
  });
});

test("API com 200 mas error.code diferente de ok também é erro", async () => {
  const { f } = fetchFalso([{ corpo: { error: { code: "access_token_invalid", message: "bad", log_id: "x" } } }]);
  await assert.rejects(criarClienteTikTok(opcoes, f).creatorInfo("T"), (e: unknown) => e instanceof ErroTikTok && e.tokenInvalido);
});

test("creatorInfo devolve as privacidades permitidas", async () => {
  const { f, chamadas } = fetchFalso([{ corpo: { data: { privacy_level_options: ["SELF_ONLY"] }, error: { code: "ok" } } }]);
  const r = await criarClienteTikTok(opcoes, f).creatorInfo("T");
  assert.deepEqual(r, { privacidades: ["SELF_ONLY"] });
  assert.equal((chamadas[0]!.init?.headers as Record<string, string>).Authorization, "Bearer T");
});

test("iniciarVideo manda FILE_UPLOAD com os tamanhos e devolve publish_id e upload_url", async () => {
  const { f, chamadas } = fetchFalso([{ corpo: { data: { publish_id: "p1", upload_url: "https://up.tiktok/x" }, error: { code: "ok" } } }]);
  const r = await criarClienteTikTok(opcoes, f).iniciarVideo("T", { titulo: "oi", privacidade: "SELF_ONLY", tamanho: 100, tamanhoParte: 100, partes: 1 });
  assert.deepEqual(r, { publishId: "p1", uploadUrl: "https://up.tiktok/x" });
  const corpo = JSON.parse(String(chamadas[0]!.init?.body));
  assert.deepEqual(corpo.source_info, { source: "FILE_UPLOAD", video_size: 100, chunk_size: 100, total_chunk_count: 1 });
  assert.equal(corpo.post_info.privacy_level, "SELF_ONLY");
  assert.equal(corpo.post_info.title, "oi");
});

test("iniciarRascunho usa a rota da caixa de entrada, sem legenda nem privacidade", async () => {
  const { f, chamadas } = fetchFalso([{ corpo: { data: { publish_id: "r1", upload_url: "https://up.tiktok/r" }, error: { code: "ok" } } }]);
  const r = await criarClienteTikTok(opcoes, f).iniciarRascunho("T", { tamanho: 100, tamanhoParte: 100, partes: 1 });
  assert.deepEqual(r, { publishId: "r1", uploadUrl: "https://up.tiktok/r" });
  assert.equal(chamadas[0]!.url, "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/");
  assert.deepEqual(JSON.parse(String(chamadas[0]!.init?.body)), { source_info: { source: "FILE_UPLOAD", video_size: 100, chunk_size: 100, total_chunk_count: 1 } });
});

test("enviarParte faz PUT com Content-Range e aceita 201 e 206", async () => {
  const { f, chamadas } = fetchFalso([{ status: 206, texto: "" }, { status: 201, texto: "" }]);
  const c = criarClienteTikTok(opcoes, f);
  await c.enviarParte("https://up.tiktok/x", { inicio: 0, fim: 9, total: 20, dados: Buffer.alloc(10) });
  await c.enviarParte("https://up.tiktok/x", { inicio: 10, fim: 19, total: 20, dados: Buffer.alloc(10) });
  assert.equal(chamadas[0]!.init?.method, "PUT");
  assert.equal((chamadas[0]!.init?.headers as Record<string, string>)["Content-Range"], "bytes 0-9/20");
  assert.equal((chamadas[1]!.init?.headers as Record<string, string>)["Content-Range"], "bytes 10-19/20");
});

test("enviarParte com 5xx ou sem resposta é incerto; 4xx não é", async () => {
  const c500 = criarClienteTikTok(opcoes, fetchFalso([{ status: 503, texto: "x" }]).f);
  await assert.rejects(c500.enviarParte("https://up", { inicio: 0, fim: 0, total: 1, dados: Buffer.alloc(1) }), (e: unknown) => e instanceof ErroTikTok && e.incerto);
  const c400 = criarClienteTikTok(opcoes, fetchFalso([{ status: 400, texto: "x" }]).f);
  await assert.rejects(c400.enviarParte("https://up", { inicio: 0, fim: 0, total: 1, dados: Buffer.alloc(1) }), (e: unknown) => e instanceof ErroTikTok && !e.incerto);
});

test("status devolve o status e o motivo", async () => {
  const { f } = fetchFalso([{ corpo: { data: { status: "FAILED", fail_reason: "file_format_check_failed" }, error: { code: "ok" } } }]);
  assert.deepEqual(await criarClienteTikTok(opcoes, f).status("T", "p1"), { status: "FAILED", motivo: "file_format_check_failed" });
});

test("status desconhecido é erro", async () => {
  const { f } = fetchFalso([{ corpo: { data: { status: "???" }, error: { code: "ok" } } }]);
  await assert.rejects(criarClienteTikTok(opcoes, f).status("T", "p1"), ErroTikTok);
});
