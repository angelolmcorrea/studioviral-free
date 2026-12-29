import { test } from "node:test";
import assert from "node:assert/strict";
import { ErroIg, IG_BASE, criarClienteIg } from "./cliente.js";

function fetchFalso(resposta: { status: number; corpo: unknown } | Error) {
  const chamadas: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(url), init });
    if (resposta instanceof Error) throw resposta;
    return new Response(JSON.stringify(resposta.corpo), { status: resposta.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, chamadas };
}

test("criarReel manda POST form-urlencoded com legenda acentuada e devolve o id", async () => {
  const { f, chamadas } = fetchFalso({ status: 200, corpo: { id: "c1" } });
  const ig = criarClienteIg(f);
  assert.equal(await ig.criarReel("TK", "178", "https://sv.teste/m.mp4", "Ação é já"), "c1");
  assert.equal(chamadas[0]!.url, `${IG_BASE}/178/media`);
  assert.equal(chamadas[0]!.init!.method, "POST");
  const corpo = new URLSearchParams(String(chamadas[0]!.init!.body));
  assert.equal(corpo.get("media_type"), "REELS");
  assert.equal(corpo.get("video_url"), "https://sv.teste/m.mp4");
  assert.equal(corpo.get("caption"), "Ação é já");
  assert.equal(corpo.get("access_token"), "TK");
});

test("carrossel: filho com is_carousel_item e pai com children separados por vírgula", async () => {
  const { f, chamadas } = fetchFalso({ status: 200, corpo: { id: "x" } });
  const ig = criarClienteIg(f);
  await ig.criarImagemCarrossel("TK", "178", "https://sv.teste/a.jpg");
  await ig.criarCarrossel("TK", "178", ["f1", "f2"], "legenda");
  const filho = new URLSearchParams(String(chamadas[0]!.init!.body));
  assert.equal(filho.get("is_carousel_item"), "true");
  assert.equal(filho.get("image_url"), "https://sv.teste/a.jpg");
  const pai = new URLSearchParams(String(chamadas[1]!.init!.body));
  assert.equal(pai.get("media_type"), "CAROUSEL");
  assert.equal(pai.get("children"), "f1,f2");
});

test("status do contêiner por GET; status desconhecido vira ErroIg", async () => {
  const ok = fetchFalso({ status: 200, corpo: { status_code: "IN_PROGRESS", status: "processando" } });
  assert.deepEqual(await criarClienteIg(ok.f).statusContainer("TK", "c9"), { status: "IN_PROGRESS", detalhe: "processando" });
  assert.match(ok.chamadas[0]!.url, /\/c9\?fields=status_code%2Cstatus&access_token=TK$/);
  const estranho = fetchFalso({ status: 200, corpo: { status_code: "QUALQUER" } });
  await assert.rejects(criarClienteIg(estranho.f).statusContainer("TK", "c9"), /status desconhecido/);
});

test("erro 190 é token inválido, e a mensagem nunca carrega o token", async () => {
  const { f } = fetchFalso({ status: 400, corpo: { error: { message: "Invalid OAuth access token TK-SEGREDO", code: 190 } } });
  const e = await criarClienteIg(f).publicar("TK-SEGREDO", "178", "c1").catch((x: unknown) => x);
  assert.ok(e instanceof ErroIg);
  assert.equal(e.tokenInvalido, true);
  assert.equal(e.incerto, false);
  assert.ok(!e.message.includes("TK-SEGREDO"));
  assert.match(e.message, /\[TOKEN\]/);
  assert.match(e.message, /código 190/);
});

test("sem resposta e 5xx são incertos (não dá para saber se a Meta executou)", async () => {
  const rede = await criarClienteIg(fetchFalso(new Error("socket hang up TK")).f).publicar("TK", "178", "c1").catch((x: unknown) => x);
  assert.ok(rede instanceof ErroIg);
  assert.equal(rede.incerto, true);
  assert.equal(rede.http, null);
  assert.ok(!rede.message.includes("TK"));
  const e500 = await criarClienteIg(fetchFalso({ status: 502, corpo: {} }).f).publicar("TK", "178", "c1").catch((x: unknown) => x);
  assert.ok(e500 instanceof ErroIg);
  assert.equal(e500.incerto, true);
});

test("renovarToken chama refresh_access_token sem versão e devolve token e validade", async () => {
  const { f, chamadas } = fetchFalso({ status: 200, corpo: { access_token: "NOVO", expires_in: 5184000 } });
  assert.deepEqual(await criarClienteIg(f).renovarToken("VELHO"), { accessToken: "NOVO", expiraEmSeg: 5184000 });
  assert.match(chamadas[0]!.url, /^https:\/\/graph\.instagram\.com\/refresh_access_token\?grant_type=ig_refresh_token&access_token=VELHO$/);
});

test("midiasRecentes e eu leem os campos certos", async () => {
  const lista = fetchFalso({ status: 200, corpo: { data: [
    { id: "m1", caption: "Legenda.", permalink: "https://instagram.com/p/m1/", timestamp: "2026-11-08T22:00:00+0000" },
    { id: "m2", timestamp: "2026-11-08T21:00:00+0000" },
  ] } });
  assert.deepEqual(await criarClienteIg(lista.f).midiasRecentes("TK", "178"), [
    { id: "m1", caption: "Legenda.", permalink: "https://instagram.com/p/m1/", timestamp: "2026-11-08T22:00:00+0000" },
    { id: "m2", caption: null, permalink: null, timestamp: "2026-11-08T21:00:00+0000" },
  ]);
  assert.match(lista.chamadas[0]!.url, /fields=id%2Ccaption%2Cpermalink%2Ctimestamp&/);
  const eu = fetchFalso({ status: 200, corpo: { user_id: "178", username: "outraconta_1" } });
  assert.deepEqual(await criarClienteIg(eu.f).eu("TK"), { userId: "178", username: "outraconta_1" });
});

test("corpo de erro que não é JSON é truncado e não carrega o token (cru nem codificado)", async () => {
  const f = (async () => new Response("falhou TK/SEGREDO e TK%2FSEGREDO", { status: 400 })) as typeof fetch;
  const e = await criarClienteIg(f).publicar("TK/SEGREDO", "178", "c1").catch((x: unknown) => x);
  assert.ok(e instanceof ErroIg);
  assert.ok(!e.message.includes("TK/SEGREDO") && !e.message.includes("TK%2FSEGREDO"));
  assert.match(e.message, /\[TOKEN\]/);
});

test("falha ao ler o corpo é incerta (a Meta pode ter executado)", async () => {
  const f = (async () => new Response(new ReadableStream({ start(c) { c.error(new Error("cortou")); } }), { status: 200 })) as typeof fetch;
  const e = await criarClienteIg(f).publicar("TK", "178", "c1").catch((x: unknown) => x);
  assert.ok(e instanceof ErroIg);
  assert.equal(e.incerto, true);
  assert.equal(e.http, null);
  assert.match(e.message, /resposta cortada/);
});

test("200 sem id vira ErroIg", async () => {
  const { f } = fetchFalso({ status: 200, corpo: {} });
  await assert.rejects(criarClienteIg(f).criarReel("TK", "178", "https://sv.teste/m.mp4", "x"), /resposta sem id/);
});

test("midiasRecentes com data que não é lista vira ErroIg", async () => {
  const { f } = fetchFalso({ status: 200, corpo: { data: "oi" } });
  await assert.rejects(criarClienteIg(f).midiasRecentes("TK", "178"), /resposta sem lista/);
});

test("insightsConta pede o dia com since/until em segundos e lê total_value", async () => {
  const { f, chamadas } = fetchFalso({
    status: 200,
    corpo: { data: [
      { name: "reach", total_value: { value: 324 } }, { name: "views", total_value: { value: 448 } },
      { name: "profile_views", total_value: { value: 4 } }, { name: "accounts_engaged", total_value: { value: 6 } },
    ] },
  });
  const ig = criarClienteIg(f);
  const n = await ig.insightsConta("TK", "178", new Date("2026-11-08T03:00:00Z"), new Date("2026-11-09T03:00:00Z"));
  assert.deepEqual(n, { alcance: 324, views: 448, visitasPerfil: 4, contasEngajadas: 6 });
  const u = new URL(chamadas[0]!.url);
  assert.equal(u.pathname, "/v25.0/178/insights");
  assert.equal(u.searchParams.get("metric"), "reach,views,profile_views,accounts_engaged");
  assert.equal(u.searchParams.get("period"), "day");
  assert.equal(u.searchParams.get("metric_type"), "total_value");
  assert.equal(u.searchParams.get("since"), String(Date.parse("2026-11-08T03:00:00Z") / 1000));
  assert.equal(u.searchParams.get("until"), String(Date.parse("2026-11-09T03:00:00Z") / 1000));
});

test("insightsConta: métrica ausente vira null", async () => {
  const { f } = fetchFalso({ status: 200, corpo: { data: [{ name: "reach", total_value: { value: 5 } }] } });
  const n = await criarClienteIg(f).insightsConta("TK", "178", new Date(0), new Date(86_400_000));
  assert.deepEqual(n, { alcance: 5, views: null, visitasPerfil: null, contasEngajadas: null });
});

test("alcancePorTipo lê o breakdown e um lado ausente vale 0", async () => {
  const corpo = (results: unknown[]) => ({ data: [{ name: "reach", total_value: { value: 2, breakdowns: [{ results }] } }] });
  const a = fetchFalso({ status: 200, corpo: corpo([{ dimension_values: ["FOLLOWER"], value: 36 }, { dimension_values: ["NON_FOLLOWER"], value: 292 }]) });
  assert.deepEqual(await criarClienteIg(a.f).alcancePorTipo("TK", "178", new Date(0), new Date(1)), { seguidores: 36, naoSeguidores: 292 });
  assert.equal(new URL(a.chamadas[0]!.url).searchParams.get("breakdown"), "follow_type");
  const b = fetchFalso({ status: 200, corpo: corpo([{ dimension_values: ["FOLLOWER"], value: 2 }]) });
  assert.deepEqual(await criarClienteIg(b.f).alcancePorTipo("TK", "178", new Date(0), new Date(1)), { seguidores: 2, naoSeguidores: 0 });
});

test("alcancePorTipo sem nenhum resultado é sem dado, não 0 e 0", async () => {
  const vazio = fetchFalso({ status: 200, corpo: { data: [] } });
  assert.deepEqual(await criarClienteIg(vazio.f).alcancePorTipo("TK", "178", new Date(0), new Date(1)), { seguidores: null, naoSeguidores: null });
  const semResultados = fetchFalso({ status: 200, corpo: { data: [{ name: "reach", total_value: { value: 0, breakdowns: [{ results: [] }] } }] } });
  assert.deepEqual(await criarClienteIg(semResultados.f).alcancePorTipo("TK", "178", new Date(0), new Date(1)), { seguidores: null, naoSeguidores: null });
});

test("seguidores lê followers_count", async () => {
  const { f, chamadas } = fetchFalso({ status: 200, corpo: { followers_count: 64, id: "178" } });
  assert.equal(await criarClienteIg(f).seguidores("TK", "178"), 64);
  assert.equal(new URL(chamadas[0]!.url).searchParams.get("fields"), "followers_count");
});

test("listarPosts pede 50 posts com tipo e mapeia os campos", async () => {
  const { f, chamadas } = fetchFalso({
    status: 200,
    corpo: { data: [{ id: "m1", media_product_type: "REELS", timestamp: "2026-11-09T11:00:00+0000", permalink: "https://www.instagram.com/reel/x/", caption: "Oi" }, { id: "m2", media_product_type: "FEED", timestamp: "2026-11-08T11:00:00+0000" }] },
  });
  const posts = await criarClienteIg(f).listarPosts("TK", "178", new Date("2026-11-01T00:00:00Z"));
  assert.deepEqual(posts, [
    { id: "m1", tipo: "REELS", timestamp: "2026-11-09T11:00:00+0000", permalink: "https://www.instagram.com/reel/x/", legenda: "Oi" },
    { id: "m2", tipo: "FEED", timestamp: "2026-11-08T11:00:00+0000", permalink: null, legenda: null },
  ]);
  const u = new URL(chamadas[0]!.url);
  assert.equal(u.searchParams.get("fields"), "id,media_product_type,timestamp,permalink,caption");
  assert.equal(u.searchParams.get("limit"), "50");
});

// Devolve as respostas em sequência; a última se repete.
function fetchSequencial(respostas: unknown[]) {
  const urls: string[] = [];
  const f = (async (url: string | URL | Request) => {
    urls.push(String(url));
    const corpo = respostas[Math.min(urls.length - 1, respostas.length - 1)];
    return new Response(JSON.stringify(corpo), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, urls };
}

const PROXIMA = `${IG_BASE}/178/media?fields=id&limit=50&after=CURSOR&access_token=TK`;
const pagina1 = {
  data: [{ id: "m1", timestamp: "2026-11-09T11:00:00+0000" }, { id: "m2", timestamp: "2026-11-08T11:00:00+0000" }],
  paging: { next: PROXIMA },
};
const pagina2 = { data: [{ id: "m3", timestamp: "2026-11-01T11:00:00+0000" }] };

test("listarPosts segue paging.next como veio (sem repetir o token) e para quando não há próxima", async () => {
  const { f, urls } = fetchSequencial([pagina1, pagina2]);
  const posts = await criarClienteIg(f).listarPosts("TK", "178", new Date("2026-11-02T00:00:00Z"));
  assert.deepEqual(posts.map((p) => p.id), ["m1", "m2", "m3"]);
  assert.equal(urls.length, 2);
  assert.equal(urls[1], PROXIMA);
});

test("listarPosts para quando o último post da página é anterior a desde", async () => {
  const { f, urls } = fetchSequencial([pagina1, pagina2]);
  const posts = await criarClienteIg(f).listarPosts("TK", "178", new Date("2026-11-08T12:00:00Z"));
  assert.deepEqual(posts.map((p) => p.id), ["m1", "m2"]);
  assert.equal(urls.length, 1);
});

test("listarPosts lê no máximo 10 páginas", async () => {
  const { f, urls } = fetchSequencial([pagina1]);
  const posts = await criarClienteIg(f).listarPosts("TK", "178", new Date("2020-01-01T00:00:00Z"));
  assert.equal(urls.length, 10);
  assert.equal(posts.length, 20);
});

test("erro numa página seguinte não carrega o token da URL de paging.next", async () => {
  let n = 0;
  const f = (async () => {
    n++;
    if (n === 1) return new Response(JSON.stringify({ data: pagina1.data, paging: { next: `${IG_BASE}/178/media?after=C&access_token=TK-SEGREDO` } }), { status: 200 });
    throw new Error(`falhou ${IG_BASE}/178/media?after=C&access_token=TK-SEGREDO`);
  }) as typeof fetch;
  const e = await criarClienteIg(f).listarPosts("TK-SEGREDO", "178", new Date("2020-01-01T00:00:00Z")).catch((x: unknown) => x);
  assert.ok(e instanceof ErroIg);
  assert.ok(!e.message.includes("TK-SEGREDO"));
  assert.match(e.message, /\[TOKEN\]/);
});

test("insightsPost lê values[0].value e também total_value", async () => {
  const { f, chamadas } = fetchFalso({
    status: 200,
    corpo: { data: [
      { name: "reach", values: [{ value: 111 }] }, { name: "likes", values: [{ value: 2 }] }, { name: "comments", values: [{ value: 0 }] },
      { name: "saved", values: [{ value: 0 }] }, { name: "shares", values: [{ value: 1 }] }, { name: "views", total_value: { value: 210 } },
    ] },
  });
  const n = await criarClienteIg(f).insightsPost("TK", "m1");
  assert.deepEqual(n, { alcance: 111, curtidas: 2, comentarios: 0, salvos: 0, compartilhamentos: 1, views: 210 });
  assert.equal(new URL(chamadas[0]!.url).pathname, "/v25.0/m1/insights");
  assert.equal(new URL(chamadas[0]!.url).searchParams.get("metric"), "reach,likes,comments,saved,shares,views");
});

test("insights sem lista é erro da Meta, não zero", async () => {
  const { f } = fetchFalso({ status: 200, corpo: { foo: 1 } });
  await assert.rejects(criarClienteIg(f).insightsPost("TK", "m1"), (e) => e instanceof ErroIg && /sem lista/.test(e.message));
});
