import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { WORKER, encerrar, novoApp, pedidoPronto, pegar, resetar, semear } from "./helpers.js";
import { expirarPedidos } from "../src/relogio/pedidos.js";
import { lerJsonSeguro } from "../src/app.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

const post = (url: string, payload?: object) =>
  app.inject({ method: "POST", url, headers: WORKER, ...(payload ? { payload } : {}) });

test("sem token as rotas do worker respondem 401", async () => {
  for (const url of ["/api/worker/sinal", "/api/worker/pedidos/pegar"]) {
    const r = await app.inject({ method: "POST", url });
    assert.equal(r.statusCode, 401, url);
  }
});

test("fila vazia responde 204", async () => {
  assert.equal((await pegar(app)).status, 204);
});

test("pegar entrega o pedido com conta, slot e ocorrência, e abre lease de 15 min", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Ter-1200" });
  const r = await pegar(app);
  assert.equal(r.status, 200);
  const p = r.pedido as any;
  assert.equal(p.id, pedidoId);
  assert.equal(p.tipo, "gerar_peca");
  assert.equal(p.tentativa, 1);
  assert.deepEqual(p.conta, { id: "lojaexemplo", nome: "Loja Exemplo", handle: "lojaexemplo", modo: "ensaio" });
  assert.deepEqual(p.slot, { chave: "Ter-1200", formato: "carrossel", pilar: "Dica no escritório" });
  assert.equal(p.ocorrencia.id, ocorrenciaId);
  assert.match(p.ocorrencia.data, /^\d{4}-\d{2}-\d{2}$/);
  const minutos = (new Date(p.leaseAte).getTime() - Date.now()) / 60_000;
  assert.ok(minutos > 14 && minutos <= 15, String(minutos));
  const { rows } = await pool.query<{ estado: string }>("SELECT estado FROM pedido");
  assert.equal(rows[0]!.estado, "em_execucao");
});

test("prioridade normal passa na frente do ensaio, mesmo chegando depois", async () => {
  await pedidoPronto({ chave: "Ter-1200", prioridade: 0, disponivelHaMin: 30 });
  const normal = await pedidoPronto({ chave: "Ter-1900", prioridade: 10, disponivelHaMin: 1 });
  assert.equal((await pegar(app)).pedido!.id, normal.pedidoId);
});

test("não entrega pedido antes de disponível nem depois do prazo", async () => {
  await pedidoPronto({ chave: "Ter-1900", disponivelHaMin: -10 });
  await pedidoPronto({ chave: "Qua-1900", prazoEmMin: -1 });
  assert.equal((await pegar(app)).status, 204);
});

test("dois workers ao mesmo tempo não pegam o mesmo pedido", async () => {
  await pedidoPronto({ chave: "Ter-1900" });
  const [a, b] = await Promise.all([pegar(app), pegar(app)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 204]);
});

test("renovar estende o lease; pedido que não está em execução responde 409; id inválido 404", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900" });
  await pegar(app);
  await pool.query("UPDATE pedido SET lease_ate = now() + interval '1 minute'");
  const r = await post(`/api/worker/pedidos/${pedidoId}/renovar?tentativa=1`, {});
  assert.equal(r.statusCode, 200);
  assert.ok(new Date(r.json().leaseAte).getTime() - Date.now() > 14 * 60_000);
  await pool.query("UPDATE pedido SET estado = 'concluido'");
  assert.equal((await post(`/api/worker/pedidos/${pedidoId}/renovar?tentativa=1`, {})).statusCode, 409);
  assert.equal((await post(`/api/worker/pedidos/nao-e-uuid/renovar?tentativa=1`, {})).statusCode, 404);
});

test("falha transitória devolve à fila; a segunda tentativa falhada encerra com evento de erro", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900" });
  await pegar(app);
  const r1 = await post(`/api/worker/pedidos/${pedidoId}/falhar?tentativa=1`, { erro: "render travou" });
  assert.deepEqual(r1.json(), { estado: "pendente" });
  await pegar(app);
  const r2 = await post(`/api/worker/pedidos/${pedidoId}/falhar?tentativa=2`, { erro: "render travou de novo" });
  assert.deepEqual(r2.json(), { estado: "falhou" });
  const ev = await pool.query<{ nivel: string; mensagem: string }>("SELECT nivel, mensagem FROM evento ORDER BY id");
  assert.deepEqual(ev.rows.map((e) => e.nivel), ["aviso", "erro"]);
  assert.match(ev.rows[1]!.mensagem, /render travou de novo/);
});

test("falha definitiva encerra na primeira tentativa (ex.: limite de uso no ensaio)", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1200", prioridade: 0 });
  await pegar(app);
  const r = await post(`/api/worker/pedidos/${pedidoId}/falhar?tentativa=1`, { erro: "limite de uso do Opus", definitivo: true });
  assert.deepEqual(r.json(), { estado: "falhou" });
});

test("falhar sem motivo responde 422", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900" });
  await pegar(app);
  assert.equal((await post(`/api/worker/pedidos/${pedidoId}/falhar?tentativa=1`, {})).statusCode, 422);
});

test("sinal grava a última vez que o worker apareceu", async () => {
  const r = await post("/api/worker/sinal", { versao: "0.1.0" });
  assert.equal(r.statusCode, 200);
  const { rows } = await pool.query<{ versao: string; visto_em: Date }>("SELECT versao, visto_em FROM worker_sinal");
  assert.equal(rows[0]!.versao, "0.1.0");
  assert.ok(Date.now() - rows[0]!.visto_em.getTime() < 5000);
});

test("worker atrasado (tentativa antiga) não renova nem falha a tentativa atual", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900" });
  await pegar(app);
  await pool.query("UPDATE pedido SET lease_ate = now() - interval '1 minute'");
  await expirarPedidos(new Date());
  assert.equal((await pegar(app)).status, 200);
  assert.equal((await post(`/api/worker/pedidos/${pedidoId}/renovar?tentativa=1`, {})).statusCode, 409);
  assert.equal((await post(`/api/worker/pedidos/${pedidoId}/falhar?tentativa=1`, { erro: "velho" })).statusCode, 409);
  assert.equal((await post(`/api/worker/pedidos/${pedidoId}/renovar?tentativa=2`, {})).statusCode, 200);
  const { rows } = await pool.query<{ estado: string }>("SELECT estado FROM pedido");
  assert.equal(rows[0]!.estado, "em_execucao");
});

test("sem ?tentativa válido, renovar e falhar respondem 422", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900" });
  await pegar(app);
  for (const q of ["", "?tentativa=0", "?tentativa=abc", "?tentativa=1.5", "?tentativa=40000"]) {
    assert.equal((await post(`/api/worker/pedidos/${pedidoId}/renovar${q}`, {})).statusCode, 422, q);
    assert.equal((await post(`/api/worker/pedidos/${pedidoId}/falhar${q}`, { erro: "x" })).statusCode, 422, q);
  }
});

test("corpo JSON vazio vale {}; JSON malformado responde 400", async () => {
  const vazio = await app.inject({
    method: "POST", url: "/api/worker/pedidos/pegar", headers: { ...WORKER, "content-type": "application/json" },
  });
  assert.equal(vazio.statusCode, 204);
  const ruim = await app.inject({
    method: "POST", url: "/api/worker/sinal", headers: { ...WORKER, "content-type": "application/json" }, payload: "{nope",
  });
  assert.equal(ruim.statusCode, 400);
});

test("definitivo precisa ser booleano", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Ter-1900" });
  await pegar(app);
  const r = await post(`/api/worker/pedidos/${pedidoId}/falhar?tentativa=1`, { erro: "x", definitivo: "true" });
  assert.equal(r.statusCode, 422);
});

test("JSON do corpo descarta __proto__ e constructor", async () => {
  assert.deepEqual(Object.keys(lerJsonSeguro('{"__proto__":{"x":1},"constructor":2,"versao":"1"}') as object), ["versao"]);
  const r = await post("/api/worker/sinal", JSON.parse('{"versao":"1"}'));
  assert.equal(r.statusCode, 200);
  const ruim = await app.inject({
    method: "POST", url: "/api/worker/sinal", headers: { ...WORKER, "content-type": "application/json" },
    payload: '{"__proto__":{"x":1},"versao":"1"}',
  });
  assert.equal(ruim.statusCode, 200);
  assert.equal(({} as any).x, undefined);
});

test("pegar entrega o briefing da avulsa e briefing null nas da grade", async () => {
  await pedidoPronto({ chave: "Ter-1200" });
  const a = await pegar(app);
  assert.equal((a.pedido as any).briefing, null);

  const s = await pool.query<{ id: string }>(
    `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo, avulso)
     VALUES ('lojaexemplo', 'avulsa-aaaa0001', 1, '10:00', 'reel', 'avulso', false, true) RETURNING id`,
  );
  const o = await pool.query<{ id: string }>(
    `INSERT INTO ocorrencia (slot_id, data_original, horario, briefing)
     VALUES ($1, '2030-02-04', now() + interval '100 minutes', 'Golpe do falso boleto') RETURNING id`,
    [s.rows[0]!.id],
  );
  await pool.query(
    `INSERT INTO pedido (tipo, ocorrencia_id, prioridade, disponivel_em, prazo_limite)
     VALUES ('gerar_peca', $1, 10, now() - interval '1 minute', now() + interval '60 minutes')`,
    [o.rows[0]!.id],
  );
  const b = await pegar(app);
  assert.equal((b.pedido as any).briefing, "Golpe do falso boleto");
  assert.equal((b.pedido as any).slot.formato, "reel");
  assert.match((b.pedido as any).slot.chave, /^avulsa-/);
});
