import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, inserirOcorrencia, novoApp, pecaDeReel, pedidoPronto, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { materializarOcorrencias } from "../src/agenda/ocorrencias.js";
import { chaveDoSlot } from "../src/db/slots.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  await materializarOcorrencias(new Date());
  cookie = await entrar(app);
});

const req = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const slotId = async (chave: string) => (await pool.query<{ id: string }>("SELECT id FROM slot WHERE chave = $1", [chave])).rows[0]!.id;
// Vagas futuras (sem peça e sem pedido) de um slot, de amanhã em diante (a de hoje não é refeita).
const vagasFuturas = async (id: string) =>
  (await pool.query<{ horario: Date }>(
    `SELECT o.horario FROM ocorrencia o
      WHERE o.slot_id = $1 AND o.horario > now()
        AND NOT EXISTS (SELECT 1 FROM peca WHERE ocorrencia_id = o.id)
        AND NOT EXISTS (SELECT 1 FROM pedido WHERE ocorrencia_id = o.id)
        AND o.data_original > (now() AT TIME ZONE 'America/Sao_Paulo')::date
      ORDER BY o.horario`,
    [id],
  )).rows;
const horaSP = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(d);

test("chaveDoSlot segue o formato do seed", () => {
  assert.equal(chaveDoSlot(3, "18:00"), "Qua-1800");
  assert.equal(chaveDoSlot(6, "07:05"), "Sab-0705");
  assert.equal(chaveDoSlot(0, "19:00"), "Dom-1900");
});

test("lista a grade da conta em ordem de dia e hora", async () => {
  const r = await req("GET", "/api/contas/outraconta/slots");
  assert.equal(r.statusCode, 200);
  const slots = r.json().slots as { chave: string; hora: string; diaSemana: number; ativo: boolean }[];
  assert.equal(slots.length, 7);
  assert.deepEqual(slots[0], { ...slots[0], chave: "Dom-1900", hora: "19:00", diaSemana: 0, ativo: true });
  assert.equal((await req("GET", "/api/contas/nao-existe/slots")).statusCode, 404);
});

test("cria slot com chave calculada e as ocorrências já aparecem", async () => {
  const r = await req("POST", "/api/contas/outraconta/slots", { diaSemana: 1, hora: "07:30", formato: "reel", pilar: "Teste", ativo: true });
  assert.equal(r.statusCode, 201);
  assert.equal(r.json().slot.chave, "Seg-0730");
  assert.ok((await vagasFuturas(r.json().slot.id)).length > 0);
});

test("validação e slot repetido", async () => {
  const base = { diaSemana: 1, hora: "07:30", formato: "reel", pilar: "Teste", ativo: true };
  for (const ruim of [{ hora: "25:00" }, { diaSemana: 7 }, { pilar: "  " }, { formato: "story" }, { ativo: "sim" }]) {
    const r = await req("POST", "/api/contas/outraconta/slots", { ...base, ...ruim });
    assert.equal(r.statusCode, 422, JSON.stringify(ruim));
  }
  const dup = await req("POST", "/api/contas/outraconta/slots", { ...base, hora: "19:00" }); // Seg-1900 já existe
  assert.equal(dup.statusCode, 409);
});

test("grade da Loja Exemplo editável depois do corte", async () => {
  const id = await slotId("Qua-1800");
  const r = await req("PATCH", `/api/slots/${id}`, { hora: "18:30" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().slot.chave, "Qua-1830");
  assert.equal((await req("POST", "/api/contas/lojaexemplo/slots", { diaSemana: 6, hora: "10:00", formato: "reel", pilar: "x", ativo: true })).statusCode, 201);
});

test("mudar a hora refaz as vagas futuras e recalcula a chave; peça e pedido ficam", async () => {
  const id = await slotId("Qua-1900");
  const { ocorrenciaId: comPeca } = await pecaDeReel(app, "Qua-1900");
  const { ocorrenciaId: comPedido } = await pedidoPronto({ chave: "Qua-1900", minutosAteT: 600 });
  const antesPeca = (await pool.query<{ horario: Date }>("SELECT horario FROM ocorrencia WHERE id = $1", [comPeca])).rows[0]!.horario;
  const r = await req("PATCH", `/api/slots/${id}`, { hora: "20:30" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().slot.chave, "Qua-2030");
  const vagas = await vagasFuturas(id);
  assert.ok(vagas.length > 0);
  for (const v of vagas) assert.equal(horaSP(v.horario), "20:30");
  const depoisPeca = (await pool.query<{ horario: Date }>("SELECT horario FROM ocorrencia WHERE id = $1", [comPeca])).rows[0]!.horario;
  assert.equal(depoisPeca.toISOString(), antesPeca.toISOString());
  assert.equal((await pool.query("SELECT 1 FROM ocorrencia WHERE id = $1", [comPedido])).rowCount, 1);
});

test("desativar tira as vagas futuras; reativar devolve; passado fica", async () => {
  const id = await slotId("Seg-1900");
  const passada = await inserirOcorrencia("Seg-1900", "2026-10-05T22:00:00Z");
  assert.equal((await req("PATCH", `/api/slots/${id}`, { ativo: false })).statusCode, 200);
  assert.equal((await vagasFuturas(id)).length, 0);
  assert.equal((await pool.query("SELECT 1 FROM ocorrencia WHERE id = $1", [passada])).rowCount, 1);
  assert.equal((await req("PATCH", `/api/slots/${id}`, { ativo: true })).statusCode, 200);
  assert.ok((await vagasFuturas(id)).length > 0);
});

test("editar só o pilar não mexe nas vagas", async () => {
  const id = await slotId("Sex-1900");
  const antes = await vagasFuturas(id);
  const r = await req("PATCH", `/api/slots/${id}`, { pilar: "Ave da sexta" });
  assert.equal(r.json().slot.pilar, "Ave da sexta");
  assert.deepEqual(await vagasFuturas(id), antes);
  assert.equal((await req("PATCH", `/api/slots/${id}`, {})).statusCode, 422);
  assert.equal((await req("PATCH", "/api/slots/nao-e-uuid", { pilar: "x" })).statusCode, 404);
});

test("mudar a hora não apaga a vaga de hoje (só se move à mão)", async () => {
  const dow = (await pool.query<{ d: string; dow: number }>("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d, extract(dow FROM now() AT TIME ZONE 'America/Sao_Paulo')::int AS dow")).rows[0]!;
  const alvo = (await pool.query<{ id: string; chave: string }>("SELECT id, chave FROM slot WHERE conta_id = 'outraconta' AND dia_semana <> $1 LIMIT 1", [dow.dow])).rows[0]!;
  const hoje = await inserirOcorrencia(alvo.chave, new Date(Date.now() + 60_000), dow.d);
  const r = await req("PATCH", `/api/slots/${alvo.id}`, { hora: "20:30" });
  assert.equal(r.statusCode, 200);
  assert.equal((await pool.query("SELECT 1 FROM ocorrencia WHERE id = $1", [hoje])).rowCount, 1);
});

test("slot criado com hora que já passou hoje não deixa vaga no passado", async () => {
  const dow = (await pool.query<{ dow: number }>("SELECT extract(dow FROM now() AT TIME ZONE 'America/Sao_Paulo')::int AS dow")).rows[0]!.dow;
  const r = await req("POST", "/api/contas/outraconta/slots", { diaSemana: dow, hora: "00:00", formato: "reel", pilar: "Cedo", ativo: true });
  assert.equal(r.statusCode, 201);
  const passadas = await pool.query("SELECT 1 FROM ocorrencia WHERE slot_id = $1 AND horario <= now()", [r.json().slot.id]);
  assert.equal(passadas.rowCount, 0);
});

test("edição sem mudança real não grava evento", async () => {
  const id = await slotId("Sex-1900");
  const antes = (await pool.query("SELECT 1 FROM evento WHERE tipo = 'slot_alterado'")).rowCount;
  const r = await req("PATCH", `/api/slots/${id}`, { hora: "19:00", ativo: true });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().slot.chave, "Sex-1900");
  assert.equal((await pool.query("SELECT 1 FROM evento WHERE tipo = 'slot_alterado'")).rowCount, antes);
});

test("a grade devolve designId do slot, null nos demais", async () => {
  const info = (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Reel da loja'")).rows[0]!.id;
  const reel = (await pool.query<{ id: string }>("SELECT id FROM slot WHERE conta_id = 'lojaexemplo' AND formato = 'reel' ORDER BY chave LIMIT 1")).rows[0]!.id;
  assert.equal((await req("PUT", `/api/slots/${reel}/design`, { designId: info })).statusCode, 200);
  const slots = (await req("GET", "/api/contas/lojaexemplo/slots")).json().slots as { id: string; designId: string | null }[];
  assert.ok(slots.length > 1);
  for (const s of slots) assert.equal(s.designId, s.id === reel ? info : null);
});

test("slot de Reel sem design de Reel na conta: 422 ao criar e ao trocar o formato", async () => {
  await pool.query("DELETE FROM conta_design_padrao WHERE formato = 'reel'");
  const dados = { diaSemana: 1, hora: "07:30", formato: "reel", pilar: "Teste", ativo: true };
  const r = await req("POST", "/api/contas/outraconta/slots", dados);
  assert.equal(r.statusCode, 422, r.body);
  assert.match(r.json().error, /Importar vídeo/);
  const c = await req("POST", "/api/contas/outraconta/slots", { ...dados, formato: "carrossel" });
  assert.equal(c.statusCode, 201, c.body);
  assert.equal((await req("PATCH", `/api/slots/${c.json().slot.id}`, { formato: "reel" })).statusCode, 422);
});
