import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, pecaDeReel, pecaPronta, resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
});

test("a tabela link_midia e as colunas da 1b existem", async () => {
  const { rows } = await pool.query<{ t: string; c: string }>(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public'`,
  );
  const tem = (t: string, c: string): boolean => rows.some((r) => r.t === t && r.c === c);
  for (const [t, c] of [
    ["link_midia", "token_sha256"], ["peca", "formato"], ["peca", "publicar_em"], ["peca", "publicando_ate"],
    ["peca", "publicacao_iniciada_em"], ["peca", "publicar_tentativas"], ["peca", "conferir_a_mao"],
    ["conta", "token_tentou_em"], ["conta", "token_aviso_em"], ["ocorrencia", "perdida_avisada_em"],
    ["pedido", "parado_avisado_em"],
  ] as const) {
    assert.ok(tem(t, c), `falta ${t}.${c}`);
  }
});

test("a peça guarda o formato da hora da conclusão; mudar a grade depois não muda a peça", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE slot SET formato = 'reel' WHERE chave = 'Ter-1900'");
  const r = await pool.query<{ formato: string }>("SELECT formato FROM peca WHERE id = $1", [pecaId]);
  assert.equal(r.rows[0]!.formato, "carrossel");

  const reel = await pecaDeReel(app);
  const r2 = await pool.query<{ formato: string }>("SELECT formato FROM peca WHERE id = $1", [reel.pecaId]);
  assert.equal(r2.rows[0]!.formato, "reel");
});
