import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetar, semear } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { registrarEvento } from "../src/db/eventos.js";
import { criarAvisoNtfy, enviarAvisos } from "../src/avisos/ntfy.js";

after(() => pool.end());
beforeEach(async () => {
  await resetar();
  await semear();
});

test("envia só os erros pendentes, marca notificado e não reenvia", async () => {
  await registrarEvento({ nivel: "erro", tipo: "publicacao_falhou", contaId: "outraconta", mensagem: "Publicação de Ter-1900 falhou: x" });
  await registrarEvento({ nivel: "aviso", tipo: "geracao_devolvida", mensagem: "só aviso" });
  await registrarEvento({ nivel: "erro", tipo: "relogio_falhou", mensagem: "O relógio falhou" });
  const enviados: [string, string][] = [];
  const avisar = async (t: string, m: string) => { enviados.push([t, m]); };
  assert.equal(await enviarAvisos(new Date(), avisar), 2);
  assert.deepEqual(enviados, [
    ["StudioViral · Outra Conta", "Publicação de Ter-1900 falhou: x"],
    ["StudioViral · sistema", "O relógio falhou"],
  ]);
  assert.equal(await enviarAvisos(new Date(), avisar), 0);
});

test("falha no envio para e deixa o resto para a próxima volta; erro com mais de 24 h é ignorado", async () => {
  await registrarEvento({ nivel: "erro", tipo: "a", mensagem: "um" });
  await registrarEvento({ nivel: "erro", tipo: "b", mensagem: "dois" });
  await pool.query("INSERT INTO evento (nivel, tipo, mensagem, em) VALUES ('erro', 'velho', 'velho', now() - interval '25 hours')");
  let n = 0;
  const instavel = async () => { if (n++ === 0) throw new Error("ntfy fora"); };
  assert.equal(await enviarAvisos(new Date(), instavel), 0);
  const enviados: string[] = [];
  assert.equal(await enviarAvisos(new Date(), async (_t, m) => { enviados.push(m); }), 2);
  assert.deepEqual(enviados, ["um", "dois"]);
});

test("sem ntfy configurado não faz nada", async () => {
  await registrarEvento({ nivel: "erro", tipo: "a", mensagem: "um" });
  assert.equal(await enviarAvisos(new Date(), null), 0);
});

test("criarAvisoNtfy publica JSON no servidor com o tópico e recusa tópico curto", async () => {
  const chamadas: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(url), init });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const topico = "sv-3f9c2a7d1e6b4c8a9f0e2d1c";
  await criarAvisoNtfy(`https://ntfy.sh/${topico}`, f)("StudioViral · Outra Conta", "Publicação falhou: ação");
  assert.equal(chamadas[0]!.url, "https://ntfy.sh");
  const corpo = JSON.parse(String(chamadas[0]!.init!.body));
  assert.deepEqual(corpo, { topic: topico, title: "StudioViral · Outra Conta", message: "Publicação falhou: ação", priority: 4, tags: ["warning"] });
  assert.throws(() => criarAvisoNtfy("https://ntfy.sh/curto", f), /tópico/);
});

test("erro HTTP 4xx do ntfy é permanente: marca o evento e segue para o próximo", async () => {
  await registrarEvento({ nivel: "erro", tipo: "a", mensagem: "um" });
  await registrarEvento({ nivel: "erro", tipo: "b", mensagem: "dois" });
  const enviados: string[] = [];
  const avisar = async (_t: string, m: string) => {
    if (m === "um") throw Object.assign(new Error("ntfy respondeu 400"), { status: 400 });
    enviados.push(m);
  };
  assert.equal(await enviarAvisos(new Date(), avisar), 1);
  assert.deepEqual(enviados, ["dois"]);
  const r = await pool.query("SELECT count(*)::int AS n FROM evento WHERE nivel = 'erro' AND notificado_em IS NULL");
  assert.equal(r.rows[0].n, 0, "o evento rejeitado não trava a fila");
});

test("erro 5xx continua parando a volta; falha ao marcar notificado também", async () => {
  await registrarEvento({ nivel: "erro", tipo: "a", mensagem: "um" });
  await registrarEvento({ nivel: "erro", tipo: "b", mensagem: "dois" });
  const r5 = async () => { throw Object.assign(new Error("ntfy respondeu 503"), { status: 503 }); };
  assert.equal(await enviarAvisos(new Date(), r5), 0);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM evento WHERE notificado_em IS NULL")).rows[0].n, 2);

  // Falha ao marcar notificado (trigger que recusa o UPDATE): para a volta sem lançar.
  await pool.query("CREATE FUNCTION recusa_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'recusado'; END $$");
  await pool.query("CREATE TRIGGER t_recusa BEFORE UPDATE ON evento FOR EACH ROW EXECUTE FUNCTION recusa_update()");
  try {
    const enviados: string[] = [];
    assert.equal(await enviarAvisos(new Date(), async (_t, m) => { enviados.push(m); }), 0);
    assert.deepEqual(enviados, ["um"], "parou no primeiro, sem seguir e sem lançar");
  } finally {
    await pool.query("DROP TRIGGER t_recusa ON evento");
    await pool.query("DROP FUNCTION recusa_update()");
  }
});
