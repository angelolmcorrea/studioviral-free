import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";

after(() => pool.end());
beforeEach(() => resetar());

test("as tabelas existem", async () => {
  const { rows } = await pool.query<{ t: string }>(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'",
  );
  const nomes = rows.map((r) => r.t);
  for (const t of ["conta", "evento", "midia", "ocorrencia", "pedido", "peca", "sessao", "slot", "usuario", "worker_sinal"]) {
    assert.ok(nomes.includes(t), `falta a tabela ${t}`);
  }
});

test("só um pedido de geração vivo por ocorrência; cancelado não conta", async () => {
  await pool.query("INSERT INTO conta (id, nome, handle, cor) VALUES ('xx', 'X', 'x', '#000000')");
  const s = await pool.query<{ id: string }>(
    "INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar) VALUES ('xx', 'Seg-0800', 1, '08:00', 'reel', 'p') RETURNING id",
  );
  const o = await pool.query<{ id: string }>(
    "INSERT INTO ocorrencia (slot_id, data_original, horario) VALUES ($1, '2026-11-09', '2026-11-09T11:00:00Z') RETURNING id",
    [s.rows[0]!.id],
  );
  const novo = () =>
    pool.query(
      "INSERT INTO pedido (tipo, ocorrencia_id, disponivel_em, prazo_limite) VALUES ('gerar_peca', $1, now(), now())",
      [o.rows[0]!.id],
    );
  await novo();
  await assert.rejects(novo(), (e: { code?: string }) => e.code === "23505");
  await pool.query("UPDATE pedido SET estado = 'cancelado'");
  await novo();
});

test("avulso: slot de uso único nunca pode ser ativo; idempotência é única", async () => {
  await semear();
  await assert.rejects(
    pool.query(
      `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo, avulso)
       VALUES ('lojaexemplo', 'avulsa-x1', 1, '10:00', 'carrossel', 'avulso', true, true)`,
    ),
    /check|verifica/i,
  );
  const s = await pool.query<{ id: string }>(
    `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo, avulso)
     VALUES ('lojaexemplo', 'avulsa-x2', 1, '10:00', 'carrossel', 'avulso', false, true) RETURNING id`,
  );
  const ins = (chave: string) =>
    pool.query(
      `INSERT INTO ocorrencia (slot_id, data_original, horario, briefing, chave_idempotencia)
       VALUES ($1, '2030-01-07', '2030-01-07T13:00:00Z', 'tema', $2)`,
      [s.rows[0]!.id, chave],
    );
  await ins("chave-unica-0001");
  await assert.rejects(
    pool.query(
      `INSERT INTO ocorrencia (slot_id, data_original, horario, briefing, chave_idempotencia)
       VALUES ($1, '2030-01-08', '2030-01-08T13:00:00Z', 'tema', 'chave-unica-0001')`,
      [s.rows[0]!.id],
    ),
    /unique|duplicate|unicidade|duplicar/i,
  );
});

test("chat: só mensagem do usuário tem turno; texto tem limite; apagar a conversa apaga as mensagens", async () => {
  await semear();
  const u = await pool.query<{ id: string }>("SELECT id FROM usuario LIMIT 1");
  const c = await pool.query<{ id: string }>(
    "INSERT INTO conversa (conta_id, usuario_id) VALUES ('lojaexemplo', $1) RETURNING id",
    [u.rows[0]!.id],
  );
  const conversa = c.rows[0]!.id;
  await pool.query("INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, 'usuario', 'oi', 'pendente')", [conversa]);
  await pool.query("INSERT INTO mensagem (conversa_id, papel, texto) VALUES ($1, 'agente', 'olá')", [conversa]);
  // usuário sem turno e agente com turno são recusados
  await assert.rejects(pool.query("INSERT INTO mensagem (conversa_id, papel, texto) VALUES ($1, 'usuario', 'x')", [conversa]), /check|verifica/i);
  await assert.rejects(pool.query("INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, 'agente', 'x', 'pendente')", [conversa]), /check|verifica/i);
  await assert.rejects(pool.query("INSERT INTO mensagem (conversa_id, papel, texto, turno) VALUES ($1, 'usuario', $2, 'pendente')", [conversa, "a".repeat(4001)]), /check|verifica/i);
  await pool.query("DELETE FROM conversa WHERE id = $1", [conversa]);
  assert.equal((await pool.query("SELECT 1 FROM mensagem")).rowCount, 0);
});
