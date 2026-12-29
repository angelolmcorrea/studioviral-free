import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => { await resetar(); await semear(); });

const ID = ["lojaexemplo", "#ffffff", "#111111", "#c0392b", "#1f5fa8", "#888888", "Archivo", "Archivo"];
const insId = (v: unknown[]) => pool.query(
  `INSERT INTO conta_identidade (conta_id, cor_fundo, cor_texto, cor_destaque, cor_destaque2, cor_neutro, fonte_titulo, fonte_corpo)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, v);

test("identidade: aceita válida; recusa hex e fonte inválidos", async () => {
  await insId(ID);
  await pool.query("DELETE FROM conta_identidade");
  await assert.rejects(insId([...ID.slice(0, 1), "#fff", ...ID.slice(2)]));
  await assert.rejects(insId([...ID.slice(0, 6), "Comic Sans", "Archivo"]));
});

test("asset: no máximo 1 logo por conta; fundos à vontade", async () => {
  const ins = (tipo: string) => pool.query(
    "INSERT INTO conta_asset (conta_id, tipo, ext, mime, bytes, largura, altura) VALUES ('lojaexemplo', $1, 'png', 'image/png', 10, 1, 1)", [tipo]);
  await ins("logo");
  await assert.rejects(ins("logo"), { code: "23505" });
  await ins("fundo");
  await ins("fundo");
});

test("documento: título vazio e conteúdo acima de 64 KB são recusados", async () => {
  const ins = (t: string, c: string) => pool.query("INSERT INTO conta_documento (conta_id, titulo, conteudo_md) VALUES ('lojaexemplo', $1, $2)", [t, c]);
  await assert.rejects(ins("", "x"));
  await assert.rejects(ins("guia", "x".repeat(65537)));
  await ins("guia", "x");
});

test("as 4 tabelas têm FK para conta com ON DELETE CASCADE", async () => {
  for (const t of ["conta_identidade", "conta_ficha", "conta_documento", "conta_asset"]) {
    const fk = await pool.query(`SELECT confdeltype FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'f'`, [t]);
    assert.equal(fk.rows[0]?.confdeltype, "c", t);
  }
});
