import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { inserirOcorrencia, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { criarPedidosDeGeracao, expirarPedidos } from "../src/relogio/pedidos.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear(); // lojaexemplo = ensaio, outraconta = direto
});

interface P { estado: string; prioridade: number; disponivel_em: Date; prazo_limite: Date; erro: string | null }
async function pedidos(): Promise<P[]> {
  const r = await pool.query<P>("SELECT estado, prioridade, disponivel_em, prazo_limite, erro FROM pedido ORDER BY criado_em");
  return r.rows;
}

// Outra Conta Seg-1900 em 09/11 = 22:00 UTC. Conta direta: nasce em T-3h (19:00Z), prazo T-2h30 (19:30Z).
test("conta direta: o pedido nasce em T-3h com prazo em T-2h30 e prioridade normal", async () => {
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T18:59:00Z")), 0);
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T19:00:00Z")), 1);
  const [p] = await pedidos();
  assert.equal(p!.estado, "pendente");
  assert.equal(p!.prioridade, 10);
  assert.equal(p!.disponivel_em.toISOString(), "2026-11-09T19:00:00.000Z");
  assert.equal(p!.prazo_limite.toISOString(), "2026-11-09T19:30:00.000Z");
});

// Loja Exemplo Seg-0800 em 09/11 = 11:00 UTC. Ensaio: nasce em T-2h (09:00Z), prazo em T.
test("ensaio: o pedido nasce em T-2h, com prazo em T e prioridade baixa", async () => {
  await inserirOcorrencia("Seg-0800", "2026-11-09T11:00:00Z");
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T08:00:00Z")), 0);
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T09:00:00Z")), 1);
  const [p] = await pedidos();
  assert.equal(p!.prioridade, 0);
  assert.equal(p!.disponivel_em.toISOString(), "2026-11-09T09:00:00.000Z");
  assert.equal(p!.prazo_limite.toISOString(), "2026-11-09T11:00:00.000Z");
});

test("rodar duas vezes não duplica; ocorrência pulada, passada ou de conta desligada não gera pedido", async () => {
  const o = await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  // Segunda ocorrência dentro da janela (data_original diferente), pulada: não pode gerar pedido.
  await inserirOcorrencia("Seg-1900", "2026-11-09T21:00:00Z", "2026-11-02");
  await pool.query("UPDATE ocorrencia SET pulada = true WHERE id <> $1", [o]);
  await criarPedidosDeGeracao(new Date("2026-11-09T19:10:00Z"));
  await criarPedidosDeGeracao(new Date("2026-11-09T19:10:00Z"));
  assert.equal((await pedidos()).length, 1);

  await resetar();
  await semear();
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T22:00:01Z")), 0, "horário já passou");
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T19:10:00Z")), 0, "conta desligada");
});

test("pedido cancelado não impede um novo", async () => {
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  await criarPedidosDeGeracao(new Date("2026-11-09T19:00:00Z"));
  await pool.query("UPDATE pedido SET estado = 'cancelado'");
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T19:05:00Z")), 1);
});

test("pendente que passou do prazo falha e registra evento de erro", async () => {
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  await criarPedidosDeGeracao(new Date("2026-11-09T19:00:00Z"));
  const r = await expirarPedidos(new Date("2026-11-09T19:30:00Z"));
  assert.deepEqual(r, { devolvidos: 0, falhos: 1 });
  const [p] = await pedidos();
  assert.equal(p!.estado, "falhou");
  assert.match(p!.erro!, /prazo de geração passou/);
  const ev = await pool.query<{ nivel: string; mensagem: string; conta_id: string }>("SELECT nivel, mensagem, conta_id FROM evento");
  assert.equal(ev.rows[0]!.nivel, "erro");
  assert.equal(ev.rows[0]!.conta_id, "outraconta");
  assert.match(ev.rows[0]!.mensagem, /Seg-1900/);
  assert.match(ev.rows[0]!.mensagem, /09\/11/);
});

test("lease vencido volta para a fila se ainda há tentativa e prazo; senão falha", async () => {
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  await criarPedidosDeGeracao(new Date("2026-11-09T19:00:00Z"));
  await pool.query("UPDATE pedido SET estado = 'em_execucao', tentativas = 1, lease_ate = '2026-11-09T19:10:00Z'");
  assert.deepEqual(await expirarPedidos(new Date("2026-11-09T19:11:00Z")), { devolvidos: 1, falhos: 0 });
  assert.equal((await pedidos())[0]!.estado, "pendente");

  await pool.query("UPDATE pedido SET estado = 'em_execucao', tentativas = 2, lease_ate = '2026-11-09T19:20:00Z'");
  assert.deepEqual(await expirarPedidos(new Date("2026-11-09T19:21:00Z")), { devolvidos: 0, falhos: 1 });
  const [p] = await pedidos();
  assert.equal(p!.estado, "falhou");
  assert.match(p!.erro!, /parou de responder/);
});

test("não cria pedido cujo prazo já passou", async () => {
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T19:45:00Z")), 0);
});

test("pedido que falhou bloqueia a recriação", async () => {
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  await criarPedidosDeGeracao(new Date("2026-11-09T19:00:00Z"));
  await pool.query("UPDATE pedido SET estado = 'falhou'");
  assert.equal(await criarPedidosDeGeracao(new Date("2026-11-09T19:10:00Z")), 0);
  assert.equal((await pedidos()).length, 1);
});

test("lease vencido depois do prazo falha mesmo com tentativa sobrando", async () => {
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  await criarPedidosDeGeracao(new Date("2026-11-09T19:00:00Z"));
  await pool.query("UPDATE pedido SET estado = 'em_execucao', tentativas = 1, lease_ate = '2026-11-09T19:35:00Z'");
  assert.deepEqual(await expirarPedidos(new Date("2026-11-09T19:36:00Z")), { devolvidos: 0, falhos: 1 });
  const [p] = await pedidos();
  assert.equal(p!.estado, "falhou");
  assert.match(p!.erro!, /parou de responder/);
});
