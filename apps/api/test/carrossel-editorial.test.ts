import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { criarAvulso } from "../src/db/avulsos.js";
import { gravarPerfil, lerPerfil, perfilParaWorker } from "../src/db/perfil.js";
import { lerFicha } from "../src/lib/perfil-regras.js";

const app = await novoApp();
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => { await resetar(); await semear(); cookie = await entrar(app); });

const IDENT = { corFundo: "#ffffff", corTexto: "#111111", corDestaque: "#c0392b", corDestaque2: "#1f5fa8", corNeutro: "#888888", fonteTitulo: "Archivo" as const, fonteCorpo: "Archivo" as const };
const FICHA = { publico: "PMEs", tom: "Direto", proibido: "Política", cta: "WhatsApp", idioma: "pt-BR" };

test("design carrossel em formato reel: 422", async () => {
  const r = await app.inject({ method: "POST", url: "/api/designs", headers: { cookie },
    payload: { nome: "Car reel", descricao: "", motor: "carrossel", formato: "reel", instrucoesMd: "", contasPermitidas: null } });
  assert.equal(r.statusCode, 422, r.body);
});

test("design carrossel em formato carrossel é aceito", async () => {
  const r = await app.inject({ method: "POST", url: "/api/designs", headers: { cookie },
    payload: { nome: "Car ok", descricao: "", motor: "carrossel", formato: "carrossel", instrucoesMd: "", contasPermitidas: null, cores: "conta", fontes: "conta" } });
  assert.equal(r.statusCode, 201, r.body);
});

test("o design semeado aparece para carrossel numa conta", async () => {
  const r = await app.inject({ method: "GET", url: "/api/designs?conta=outraconta&formato=carrossel", headers: { cookie } });
  const d = (r.json().designs as Array<{ nome: string; motor: string; cores: string; fontes: string }>).find((x) => x.nome === "Carrossel editorial");
  assert.ok(d, r.body);
  assert.deepEqual([d.motor, d.cores, d.fontes], ["carrossel", "conta", "conta"]);
});

test("avulso de carrossel com o design editorial numa conta sem design próprio: criado", async () => {
  const id = (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Carrossel editorial'")).rows[0]!.id;
  const r = await criarAvulso({ contaId: "outraconta", formato: "carrossel", horario: new Date(Date.now() + 100 * 60_000), designId: id, briefing: "tema", chave: "carrossel-editorial-01" }, new Date());
  assert.equal(r.repetido, false);
});

test("assinatura de 61 caracteres: 422; de 20: grava e volta no perfil e no worker", async () => {
  assert.throws(() => lerFicha({ ...FICHA, assinatura: "x".repeat(61) }), { statusCode: 422 });
  const f = lerFicha({ ...FICHA, assinatura: "  Loja Exemplo TI  " });
  assert.equal(f.assinatura, "Loja Exemplo TI");
  await gravarPerfil("outraconta", IDENT, f);
  assert.equal((await lerPerfil("outraconta")).ficha?.assinatura, "Loja Exemplo TI");
  assert.equal((await perfilParaWorker(pool, "outraconta")).ficha?.assinatura, "Loja Exemplo TI");
});

test("assinatura vazia ou ausente: fica ausente", async () => {
  assert.equal(lerFicha({ ...FICHA, assinatura: "   " }).assinatura, undefined);
  await gravarPerfil("outraconta", IDENT, lerFicha(FICHA));
  assert.equal((await lerPerfil("outraconta")).ficha?.assinatura, undefined);
});
