import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, inserirOcorrencia, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { arquivarDesign, criarDesign, definirPadrao, lerDadosDesign, resolverDesign } from "../src/db/designs.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

const base = { nome: "Teste", descricao: "", motor: "carrossel", formato: "carrossel", instrucoesMd: "# tom\nSeco.", contasPermitidas: null };

test("lerDadosDesign recusa motor inválido, Reel, MD grande e nome vazio", () => {
  assert.throws(() => lerDadosDesign({ ...base, motor: "x" }), /motor/);
  assert.throws(() => lerDadosDesign({ ...base, formato: "reel" }), /Importar vídeo/);
  assert.throws(() => lerDadosDesign({ ...base, instrucoesMd: "a".repeat(32769) }), /32 KB/);
  assert.throws(() => lerDadosDesign({ ...base, nome: "  " }), /nome/);
  assert.equal(lerDadosDesign(base).nome, "Teste");
});

test("resolverDesign: ocorrência > slot > padrão; escolha inválida cai no padrão com aviso", async () => {
  const ocId = await inserirOcorrencia("Ter-1200", new Date("2030-01-07T11:00:00Z"));
  const slot = (await pool.query<{ id: string }>("SELECT s.id FROM slot s JOIN ocorrencia o ON o.slot_id = s.id WHERE o.id = $1", [ocId])).rows[0]!;
  const padrao = await resolverDesign(pool, ocId);
  assert.equal(padrao.aviso, null);
  const doSlot = await criarDesign(lerDadosDesign({ ...base }));
  await pool.query("UPDATE slot SET design_id = $1 WHERE id = $2", [doSlot.id, slot.id]);
  assert.equal((await resolverDesign(pool, ocId)).design.id, doSlot.id);
  const daPeca = await criarDesign(lerDadosDesign({ ...base, nome: "Outro" }));
  await pool.query("UPDATE ocorrencia SET design_id = $1 WHERE id = $2", [daPeca.id, ocId]);
  assert.equal((await resolverDesign(pool, ocId)).design.id, daPeca.id);
  await pool.query("UPDATE design SET arquivado = true WHERE id = $1", [daPeca.id]);
  assert.equal((await resolverDesign(pool, ocId)).design.id, doSlot.id);
  await pool.query("UPDATE design SET arquivado = true WHERE id = $1", [doSlot.id]);
  const r = await resolverDesign(pool, ocId);
  assert.equal(r.design.id, padrao.design.id);
  assert.match(r.aviso ?? "", /arquivado/);
});

test("não arquiva design que é padrão; definirPadrao exige formato e conta compatíveis", async () => {
  const p = await resolverDesign(pool, await inserirOcorrencia("Ter-1200", new Date("2030-01-07T11:00:00Z")));
  await assert.rejects(arquivarDesign(p.design.id), /padrão/);
  const info = (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Reel da loja'")).rows[0]!.id;
  await assert.rejects(definirPadrao("outraconta", "reel", info), /não vale para esta conta/);
  await assert.rejects(definirPadrao("lojaexemplo", "carrossel", info), /é de reel, a peça é de carrossel/);
  await definirPadrao("lojaexemplo", "reel", info);
});
