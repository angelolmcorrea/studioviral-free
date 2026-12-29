import { test, after } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { estadoProcesso } from "../src/lib/saude-relogio.js";

const app = await novoApp();
after(() => encerrar(app));

test("GET /health responde ok com o banco de teste no ar e o processo recém-subido", async () => {
  const r = await app.inject({ method: "GET", url: "/health" });
  assert.equal(r.statusCode, 200);
  const j = r.json();
  assert.equal(j.status, "ok");
  assert.equal(j.service, "studioviral-api");
  assert.equal(j.db, "up");
  assert.equal(j.relogio.ok, true);
});

test("GET /health responde 503 com o relógio parado há mais de 5 min e volta a 200 com uma volta nova", async () => {
  const inicioOriginal = estadoProcesso.inicio;
  estadoProcesso.inicio = Date.now() - 10 * 60_000;
  try {
    await pool.query(
      `INSERT INTO relogio_sinal (id, ultima_volta, falhando) VALUES (1, now() - interval '6 minutes', false)
       ON CONFLICT (id) DO UPDATE SET ultima_volta = EXCLUDED.ultima_volta, falhando = false`,
    );
    const parado = await app.inject({ method: "GET", url: "/health" });
    assert.equal(parado.statusCode, 503);
    assert.equal(parado.json().status, "degradado");
    assert.equal(parado.json().relogio.ok, false);

    await pool.query("UPDATE relogio_sinal SET ultima_volta = now() WHERE id = 1");
    const vivo = await app.inject({ method: "GET", url: "/health" });
    assert.equal(vivo.statusCode, 200);
    assert.equal(vivo.json().relogio.ok, true);
  } finally {
    estadoProcesso.inicio = inicioOriginal;
    await pool.query("DELETE FROM relogio_sinal");
  }
});
