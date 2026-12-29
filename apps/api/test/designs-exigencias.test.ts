import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, pedidoPronto, resetar, semear } from "./helpers.js";
import { pegarPedido } from "../src/fila/fila.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  await pool.query("UPDATE design SET exige = '{avatar}' WHERE nome = 'Reel de teste'");
  cookie = await entrar(app);
});
const req = (method: "POST" | "PUT", url: string, payload: object) => app.inject({ method, url, headers: { cookie }, payload });
const idDe = async (nome: string) => (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = $1", [nome])).rows[0]!.id;
const COM_AVATAR = "Reel de teste";
const darAvatar = (conta: string) => pool.query(
  "INSERT INTO conta_asset (conta_id, tipo, ext, mime, bytes, largura, altura) VALUES ($1, 'avatar', 'png', 'image/png', 10, 10, 10)", [conta]);
const semAvatar = (conta: string) => pool.query("DELETE FROM conta_asset WHERE conta_id = $1 AND tipo = 'avatar'", [conta]);

test("padrão design que exige avatar em conta sem avatar: 422; com avatar: 200", async () => {
  await semAvatar("outraconta");
  const designId = await idDe(COM_AVATAR);
  const r = await req("PUT", "/api/contas/outraconta/design-padrao", { formato: "reel", designId });
  assert.equal(r.statusCode, 422);
  assert.match(r.body, /exige avatar/);
  await darAvatar("outraconta");
  assert.equal((await req("PUT", "/api/contas/outraconta/design-padrao", { formato: "reel", designId })).statusCode, 200);
});

test("avulso com design que exige avatar em conta sem avatar: 422", async () => {
  await semAvatar("outraconta");
  const r = await req("POST", "/api/pedidos-avulsos", {
    contaId: "outraconta", formato: "reel", horario: new Date(Date.now() + 100 * 60_000).toISOString(), briefing: "Tema qualquer do pedido", chave: "chave-exig-0001", designId: await idDe(COM_AVATAR),
  });
  assert.equal(r.statusCode, 422, r.body);
  assert.match(r.body, /exige avatar/);
});

test("pegarPedido: design resolvido exige avatar e a conta não tem: falha definitiva", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Seg-0800" });
  const slot = (await pool.query<{ conta_id: string; formato: string }>("SELECT s.conta_id, s.formato FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE o.id = $1", [ocorrenciaId])).rows[0]!;
  await semAvatar(slot.conta_id);
  await pool.query("UPDATE conta_design_padrao SET design_id = $1 WHERE conta_id = $2 AND formato = $3", [await idDe(COM_AVATAR), slot.conta_id, slot.formato]);
  assert.equal(await pegarPedido(new Date()), null);
  const p = (await pool.query("SELECT estado, erro FROM pedido WHERE id = $1", [pedidoId])).rows[0];
  assert.equal(p.estado, "falhou");
  assert.match(p.erro, /exige avatar/);
});

test("avulso sem designId: padrão da conta exige avatar e ela não tem: 422", async () => {
  await semAvatar("outraconta");
  await pool.query("UPDATE conta_design_padrao SET design_id = $1 WHERE conta_id = 'outraconta' AND formato = 'reel'", [await idDe(COM_AVATAR)]);
  const r = await req("POST", "/api/pedidos-avulsos", {
    contaId: "outraconta", formato: "reel", horario: new Date(Date.now() + 100 * 60_000).toISOString(), briefing: "Tema qualquer do pedido", chave: "chave-exig-0002",
  });
  assert.equal(r.statusCode, 422, r.body);
  assert.match(r.body, /exige avatar/);
});
