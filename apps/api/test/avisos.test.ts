import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { inserirOcorrencia, pedidoPronto, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { avisarPedidosParados, avisarPerdidas } from "../src/relogio/avisos.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear(); // lojaexemplo = ensaio, outraconta = direto
});

const eventos = async (tipo: string) =>
  (await pool.query<{ nivel: string; mensagem: string }>("SELECT nivel, mensagem FROM evento WHERE tipo = $1", [tipo])).rows;

test("ocorrência que passou do prazo sem pedido nem peça gera um aviso de erro, uma vez", async () => {
  const agora = new Date();
  const id = await inserirOcorrencia("Ter-1900", new Date(agora.getTime() + 60 * 60_000)); // Outra Conta, T+1h: prazo T-2h30 já passou
  await pool.query("UPDATE ocorrencia SET criado_em = now() - interval '1 day' WHERE id = $1", [id]);
  assert.equal(await avisarPerdidas(agora), 1);
  assert.equal(await avisarPerdidas(agora), 0);
  const ev = await eventos("ocorrencia_perdida");
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.nivel, "erro");
  assert.match(ev[0]!.mensagem, /Ter-1900/);
});

test("ocorrência criada depois do prazo (primeira subida) não avisa; com pedido vivo também não", async () => {
  const agora = new Date();
  await inserirOcorrencia("Ter-1900", new Date(agora.getTime() + 60 * 60_000)); // criado_em = agora, depois do prazo
  assert.equal(await avisarPerdidas(agora), 0);
  const { ocorrenciaId } = await pedidoPronto({ chave: "Qua-1900", minutosAteT: 60 });
  await pool.query("UPDATE ocorrencia SET criado_em = now() - interval '1 day' WHERE id = $1", [ocorrenciaId]);
  assert.equal(await avisarPerdidas(agora), 0);
});

test("prazo vencido há 2 dias (conta religada depois de pausa) não avisa; vencido há 1 h avisa", async () => {
  const agora = new Date();
  const antiga = await inserirOcorrencia("Seg-0800", new Date(agora.getTime() - 2 * 24 * 60 * 60_000)); // Outra Conta: prazo = T-2h30, há ~2 dias
  const recente = await inserirOcorrencia("Ter-1900", new Date(agora.getTime() + 90 * 60_000)); // prazo T-2h30 = agora - 1h
  await pool.query("UPDATE ocorrencia SET criado_em = now() - interval '5 days' WHERE id IN ($1, $2)", [antiga, recente]);
  assert.equal(await avisarPerdidas(agora), 1);
  const ev = await eventos("ocorrencia_perdida");
  assert.equal(ev.length, 1);
  assert.match(ev[0]!.mensagem, /Ter-1900/);
});

test("ensaio só é perdido depois do próprio horário", async () => {
  const agora = new Date();
  const futura = await inserirOcorrencia("Seg-0800", new Date(agora.getTime() + 60 * 60_000));
  const passada = await inserirOcorrencia("Ter-1200", new Date(agora.getTime() - 60_000));
  await pool.query("UPDATE ocorrencia SET criado_em = now() - interval '1 day' WHERE id IN ($1, $2)", [futura, passada]);
  assert.equal(await avisarPerdidas(agora), 1);
  assert.match((await eventos("ocorrencia_perdida"))[0]!.mensagem, /Ter-1200/);
});

test("pedido esperando o worker há mais de 10 min avisa uma vez; pedido recém-criado não", async () => {
  const velho = await pedidoPronto({ chave: "Ter-1900", disponivelHaMin: 11 });
  await pool.query("UPDATE pedido SET criado_em = now() - interval '11 minutes' WHERE id = $1", [velho.pedidoId]);
  await pedidoPronto({ chave: "Qua-1900", disponivelHaMin: 5 });
  await pedidoPronto({ chave: "Qui-1900", disponivelHaMin: 30 }); // disponível há 30 min, mas criado agora
  assert.equal(await avisarPedidosParados(new Date()), 1);
  assert.equal(await avisarPedidosParados(new Date()), 0);
  const ev = await eventos("pedido_parado");
  assert.equal(ev[0]!.nivel, "erro");
  assert.match(ev[0]!.mensagem, /Ter-1900/);
});
