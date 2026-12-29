import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { WORKER, encerrar, entrar, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { lerPedidoPronto, pegarTurno } from "../src/db/chat-fila.js";

const app = await novoApp();
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => {
  await resetar();
  await semear();
  cookie = await entrar(app);
});

const painel = (url: string, payload?: unknown) => app.inject({ method: "POST", url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const worker = (url: string, payload?: unknown) => app.inject({ method: "POST", url, headers: WORKER, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function comMensagem(texto = "Quero um carrossel sobre golpes") {
  const c = (await painel("/api/conversas", { contaId: "lojaexemplo" })).json().conversa as { id: string };
  const m = (await painel(`/api/conversas/${c.id}/mensagens`, { texto })).json().mensagem as { id: number };
  return { conversa: c.id, mensagem: m.id };
}
const amanha = () => new Date(Date.now() + 26 * 3_600_000);
const diaSP = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);

test("sem token as rotas do worker do chat respondem 401; fila vazia responde 204", async () => {
  assert.equal((await app.inject({ method: "POST", url: "/api/worker/chat/pegar" })).statusCode, 401);
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204);
});

test("pegar entrega o turno com conta, histórico e ocupados, e abre o lease", async () => {
  const { mensagem } = await comMensagem();
  const r = await worker("/api/worker/chat/pegar");
  assert.equal(r.statusCode, 200, r.body);
  const t = r.json().turno;
  assert.equal(t.id, mensagem);
  assert.equal(t.tentativa, 1);
  assert.deepEqual(t.conta, { id: "lojaexemplo", nome: "Loja Exemplo", handle: "lojaexemplo", modo: "ensaio" });
  assert.deepEqual(t.historico, [{ papel: "usuario", texto: "Quero um carrossel sobre golpes" }]);
  assert.ok(Array.isArray(t.ocupados));
  assert.ok(new Date(t.leaseAte).getTime() > Date.now());
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204); // já em execução
});

test("responder grava a resposta do agente e marca o turno respondido; repetir dá 409", async () => {
  const { conversa, mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  const r = await worker(`/api/worker/chat/${mensagem}/responder?tentativa=1`, { texto: "Qual dia e hora?" });
  assert.equal(r.statusCode, 200, r.body);
  const lida = (await app.inject({ method: "GET", url: `/api/conversas/${conversa}`, headers: { cookie } })).json().conversa;
  assert.deepEqual(lida.mensagens.map((m: any) => [m.papel, m.turno]), [["usuario", "respondido"], ["agente", null]]);
  assert.equal(lida.mensagens[1].texto, "Qual dia e hora?");
  assert.equal((await worker(`/api/worker/chat/${mensagem}/responder?tentativa=1`, { texto: "de novo" })).statusCode, 409);
});

test("tentativa errada ou ausente: 409 e 422; texto vazio: 422", async () => {
  const { mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  assert.equal((await worker(`/api/worker/chat/${mensagem}/responder?tentativa=7`, { texto: "x" })).statusCode, 409);
  assert.equal((await worker(`/api/worker/chat/${mensagem}/responder`, { texto: "x" })).statusCode, 422);
  assert.equal((await worker(`/api/worker/chat/${mensagem}/responder?tentativa=1`, { texto: "  " })).statusCode, 422);
  assert.equal((await worker(`/api/worker/chat/abc/responder?tentativa=1`, { texto: "x" })).statusCode, 404);
});

test("pedido_pronto válido vem junto da resposta, com o horário calculado em São Paulo", async () => {
  const { conversa, mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  const dia = diaSP(amanha());
  const r = await worker(`/api/worker/chat/${mensagem}/responder?tentativa=1`, {
    texto: "Combinado.", pedido: { formato: "carrossel", dia, hora: "15:30", tema: "Golpe do falso boleto" },
  });
  assert.equal(r.statusCode, 200, r.body);
  const m = (await app.inject({ method: "GET", url: `/api/conversas/${conversa}`, headers: { cookie } })).json().conversa.mensagens[1];
  assert.equal(m.pedidoPronto.formato, "carrossel");
  assert.equal(m.pedidoPronto.hora, "15:30");
  assert.equal(m.pedidoPronto.tema, "Golpe do falso boleto");
  assert.equal(m.pedidoPronto.horario, new Date(`${dia}T15:30:00-03:00`).toISOString());
});

test("pedido_pronto inválido é descartado em silêncio: a resposta de texto fica, sem cartão", async () => {
  const { conversa, mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  const r = await worker(`/api/worker/chat/${mensagem}/responder?tentativa=1`, {
    texto: "Combinado.", pedido: { formato: "stories", dia: "2020-01-01", hora: "25:99", tema: "x" },
  });
  assert.equal(r.statusCode, 200);
  const m = (await app.inject({ method: "GET", url: `/api/conversas/${conversa}`, headers: { cookie } })).json().conversa.mensagens[1];
  assert.equal(m.pedidoPronto, null);
});

test("falhar devolve o turno à fila na 1ª tentativa e dá falhou na 2ª", async () => {
  const { conversa, mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  assert.equal((await worker(`/api/worker/chat/${mensagem}/falhar?tentativa=1`, { erro: "claude caiu" })).statusCode, 200);
  const outra = await worker("/api/worker/chat/pegar");
  assert.equal(outra.json().turno.tentativa, 2);
  await worker(`/api/worker/chat/${mensagem}/falhar?tentativa=2`, { erro: "claude caiu de novo" });
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204);
  const lida = (await app.inject({ method: "GET", url: `/api/conversas/${conversa}`, headers: { cookie } })).json().conversa;
  assert.equal(lida.mensagens[0].turno, "falhou");
});

test("lease vencido devolve o turno à fila (o worker sumiu no meio)", async () => {
  const { mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  await pool.query("UPDATE mensagem SET lease_ate = now() - interval '1 second' WHERE id = $1", [mensagem]);
  const r = await worker("/api/worker/chat/pegar");
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().turno.tentativa, 2);
});

test("lerPedidoPronto: formato, dia, hora, tema e horário mínimo", async () => {
  const agora = new Date();
  const dia = diaSP(amanha());
  const bom = { formato: "reel", dia, hora: "10:00", tema: "Tema válido" };
  assert.ok(await lerPedidoPronto(bom, "ensaio", agora));
  assert.equal(await lerPedidoPronto({ ...bom, formato: "stories" }, "ensaio", agora), null);
  assert.equal(await lerPedidoPronto({ ...bom, dia: "2020-01-01" }, "ensaio", agora), null);
  assert.equal(await lerPedidoPronto({ ...bom, hora: "24:00" }, "ensaio", agora), null);
  assert.equal(await lerPedidoPronto({ ...bom, tema: "ab" }, "ensaio", agora), null);
  assert.equal(await lerPedidoPronto({ ...bom, tema: "a".repeat(2001) }, "ensaio", agora), null);
  assert.equal(await lerPedidoPronto(null, "ensaio", agora), null);
  assert.equal(await lerPedidoPronto("texto", "ensaio", agora), null);
});

test("duas chamadas concorrentes de pegarTurno com UM turno pendente: só uma recebe", async () => {
  await comMensagem();
  const aquecidos = await Promise.all([pool.connect(), pool.connect(), pool.connect(), pool.connect()]);
  aquecidos.forEach((c) => c.release());
  const [a, b] = await Promise.all([pegarTurno(new Date()), pegarTurno(new Date())]);
  assert.equal([a, b].filter((x) => x !== null).length, 1);
});

test("pegar traz o histórico só até o turno pego, no máximo 30, em ordem", async () => {
  const { conversa } = await comMensagem("primeira");
  await pool.query("UPDATE mensagem SET turno = 'respondido' WHERE conversa_id = $1", [conversa]);
  for (let i = 0; i < 35; i++) {
    await pool.query("INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, $2, $3, $4)", [conversa, i % 2 ? "agente" : "usuario", `m${i}`, i % 2 ? null : "respondido"]);
  }
  const alvo = (await pool.query<{ id: string }>(
    "INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, 'usuario', 'alvo', 'pendente') RETURNING id", [conversa])).rows[0]!.id;
  await pool.query("INSERT INTO mensagem (conversa_id, papel, texto) VALUES ($1, 'agente', 'depois')", [conversa]);
  const t = (await worker("/api/worker/chat/pegar")).json().turno;
  assert.equal(t.id, Number(alvo));
  assert.equal(t.historico.length, 30);
  assert.equal(t.historico[29].texto, "alvo");
  assert.ok(!t.historico.some((h: any) => h.texto === "depois"));
  assert.equal(t.historico[28].texto, "m34");
});

test("falhar prova a contagem de tentativas: esgotadas, vira falhou e não volta à fila", async () => {
  const { mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  assert.equal((await worker(`/api/worker/chat/${mensagem}/falhar?tentativa=1`, { erro: "e1" })).json().estado, "pendente");
  assert.equal((await pool.query("SELECT tentativas FROM mensagem WHERE id = $1", [mensagem])).rows[0].tentativas, 1);
  await worker("/api/worker/chat/pegar");
  assert.equal((await worker(`/api/worker/chat/${mensagem}/falhar?tentativa=2`, { erro: "e2" })).json().estado, "falhou");
  assert.equal((await pool.query("SELECT tentativas FROM mensagem WHERE id = $1", [mensagem])).rows[0].tentativas, 2);
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204);
});

test("lease vencido na última tentativa não volta à fila", async () => {
  const { mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  await pool.query("UPDATE mensagem SET lease_ate = now() - interval '1 second' WHERE id = $1", [mensagem]);
  assert.equal((await worker("/api/worker/chat/pegar")).json().turno.tentativa, 2);
  await pool.query("UPDATE mensagem SET lease_ate = now() - interval '1 second' WHERE id = $1", [mensagem]);
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204);
});

test("responder com pedido e texto ok mas de OUTRA tentativa: 409 e nenhuma mensagem do agente", async () => {
  const { conversa, mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  const r = await worker(`/api/worker/chat/${mensagem}/responder?tentativa=2`, {
    texto: "Combinado.", pedido: { formato: "reel", dia: diaSP(amanha()), hora: "10:00", tema: "Tema válido" },
  });
  assert.equal(r.statusCode, 409);
  const n = await pool.query("SELECT count(*)::int AS n FROM mensagem WHERE conversa_id = $1 AND papel = 'agente'", [conversa]);
  assert.equal(n.rows[0].n, 0);
});

test("texto do agente acima de 4000 caracteres é cortado, sem 500", async () => {
  const { conversa, mensagem } = await comMensagem();
  await worker("/api/worker/chat/pegar");
  const r = await worker(`/api/worker/chat/${mensagem}/responder?tentativa=1`, { texto: "a".repeat(6000) });
  assert.equal(r.statusCode, 200, r.body);
  const m = (await pool.query("SELECT length(texto) AS n FROM mensagem WHERE conversa_id = $1 AND papel = 'agente'", [conversa])).rows[0];
  assert.equal(m.n, 4000);
});
test("pegar não entrega turno abandonado (4 min): vira falhou, e o recente da mesma fila ainda é entregue", async () => {
  const { conversa, mensagem } = await comMensagem("velho");
  await pool.query("UPDATE mensagem SET criado_em = now() - interval '4 minutes' WHERE id = $1", [mensagem]);
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204);
  const r = await pool.query("SELECT turno, erro, lease_ate FROM mensagem WHERE id = $1", [mensagem]);
  assert.equal(r.rows[0].turno, "falhou");
  assert.equal(r.rows[0].erro, "sem resposta do agente");
  assert.equal(r.rows[0].lease_ate, null);
  // um velho na frente (id menor) não trava o recente
  await pool.query("UPDATE mensagem SET turno = 'pendente', erro = NULL WHERE id = $1", [mensagem]);
  await pool.query("INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, 'usuario', 'novo', 'pendente')", [conversa]);
  const t = await worker("/api/worker/chat/pegar");
  assert.equal(t.statusCode, 200, t.body);
  assert.ok(t.json().turno.id > mensagem);
  assert.equal((await pool.query("SELECT turno FROM mensagem WHERE id = $1", [mensagem])).rows[0].turno, "falhou");
});

test("pegar não entrega turno de conversa encerrada nem de conta desligada", async () => {
  const { conversa } = await comMensagem();
  await pool.query("UPDATE conversa SET encerrada = true WHERE id = $1", [conversa]);
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204);
  await pool.query("UPDATE conversa SET encerrada = false WHERE id = $1", [conversa]);
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'lojaexemplo'");
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 204);
  await pool.query("UPDATE conta SET modo = 'ensaio' WHERE id = 'lojaexemplo'");
  assert.equal((await worker("/api/worker/chat/pegar")).statusCode, 200);
});

test("lerPedidoPronto: dia 0000-01-01 (erro de data do Postgres) devolve null", async () => {
  const bom = { formato: "reel", dia: "0000-01-01", hora: "10:00", tema: "Tema válido" };
  assert.equal(await lerPedidoPronto(bom, "ensaio", new Date()), null);
  assert.equal(await lerPedidoPronto({ ...bom, dia: "2026-02-31" }, "ensaio", new Date()), null);
});
