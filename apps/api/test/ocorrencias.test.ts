import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { materializarOcorrencias } from "../src/agenda/ocorrencias.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

async function horarioDe(chave: string, data: string): Promise<string | null> {
  const r = await pool.query<{ horario: Date }>(
    `SELECT o.horario FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE s.chave = $1 AND o.data_original = $2`,
    [chave, data],
  );
  return r.rows[0]?.horario.toISOString() ?? null;
}

test("segunda 08:00 em São Paulo vira 11:00 UTC", async () => {
  await materializarOcorrencias(new Date("2026-11-07T15:00:00Z"), 3);
  assert.equal(await horarioDe("Seg-0800", "2026-11-09"), "2026-11-09T11:00:00.000Z");
});

test("materializar de novo não duplica", async () => {
  const agora = new Date("2026-11-07T15:00:00Z");
  const primeira = await materializarOcorrencias(agora, 6);
  const segunda = await materializarOcorrencias(agora, 6);
  assert.equal(primeira, 12); // 7 dias: 5 slots da Loja Exemplo + 7 do Outra Conta
  assert.equal(segunda, 0);
});

test("o dia de hoje vem do relógio de São Paulo, não do UTC", async () => {
  // 02:30 UTC de 08/11 = 23:30 de 07/11 em São Paulo.
  await materializarOcorrencias(new Date("2026-11-08T02:30:00Z"), 0);
  assert.equal(await horarioDe("Sab-1900", "2026-11-07"), "2026-11-07T22:00:00.000Z");
  assert.equal(await horarioDe("Dom-1900", "2026-11-08"), null);
});

test("conta desligada e slot inativo não geram ocorrência", async () => {
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  await pool.query("UPDATE slot SET ativo = false WHERE chave = 'Ter-1200'");
  await materializarOcorrencias(new Date("2026-11-07T15:00:00Z"), 6);
  const { rows } = await pool.query<{ chave: string }>(
    "SELECT DISTINCT s.chave FROM ocorrencia o JOIN slot s ON s.id = o.slot_id ORDER BY 1",
  );
  assert.deepEqual(rows.map((r) => r.chave), ["Qua-1800", "Qui-0800", "Seg-0800", "Sex-1130"]);
});
