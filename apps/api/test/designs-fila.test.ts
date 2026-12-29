import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CONCLUSAO, WORKER, encerrar, novoApp, pegar, pedidoPronto, resetar, semear, subir, MP4 } from "./helpers.js";
import { pegarPedido } from "../src/fila/fila.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await pool.query("DELETE FROM design WHERE nome = 'x'").catch(() => {});
  await resetar();
  await semear();
});

test("o pedido pego traz o design resolvido e o grava em pedido.design_id", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Seg-0800" });
  const info = (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Reel da loja'")).rows[0]!.id;
  await pool.query("UPDATE ocorrencia SET design_id = $1 WHERE id = $2", [info, ocorrenciaId]);
  const p = await pegarPedido(new Date());
  assert.equal(p!.design.id, info);
  assert.equal(p!.design.motor, "carrossel");
  assert.equal(p!.design.aviso, null);
  assert.equal((await pool.query("SELECT design_id FROM pedido WHERE id = $1", [pedidoId])).rows[0].design_id, info);
});

test("design arquivado entre a escolha e o pedido: cai no padrão com aviso", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Seg-0800" });
  const d = (await pool.query<{ id: string }>("INSERT INTO design (nome, motor, formato) VALUES ('x','carrossel','reel') RETURNING id")).rows[0]!.id;
  await pool.query("UPDATE ocorrencia SET design_id = $1 WHERE id = $2", [d, ocorrenciaId]);
  await pool.query("UPDATE design SET arquivado = true WHERE id = $1", [d]);
  const p = await pegarPedido(new Date());
  assert.match(p!.design.aviso ?? "", /arquivado/);
  assert.equal((await pool.query("SELECT design_aviso FROM pedido WHERE id = $1", [pedidoId])).rows[0].design_aviso, p!.design.aviso);
  await pool.query("UPDATE ocorrencia SET design_id = NULL WHERE id = $1", [ocorrenciaId]);
  await pool.query("DELETE FROM design WHERE id = $1", [d]);
});

test("a peça concluída guarda o design do pedido", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Seg-0800" });
  const info = (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Reel da loja'")).rows[0]!.id;
  await pool.query("UPDATE ocorrencia SET design_id = $1 WHERE id = $2", [info, ocorrenciaId]);
  const p = await pegar(app);
  assert.equal(p.pedido?.id, pedidoId);
  await subir(app, pedidoId, 1, "video/mp4", MP4);
  const r = await app.inject({
    method: "POST", url: `/api/worker/pedidos/${pedidoId}/concluir?tentativa=1`, headers: WORKER, payload: { ...CONCLUSAO, midias: 1 },
  });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await pool.query("SELECT design_id FROM peca WHERE ocorrencia_id = $1", [ocorrenciaId])).rows[0].design_id, info);
});

test("conta sem padrão para o formato: o pedido falha de vez com 'sem design'", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800" });
  await pool.query("DELETE FROM conta_design_padrao");
  assert.equal(await pegarPedido(new Date()), null);
  const p = (await pool.query("SELECT estado, erro FROM pedido WHERE id = $1", [pedidoId])).rows[0];
  assert.equal(p.estado, "falhou");
  assert.match(p.erro, /^sem design: /);
});

test("erro inesperado ao resolver o design é relançado, não vira 'sem design'", async () => {
  const { pedidoId } = await pedidoPronto({ chave: "Seg-0800" });
  await pool.query("ALTER TABLE conta_design_padrao RENAME TO conta_design_padrao_x");
  try {
    await assert.rejects(() => pegarPedido(new Date()), /conta_design_padrao/);
  } finally {
    await pool.query("ALTER TABLE conta_design_padrao_x RENAME TO conta_design_padrao");
  }
  const p = (await pool.query("SELECT estado, erro FROM pedido WHERE id = $1", [pedidoId])).rows[0];
  assert.notEqual(p.estado, "falhou");
});
