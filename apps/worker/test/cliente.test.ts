import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { ClienteApi } from "../src/api/cliente.js";
import { servidorFalso, type Responder } from "./servidor-falso.js";
import { pastaTemp } from "./tmp.js";

const TOKEN = "t".repeat(43);
let responder: Responder = () => ({ status: 500 });
const srv = await servidorFalso((r) => responder(r));
after(() => srv.fechar());
const api = new ClienteApi(srv.url, TOKEN);
const ID = "11111111-1111-1111-1111-111111111111";
const PEDIDO = {
  id: ID, tipo: "gerar_peca", tentativa: 1, leaseAte: "x", prazoLimite: "y",
  conta: { id: "lojaexemplo", nome: "Loja Exemplo", handle: "lojaexemplo", modo: "ensaio" },
  slot: { chave: "Ter-1200", formato: "carrossel", pilar: "Dica" },
  ocorrencia: { id: "o", data: "2026-11-10", horario: "2026-11-10T15:00:00.000Z" },
};

test("pegar manda o token e entende 204 e 200", async () => {
  srv.recebidos.length = 0;
  responder = () => ({ status: 204 });
  assert.deepEqual(await api.pegar(), { tipo: "vazio" });
  const r0 = srv.recebidos[0]!;
  assert.equal(r0.metodo, "POST");
  assert.equal(r0.url, "/api/worker/pedidos/pegar");
  assert.equal(r0.headers.authorization, `Bearer ${TOKEN}`);
  responder = () => ({ status: 200, json: { pedido: PEDIDO } });
  const r = await api.pegar();
  assert.equal(r.tipo, "ok");
  assert.equal(r.tipo === "ok" && r.corpo.pedido.slot.chave, "Ter-1200");
});

test("renovar separa 409, 5xx e 4xx", async () => {
  responder = () => ({ status: 409, json: { error: "pedido não está em execução nesta tentativa" } });
  assert.deepEqual(await api.renovar(ID, 2), { tipo: "conflito", erro: "pedido não está em execução nesta tentativa" });
  assert.equal(srv.recebidos.at(-1)!.url, `/api/worker/pedidos/${ID}/renovar?tentativa=2`);
  responder = () => ({ status: 503, json: { error: "fora" } });
  assert.deepEqual(await api.renovar(ID, 2), { tipo: "instavel", erro: "HTTP 503: fora", rede: false });
  responder = () => ({ status: 422, json: { error: "informe ?tentativa=N" } });
  assert.deepEqual(await api.renovar(ID, 2), { tipo: "recusado", status: 422, erro: "informe ?tentativa=N" });
});

test("subirMidia envia o arquivo com tipo e tamanho", async () => {
  const dir = await pastaTemp("cliente");
  const arq = path.join(dir, "1.png");
  await writeFile(arq, Buffer.from("conteudo-png"));
  responder = () => ({ status: 200, json: { ordem: 1, tipo: "png", bytes: 12 } });
  const r = await api.subirMidia(ID, 1, 1, arq, "image/png", 12);
  assert.equal(r.tipo, "ok");
  const rec = srv.recebidos.at(-1)!;
  assert.equal(rec.metodo, "PUT");
  assert.equal(rec.url, `/api/worker/pedidos/${ID}/midia/1?tentativa=1`);
  assert.equal(rec.headers["content-type"], "image/png");
  assert.equal(rec.headers["content-length"], "12");
  assert.equal(rec.corpo.toString(), "conteudo-png");
});

test("conexão derrubada vira instável de rede", async () => {
  responder = () => ({ status: 200, derrubar: true });
  const r = await api.concluir(ID, 1, { titulo: "t", legenda: "l", post: {}, midias: 1 });
  assert.equal(r.tipo, "instavel");
  assert.equal(r.tipo === "instavel" && r.rede, true);
});

test("upload para porta fechada é seguro de repetir (rede:false)", async () => {
  const dir = await pastaTemp("cliente");
  const arq = path.join(dir, "1.png");
  await writeFile(arq, Buffer.from("conteudo-png"));
  const morto = await servidorFalso(() => ({ status: 200 }));
  const urlMorta = morto.url;
  await morto.fechar();
  const r = await new ClienteApi(urlMorta, TOKEN).subirMidia(ID, 1, 1, arq, "image/png", 12);
  assert.equal(r.tipo, "instavel");
  assert.equal(r.tipo === "instavel" && r.rede, false);
  assert.match(r.tipo === "instavel" ? r.erro : "", /ECONNREFUSED/);
});

test("upload em que o servidor derruba a conexão não é repetido (rede:true)", async () => {
  const dir = await pastaTemp("cliente");
  const arq = path.join(dir, "1.png");
  await writeFile(arq, Buffer.from("conteudo-png"));
  responder = () => ({ status: 200, derrubar: true });
  const r = await api.subirMidia(ID, 1, 1, arq, "image/png", 12);
  assert.equal(r.tipo, "instavel");
  assert.equal(r.tipo === "instavel" && r.rede, true);
});

test("falhar manda erro e definitivo; histórico manda conta e dias na query", async () => {
  responder = () => ({ status: 200, json: { estado: "falhou" } });
  await api.falhar(ID, 1, "limite de uso", true);
  assert.deepEqual(JSON.parse(srv.recebidos.at(-1)!.corpo.toString()), { erro: "limite de uso", definitivo: true });
  responder = () => ({ status: 200, json: { pecas: [] } });
  assert.deepEqual(await api.historico("lojaexemplo", 60), { tipo: "ok", corpo: { pecas: [] } });
  assert.equal(srv.recebidos.at(-1)!.url, "/api/worker/historico?conta=lojaexemplo&dias=60");
});

test("upload abortado pelo signal devolve conflito na hora, sem esperar o servidor", { timeout: 10_000 }, async () => {
  const http = await import("node:http");
  // servidor que recebe e nunca responde
  const mudo = http.createServer(() => undefined);
  await new Promise<void>((ok) => mudo.listen(0, "127.0.0.1", () => ok()));
  const porta = (mudo.address() as import("node:net").AddressInfo).port;
  try {
    const dir = await pastaTemp("cliente");
    const arq = path.join(dir, "1.png");
    await writeFile(arq, Buffer.from("conteudo-png"));
    const c = new AbortController();
    setTimeout(() => c.abort(), 200);
    const t0 = Date.now();
    const r = await new ClienteApi(`http://127.0.0.1:${porta}`, TOKEN).subirMidia(ID, 1, 1, arq, "image/png", 12, c.signal);
    assert.equal(r.tipo, "conflito");
    assert.ok(Date.now() - t0 < 3_000);
    const ja = new AbortController();
    ja.abort();
    assert.equal((await api.subirMidia(ID, 1, 1, arq, "image/png", 12, ja.signal)).tipo, "conflito");
  } finally {
    mudo.closeAllConnections();
    await new Promise<void>((ok) => mudo.close(() => ok()));
  }
});

test("pegarMiniatura: POST sem corpo, 204 = vazio, 200 = design", async () => {
  srv.recebidos.length = 0;
  responder = () => ({ status: 204 });
  assert.deepEqual(await api.pegarMiniatura(), { tipo: "vazio" });
  const rec = srv.recebidos[0]!;
  assert.equal(rec.metodo, "POST");
  assert.equal(rec.url, "/api/worker/miniaturas/pegar");
  assert.equal(rec.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(rec.corpo.length, 0);
  const design = { id: ID, nome: "Seco", motor: "carrossel", formato: "carrossel", instrucoesMd: "" };
  responder = () => ({ status: 200, json: { design } });
  const r = await api.pegarMiniatura();
  assert.equal(r.tipo === "ok" && r.corpo.design.nome, "Seco");
});

test("enviarMiniatura: PUT image/png com o buffer; 409 = conflito", async () => {
  const png = Buffer.from("fake-png-bytes");
  responder = () => ({ status: 200, json: { ok: true } });
  assert.equal((await api.enviarMiniatura(ID, png)).tipo, "ok");
  const rec = srv.recebidos.at(-1)!;
  assert.equal(rec.metodo, "PUT");
  assert.equal(rec.url, `/api/worker/designs/${ID}/miniatura`);
  assert.equal(rec.headers["content-type"], "image/png");
  assert.equal(rec.headers.authorization, `Bearer ${TOKEN}`);
  assert.ok(rec.corpo.equals(png));
  responder = () => ({ status: 409, json: { error: "o design mudou" } });
  assert.deepEqual(await api.enviarMiniatura(ID, png), { tipo: "conflito", erro: "o design mudou" });
});

test("falharMiniatura: POST com { erro } truncado", async () => {
  responder = () => ({ status: 200, json: { ok: true } });
  assert.equal((await api.falharMiniatura(ID, "chrome não abriu")).tipo, "ok");
  const rec = srv.recebidos.at(-1)!;
  assert.equal(rec.metodo, "POST");
  assert.equal(rec.url, `/api/worker/designs/${ID}/miniatura-falhou`);
  assert.deepEqual(JSON.parse(rec.corpo.toString()), { erro: "chrome não abriu" });
});
