import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import sharp from "sharp";
import { encerrar, entrar, novoApp, resetar, semear, WORKER } from "./helpers.js";
import { arquivoDoAsset } from "../src/db/perfil-assets.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => { await resetar(); await semear(); cookie = await entrar(app); });

const req = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const PERFIL = {
  identidade: { corFundo: "#ffffff", corTexto: "#111111", corDestaque: "#c0392b", corDestaque2: "#1f5fa8", corNeutro: "#888888", fonteTitulo: "Archivo", fonteCorpo: "Montserrat" },
  ficha: { publico: "PMEs", tom: "Direto", proibido: "Política", cta: "WhatsApp", idioma: "pt-BR" },
};
const png = () => sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).png().toBuffer();
const enviar = async (tipo: string, corpo: Buffer, ct = "image/png") =>
  app.inject({ method: "POST", url: `/api/contas/lojaexemplo/assets?tipo=${tipo}`, headers: { cookie, "content-type": ct }, payload: corpo });

test("sem login: 401", async () => {
  assert.equal((await app.inject({ method: "GET", url: "/api/contas/lojaexemplo/perfil" })).statusCode, 401);
});

test("perfil: GET vazio, PUT, GET preenchido; contraste ruim 422 com a mensagem", async () => {
  assert.deepEqual((await req("GET", "/api/contas/lojaexemplo/perfil")).json().faltando, ["ficha", "identidade", "logo"]);
  assert.equal((await req("PUT", "/api/contas/lojaexemplo/perfil", PERFIL)).statusCode, 200);
  assert.equal((await req("GET", "/api/contas/lojaexemplo/perfil")).json().ficha.cta, "WhatsApp");
  const r = await req("PUT", "/api/contas/lojaexemplo/perfil", { ...PERFIL, identidade: { ...PERFIL.identidade, corTexto: "#f5f5f5" } });
  assert.equal(r.statusCode, 422);
  assert.match(r.json().error, /texto sobre o fundo/);
});

test("perfil: neutro claro demais sobre o fundo é 422", async () => {
  const r = await req("PUT", "/api/contas/lojaexemplo/perfil", { ...PERFIL, identidade: { ...PERFIL.identidade, corNeutro: "#eeeeee" } });
  assert.equal(r.statusCode, 422);
  assert.match(r.json().error, /neutro sobre o fundo/);
});

test("conta inexistente ou id malformado: 404", async () => {
  assert.equal((await req("GET", "/api/contas/nao-existe/perfil")).statusCode, 404);
  assert.equal((await req("GET", "/api/contas/X!/perfil")).statusCode, 404);
});

test("documentos: criar, ler conteúdo, editar, remover; id malformado 404", async () => {
  const c = await req("POST", "/api/contas/lojaexemplo/documentos", { titulo: "Guia", conteudoMd: "# Guia" });
  assert.equal(c.statusCode, 201);
  const id = c.json().id;
  assert.equal((await req("GET", `/api/contas/lojaexemplo/documentos/${id}`)).json().conteudoMd, "# Guia");
  assert.equal((await req("PUT", `/api/contas/lojaexemplo/documentos/${id}`, { titulo: "Guia", conteudoMd: "# B", ordem: 1 })).statusCode, 200);
  assert.equal((await req("DELETE", `/api/contas/lojaexemplo/documentos/${id}`)).statusCode, 200);
  assert.equal((await req("DELETE", "/api/contas/lojaexemplo/documentos/nao-uuid")).statusCode, 404);
});

test("imagens: envia logo, tipo inválido 422, bytes falsos 415; remove", async () => {
  const ok = await enviar("logo", await png());
  assert.equal(ok.statusCode, 201);
  assert.equal((await enviar("banner", await png())).statusCode, 422);
  assert.equal((await enviar("fundo", Buffer.from("isto nao e png"))).statusCode, 415);
  assert.equal((await req("GET", "/api/contas/lojaexemplo/perfil")).json().faltando.includes("logo"), false);
  assert.equal((await req("DELETE", `/api/contas/lojaexemplo/assets/${ok.json().asset.id}`)).statusCode, 200);
});

test("painel lê a imagem; worker lê pela rota própria; worker sem token 401", async () => {
  const id = (await enviar("logo", await png())).json().asset.id;
  const p = await req("GET", `/api/contas/lojaexemplo/assets/${id}`);
  assert.equal(p.statusCode, 200);
  assert.equal(p.headers["content-type"], "image/png");
  const w = await app.inject({ method: "GET", url: `/api/worker/contas/lojaexemplo/assets/${id}`, headers: WORKER });
  assert.equal(w.statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: `/api/worker/contas/lojaexemplo/assets/${id}` })).statusCode, 401);
});

test("linha existe mas arquivo sumiu do disco: GET dá 404, não 500", async () => {
  const id = (await enviar("logo", await png())).json().asset.id;
  await rm(arquivoDoAsset("lojaexemplo", id, "png"));
  assert.equal((await req("GET", `/api/contas/lojaexemplo/assets/${id}`)).statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: `/api/worker/contas/lojaexemplo/assets/${id}`, headers: WORKER })).statusCode, 404);
});
