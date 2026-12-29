import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  CONCLUSAO, PNG, WORKER, encerrar, entrar, inserirOcorrencia, novoApp, pecaPronta, pedidoPronto, pegar, resetar, semear, subir,
} from "./helpers.js";
import { rm } from "node:fs/promises";
import path from "node:path";
import { pool } from "../src/db/pool.js";
import { criarPedidosDeGeracao } from "../src/relogio/pedidos.js";
import { dirPeca } from "../src/fila/deposito.js";
import { materializarOcorrencias } from "../src/agenda/ocorrencias.js";
import { registrarVoltaFalhou, registrarVoltaOk } from "../src/relogio/saude.js";

const app = await novoApp();
let cookie: string;
after(() => encerrar(app));
beforeEach(async () => {
  await resetar();
  await semear();
  cookie = await entrar(app);
});

const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });
const patch = (url: string, payload: object) => app.inject({ method: "PATCH", url, headers: { cookie }, payload });
const post = (url: string) => app.inject({ method: "POST", url, headers: { cookie } });

test("GET /api/contas lista as contas na ordem do painel", async () => {
  const r = await get("/api/contas");
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().contas.map((c: { id: string }) => c.id), ["lojaexemplo", "outraconta"]);
});

test("cronograma deriva o estado de cada ocorrência", async () => {
  // Outubro de 2026 já passou quando este plano roda; as de pedidoPronto usam o relógio real.
  await inserirOcorrencia("Seg-0800", "2026-10-05T11:00:00Z"); // passou, sem pedido: perdida
  const pulada = await inserirOcorrencia("Ter-1200", "2026-10-06T15:00:00Z");
  await pool.query("UPDATE ocorrencia SET pulada = true WHERE id = $1", [pulada]);
  // "hoje" no fuso de São Paulo; o intervalo começa um dia antes para cobrir a virada de dia em UTC.
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const ontem = new Date(Date.parse(`${hoje}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const falhou = await pedidoPronto({ chave: "Qua-1900" });
  await pool.query("UPDATE pedido SET estado = 'falhou', erro = 'render travou' WHERE id = $1", [falhou.pedidoId]);
  const gerando = await pedidoPronto({ chave: "Qui-1900" });
  await pool.query("UPDATE pedido SET estado = 'em_execucao' WHERE id = $1", [gerando.pedidoId]);

  const r1 = await get("/api/cronograma?de=2026-10-05&ate=2026-10-06");
  assert.equal(r1.statusCode, 200);
  assert.deepEqual(
    r1.json().itens.map((i: { slot: { chave: string }; estado: string }) => [i.slot.chave, i.estado]),
    [["Seg-0800", "perdida"], ["Ter-1200", "pulada"]],
  );

  // As de pedidoPronto ficam em datas sintéticas de 2030 (data_original), mas o horário é hoje + 170 min.
  const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const r2 = await get(`/api/cronograma?de=${ontem}&ate=${amanha}`);
  const porChave = Object.fromEntries(
    r2.json().itens.map((i: { slot: { chave: string }; estado: string; erro: string | null }) => [i.slot.chave, i]),
  );
  assert.equal(porChave["Qua-1900"].estado, "falhou");
  assert.equal(porChave["Qua-1900"].erro, "render travou");
  assert.equal(porChave["Qui-1900"].estado, "gerando");
});

test("cronograma filtra por conta e valida o intervalo", async () => {
  await inserirOcorrencia("Seg-0800", "2026-11-09T11:00:00Z");
  await inserirOcorrencia("Seg-1900", "2026-11-09T22:00:00Z");
  const r = await get("/api/cronograma?de=2026-11-09&ate=2026-11-09&conta=outraconta");
  assert.deepEqual(r.json().itens.map((i: { conta: { id: string } }) => i.conta.id), ["outraconta"]);
  assert.equal((await get("/api/cronograma?de=2026-11-10&ate=2026-11-09")).statusCode, 422);
  assert.equal((await get("/api/cronograma?de=2026-11-01&ate=2027-01-15")).statusCode, 422);
  assert.equal((await get("/api/cronograma?de=ontem&ate=hoje")).statusCode, 422);
  assert.equal((await get("/api/cronograma?de=2026-11-01&ate=2026-11-09&conta=A_B")).statusCode, 422);
  // 62 dias corridos inclusive passa; 63 não.
  assert.equal((await get("/api/cronograma?de=2026-11-01&ate=2027-01-01")).statusCode, 200);
  assert.equal((await get("/api/cronograma?de=2026-11-01&ate=2027-01-02")).statusCode, 422);
});

test("reprogramar move o horário e cancela o pedido pendente", async () => {
  const { ocorrenciaId, pedidoId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  const novo = new Date(Date.now() + 24 * 3_600_000).toISOString();
  const r = await patch(`/api/ocorrencias/${ocorrenciaId}`, { horario: novo });
  assert.equal(r.statusCode, 200);
  const o = await pool.query<{ horario: Date }>("SELECT horario FROM ocorrencia WHERE id = $1", [ocorrenciaId]);
  assert.equal(o.rows[0]!.horario.toISOString(), novo);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [pedidoId]);
  assert.equal(p.rows[0]!.estado, "cancelado");
});

test("reprogramar recusa: perto demais (422), em geração (409), com peça (409)", async () => {
  const a = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  const perto = new Date(Date.now() + 60 * 60_000).toISOString(); // conta direta precisa de T-2h45 no mínimo
  assert.equal((await patch(`/api/ocorrencias/${a.ocorrenciaId}`, { horario: perto })).statusCode, 422);

  await pool.query("UPDATE pedido SET estado = 'em_execucao' WHERE id = $1", [a.pedidoId]);
  const longe = new Date(Date.now() + 24 * 3_600_000).toISOString();
  assert.equal((await patch(`/api/ocorrencias/${a.ocorrenciaId}`, { horario: longe })).statusCode, 409);

  await pool.query("UPDATE pedido SET estado = 'cancelado' WHERE id = $1", [a.pedidoId]);
  const { ocorrenciaId } = await pecaPronta(app, "Qua-1900");
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, { horario: longe })).statusCode, 409);
});

test("pular marca a ocorrência e cancela o pedido; corpo vazio responde 422", async () => {
  const { ocorrenciaId, pedidoId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, {})).statusCode, 422);
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, { pulada: true })).statusCode, 200);
  const o = await pool.query<{ pulada: boolean }>("SELECT pulada FROM ocorrencia WHERE id = $1", [ocorrenciaId]);
  assert.equal(o.rows[0]!.pulada, true);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [pedidoId]);
  assert.equal(p.rows[0]!.estado, "cancelado");
});

test("detalhe da peça traz conta, slot e mídias; a mídia é servida com o tipo certo", async () => {
  const { pecaId } = await pecaPronta(app);
  const r = await get(`/api/pecas/${pecaId}`);
  assert.equal(r.statusCode, 200);
  const p = r.json().peca;
  assert.equal(p.estado, "programada");
  assert.equal(p.conta.id, "outraconta");
  assert.deepEqual(p.midias.map((m: { ordem: number; tipo: string }) => [m.ordem, m.tipo]), [[1, "png"], [2, "png"]]);
  const m = await get(`/api/pecas/${pecaId}/midia/1`);
  assert.equal(m.statusCode, 200);
  assert.equal(m.headers["content-type"], "image/png");
  assert.deepEqual(m.rawPayload, PNG);
  assert.equal((await get(`/api/pecas/${pecaId}/midia/3`)).statusCode, 404);
});

test("vetar: programada vira vetada; de novo responde 409; inexistente 404", async () => {
  const { pecaId } = await pecaPronta(app);
  assert.equal((await post(`/api/pecas/${pecaId}/vetar`)).statusCode, 200);
  const r = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId]);
  assert.equal(r.rows[0]!.estado, "vetada");
  assert.equal((await post(`/api/pecas/${pecaId}/vetar`)).statusCode, 409);
  assert.equal((await post(`/api/pecas/00000000-0000-0000-0000-000000000000/vetar`)).statusCode, 404);
});

test("sistema mostra o worker online e offline, a fila e os eventos", async () => {
  await app.inject({ method: "POST", url: "/api/worker/sinal", headers: WORKER, payload: { versao: "0.1.0" } });
  await pecaPronta(app);
  const r = await get("/api/sistema");
  assert.equal(r.statusCode, 200);
  const s = r.json();
  assert.equal(s.worker.online, true);
  assert.equal(s.worker.versao, "0.1.0");
  assert.ok(s.pedidos.length >= 1);
  assert.ok(s.eventos.some((e: { tipo: string }) => e.tipo === "peca_gerada"));
  await pool.query("UPDATE worker_sinal SET visto_em = now() - interval '3 minutes'");
  assert.equal((await get("/api/sistema")).json().worker.online, false);
});

const emMin = (min: number): string => new Date(Date.now() + min * 60_000).toISOString();

test("reprogramar pedido que falhou: cancela o antigo e o relógio cria outro", async () => {
  const { ocorrenciaId, pedidoId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  await pool.query("UPDATE pedido SET estado = 'falhou', erro = 'x' WHERE id = $1", [pedidoId]);
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, { horario: emMin(170) })).statusCode, 200);
  const p = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [pedidoId]);
  assert.equal(p.rows[0]!.estado, "cancelado");
  assert.equal(await criarPedidosDeGeracao(new Date()), 1);
  const vivos = await pool.query("SELECT 1 FROM pedido WHERE ocorrencia_id = $1 AND estado = 'pendente'", [ocorrenciaId]);
  assert.equal(vivos.rowCount, 1);
});

test("limites de reprogramação: ensaio 30 min, conta direta 165 min", async () => {
  const ensaio = await inserirOcorrencia("Ter-1200", emMin(600));
  assert.equal((await patch(`/api/ocorrencias/${ensaio}`, { horario: emMin(40) })).statusCode, 200);
  assert.equal((await patch(`/api/ocorrencias/${ensaio}`, { horario: emMin(20) })).statusCode, 422);
  const direta = await inserirOcorrencia("Ter-1900", emMin(600));
  assert.equal((await patch(`/api/ocorrencias/${direta}`, { horario: emMin(170) })).statusCode, 200);
  assert.equal((await patch(`/api/ocorrencias/${direta}`, { horario: emMin(160) })).statusCode, 422);
});

test("vetar peça em ensaio responde 409", async () => {
  const { pecaId } = await pecaPronta(app, "Ter-1200");
  const e = await pool.query<{ estado: string }>("SELECT estado FROM peca WHERE id = $1", [pecaId]);
  assert.equal(e.rows[0]!.estado, "ensaio");
  assert.equal((await post(`/api/pecas/${pecaId}/vetar`)).statusCode, 409);
});

test("pular e reativar; reativar perto demais recusa; pular durante a geração responde 409", async () => {
  const longe = await inserirOcorrencia("Ter-1900", emMin(600));
  assert.equal((await patch(`/api/ocorrencias/${longe}`, { pulada: true })).statusCode, 200);
  assert.equal((await patch(`/api/ocorrencias/${longe}`, { pulada: false })).statusCode, 200);
  const r = await pool.query<{ pulada: boolean }>("SELECT pulada FROM ocorrencia WHERE id = $1", [longe]);
  assert.equal(r.rows[0]!.pulada, false);

  const perto = await inserirOcorrencia("Qua-1900", emMin(60));
  await pool.query("UPDATE ocorrencia SET pulada = true WHERE id = $1", [perto]);
  assert.equal((await patch(`/api/ocorrencias/${perto}`, { pulada: false })).statusCode, 422);

  const g = await pedidoPronto({ chave: "Qui-1900", minutosAteT: 600 });
  await pool.query("UPDATE pedido SET estado = 'em_execucao' WHERE id = $1", [g.pedidoId]);
  assert.equal((await patch(`/api/ocorrencias/${g.ocorrenciaId}`, { pulada: true })).statusCode, 409);
});

test("o relógio pula a ocorrência que o painel está editando", { timeout: 10_000 }, async () => {
  const id = await inserirOcorrencia("Ter-1900", emMin(170));
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT 1 FROM ocorrencia WHERE id = $1 FOR UPDATE", [id]);
    assert.equal(await criarPedidosDeGeracao(new Date()), 0);
    await c.query("COMMIT");
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    c.release();
  }
  assert.equal(await criarPedidosDeGeracao(new Date()), 1);
});

test("ocorrência pulada não é entregue ao worker nem concluída", async () => {
  const a = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  await pool.query("UPDATE ocorrencia SET pulada = true WHERE id = $1", [a.ocorrenciaId]);
  assert.equal((await pegar(app)).status, 204);
  await pool.query("UPDATE ocorrencia SET pulada = false WHERE id = $1", [a.ocorrenciaId]);

  await pool.query("UPDATE slot SET formato = 'carrossel' WHERE chave = 'Ter-1900'");
  assert.equal((await pegar(app)).pedido?.id, a.pedidoId);
  await subir(app, a.pedidoId, 1, "image/png", PNG);
  await subir(app, a.pedidoId, 2, "image/png", PNG);
  await pool.query("UPDATE ocorrencia SET pulada = true WHERE id = $1", [a.ocorrenciaId]);
  const r = await app.inject({
    method: "POST", url: `/api/worker/pedidos/${a.pedidoId}/concluir?tentativa=1`, headers: WORKER, payload: { ...CONCLUSAO, midias: 2 },
  });
  assert.equal(r.statusCode, 409);
  assert.match(r.json().error, /pulada/);
  assert.equal((await pool.query("SELECT 1 FROM peca")).rowCount, 0);
});

test("mídia: ordem fora de 1..20 e arquivo ausente respondem 404", async () => {
  const { pecaId } = await pecaPronta(app);
  assert.equal((await get(`/api/pecas/${pecaId}/midia/21`)).statusCode, 404);
  assert.equal((await get(`/api/pecas/${pecaId}/midia/0`)).statusCode, 404);
  await rm(path.join(dirPeca(pecaId), "1.png"));
  const r = await get(`/api/pecas/${pecaId}/midia/1`);
  assert.equal(r.statusCode, 404);
  assert.equal(r.json().error, "arquivo da mídia não encontrado");
});

test("pular durante a conclusão do worker responde 409 e não pula", { timeout: 10_000 }, async () => {
  await pool.query("UPDATE slot SET formato = 'carrossel' WHERE chave = 'Ter-1900'");
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  assert.equal((await pegar(app)).pedido?.id, pedidoId);
  await subir(app, pedidoId, 1, "image/png", PNG);
  await subir(app, pedidoId, 2, "image/png", PNG);

  const c = await pool.connect();
  try {
    // Simula o concluir no meio da transação: trava o pedido, cria a peça e conclui.
    await c.query("BEGIN");
    await c.query("SELECT 1 FROM pedido WHERE id = $1 FOR UPDATE", [pedidoId]);
    await c.query("INSERT INTO peca (ocorrencia_id, estado, formato) VALUES ($1, 'programada', 'carrossel')", [ocorrenciaId]);
    await c.query("UPDATE pedido SET estado = 'concluido' WHERE id = $1", [pedidoId]);
    const resposta = patch(`/api/ocorrencias/${ocorrenciaId}`, { pulada: true });
    await new Promise((r) => setTimeout(r, 200));
    await c.query("COMMIT");
    assert.equal((await resposta).statusCode, 409);
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    c.release();
  }
  const o = await pool.query<{ pulada: boolean }>("SELECT pulada FROM ocorrencia WHERE id = $1", [ocorrenciaId]);
  assert.equal(o.rows[0]!.pulada, false);
});

test("sistema mostra o relógio: nunca rodou, online e parado há mais de 3 minutos", async () => {
  const r0 = (await get("/api/sistema")).json().relogio;
  assert.equal(r0.ultimaVolta, null);
  assert.equal(r0.online, false);
  assert.equal(r0.falhando, false);
  assert.equal(r0.ultimoErro, null);

  await registrarVoltaOk(new Date());
  assert.equal((await get("/api/sistema")).json().relogio.online, true);

  await pool.query("UPDATE relogio_sinal SET ultima_volta = now() - interval '4 minutes'");
  assert.equal((await get("/api/sistema")).json().relogio.online, false);

  await registrarVoltaFalhou(new Date(), "Error: boom");
  const r = (await get("/api/sistema")).json().relogio;
  assert.equal(r.falhando, true);
  assert.equal(r.ultimoErro, "Error: boom");
});

test("detalhe da peça traz o formato da peça, publicarEm e conferirAMao", async () => {
  const { pecaId } = await pecaPronta(app);
  await pool.query("UPDATE slot SET formato = 'reel' WHERE chave = 'Ter-1900'");
  await pool.query("UPDATE peca SET publicar_em = '2030-01-01T12:00:00Z', conferir_a_mao = true WHERE id = $1", [pecaId]);
  const p = (await get(`/api/pecas/${pecaId}`)).json().peca;
  assert.equal(p.slot.formato, "carrossel", "o formato é o da peça, não o da grade atual");
  assert.equal(p.publicarEm, "2030-01-01T12:00:00.000Z");
  assert.equal(p.conferirAMao, true);
});

test("cronograma devolve o horário efetivo (publicar_em) e se a peça pede conferência", async () => {
  const sem = await inserirOcorrencia("Seg-0800", "2026-11-09T11:00:00Z");
  const { pecaId, ocorrenciaId } = await pecaPronta(app, "Ter-1900");
  const em = new Date(Date.now() + 5 * 3_600_000);
  await pool.query("UPDATE peca SET publicar_em = $2, estado = 'falhou', conferir_a_mao = true WHERE id = $1", [pecaId, em]);
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const ate = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const r = await get(`/api/cronograma?de=2026-11-09&ate=${ate}`);
  const itens = r.json().itens as { id: string; horario: string; conferirAMao: boolean }[];
  const a = itens.find((i) => i.id === ocorrenciaId)!;
  assert.equal(a.horario, em.toISOString());
  assert.equal(a.conferirAMao, true);
  assert.equal(itens.find((i) => i.id === sem)!.conferirAMao, false);
  assert.ok(hoje);
});

test("cronograma filtra pelo horário efetivo: peça reprogramada aparece no mês novo e some do antigo", async () => {
  const { pecaId, ocorrenciaId } = await pecaPronta(app, "Ter-1900");
  const orig = await pool.query<{ dia: string }>(
    "SELECT to_char(horario AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia FROM ocorrencia WHERE id = $1",
    [ocorrenciaId],
  );
  const diaOriginal = orig.rows[0]!.dia;
  await pool.query("UPDATE peca SET publicar_em = '2030-02-10T15:00:00Z' WHERE id = $1", [pecaId]);
  const idsDe = async (de: string, ate: string) => ((await get(`/api/cronograma?de=${de}&ate=${ate}`)).json().itens as { id: string }[]).map((i) => i.id);
  assert.ok((await idsDe("2030-02-01", "2030-02-28")).includes(ocorrenciaId));
  assert.ok(!(await idsDe(diaOriginal, diaOriginal)).includes(ocorrenciaId));
});

test("cronograma expõe a hora do slot (HH:MM)", async () => {
  const id = await inserirOcorrencia("Seg-0800", "2026-11-09T11:00:00Z");
  const r = await get("/api/cronograma?de=2026-11-09&ate=2026-11-09");
  const i = (r.json().itens as { id: string; slot: { hora: string } }[]).find((x) => x.id === id)!;
  assert.equal(i.slot.hora, "08:00");
});

test("cronograma esconde vaga de conta desligada e de slot inativo, mas mostra peça", async () => {
  await materializarOcorrencias(new Date());
  const { pecaId } = await pecaPronta(app); // Outra Conta, Ter-1900
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const ate = new Date(Date.parse(`${hoje}T00:00:00Z`) + 20 * 86_400_000).toISOString().slice(0, 10);
  const itens = async () => (await get(`/api/cronograma?de=${hoje}&ate=${ate}&conta=outraconta`)).json().itens as { pecaId: string | null; slot: { chave: string } }[];

  await pool.query("UPDATE slot SET ativo = false WHERE chave = 'Seg-1900'");
  assert.equal((await itens()).filter((i) => i.slot.chave === "Seg-1900").length, 0);

  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  const depois = await itens();
  assert.deepEqual(depois.map((i) => i.pecaId), [pecaId]);
});

test("cronograma mostra item com pedido vivo mesmo de slot inativo", async () => {
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave: "Qua-1900" });
  await pool.query("UPDATE slot SET ativo = false WHERE chave = 'Qua-1900'");
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const ate = new Date(Date.parse(`${hoje}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  const ids = async () => (await get(`/api/cronograma?de=${hoje}&ate=${ate}&conta=outraconta`)).json().itens.map((i: { id: string }) => i.id);
  assert.ok((await ids()).includes(ocorrenciaId));
  await pool.query("UPDATE pedido SET estado = 'cancelado' WHERE id = $1", [pedidoId]);
  assert.ok(!(await ids()).includes(ocorrenciaId));
});

// ---- editar o pedido da vaga (tema e formato)
test("editar tema e formato da avulsa sem peça: grava e mantém o pedido pendente", async () => {
  const s = await pool.query<{ id: string }>(
    `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo, avulso)
     VALUES ('lojaexemplo', 'avulsa-edit0001', 1, '10:00', 'carrossel', 'avulso', false, true) RETURNING id`,
  );
  const o = await pool.query<{ id: string }>(
    `INSERT INTO ocorrencia (slot_id, data_original, horario, briefing)
     VALUES ($1, current_date, now() + interval '100 minutes', 'tema velho') RETURNING id`,
    [s.rows[0]!.id],
  );
  const id = o.rows[0]!.id;
  await criarPedidosDeGeracao(new Date());
  const antes = await pool.query<{ id: string; estado: string }>("SELECT id, estado FROM pedido WHERE ocorrencia_id = $1", [id]);
  assert.equal(antes.rows[0]!.estado, "pendente");

  assert.equal((await patch(`/api/ocorrencias/${id}`, { briefing: "  tema novo  ", formato: "reel" })).statusCode, 200);
  const dep = await pool.query<{ briefing: string; formato: string }>(
    "SELECT o.briefing, s.formato FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE o.id = $1", [id]);
  assert.equal(dep.rows[0]!.briefing, "tema novo");
  assert.equal(dep.rows[0]!.formato, "reel");
  const ped = await pool.query<{ estado: string }>("SELECT estado FROM pedido WHERE id = $1", [antes.rows[0]!.id]);
  assert.equal(ped.rows[0]!.estado, "pendente", "mudar só o tema não pode cancelar o pedido");

  assert.equal((await patch(`/api/ocorrencias/${id}`, { briefing: "ab" })).statusCode, 422);
  assert.equal((await patch(`/api/ocorrencias/${id}`, { briefing: null })).statusCode, 422, "avulsa precisa de tema");
  assert.equal((await patch(`/api/ocorrencias/${id}`, { formato: "story" })).statusCode, 422);
});

test("editar a vaga da grade: tema opcional entra e sai; formato é 422", async () => {
  const { ocorrenciaId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, { briefing: "golpe do boleto" })).statusCode, 200);
  const a = await pool.query<{ briefing: string | null }>("SELECT briefing FROM ocorrencia WHERE id = $1", [ocorrenciaId]);
  assert.equal(a.rows[0]!.briefing, "golpe do boleto");
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, { formato: "reel" })).statusCode, 422);
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, { briefing: null })).statusCode, 200);
  const b = await pool.query<{ briefing: string | null }>("SELECT briefing FROM ocorrencia WHERE id = $1", [ocorrenciaId]);
  assert.equal(b.rows[0]!.briefing, null);
});

test("editar o tema com a peça sendo gerada: 409", async () => {
  const { ocorrenciaId, pedidoId } = await pedidoPronto({ chave: "Ter-1900", minutosAteT: 600 });
  await pool.query("UPDATE pedido SET estado = 'em_execucao' WHERE id = $1", [pedidoId]);
  assert.equal((await patch(`/api/ocorrencias/${ocorrenciaId}`, { briefing: "outro tema" })).statusCode, 409);
});

test("cronograma devolve o permalink da peça publicada (null nas demais)", async () => {
  const a = await pecaPronta(app, "Ter-1900");
  await pool.query(
    "UPDATE peca SET estado = 'publicada', ig_media_id = 'm1', permalink = 'https://www.instagram.com/p/ABC123/', publicada_em = now() WHERE id = $1",
    [a.pecaId],
  );
  const b = await pecaPronta(app, "Qua-1900");
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const ontem = new Date(Date.parse(`${hoje}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const itens = (await get(`/api/cronograma?de=${ontem}&ate=${amanha}`)).json().itens as { id: string; permalink: string | null }[];
  assert.equal(itens.find((i) => i.id === a.ocorrenciaId)?.permalink, "https://www.instagram.com/p/ABC123/");
  assert.equal(itens.find((i) => i.id === b.ocorrenciaId)?.permalink, null);
});

test("worker avisa que foi desativado: o painel mostra offline e desativado; o próximo sinal limpa", async () => {
  const w = (url: string, payload: object = {}) => app.inject({ method: "POST", url, headers: WORKER, payload });
  assert.equal((await w("/api/worker/desativado")).statusCode, 200, "sem sinal anterior não pode dar erro");
  await w("/api/worker/sinal", { versao: "0.1.0" });
  assert.deepEqual(
    [(await get("/api/sistema")).json().worker.online, (await get("/api/sistema")).json().worker.desativado], [true, false],
  );
  assert.equal((await w("/api/worker/desativado")).statusCode, 200);
  const s = (await get("/api/sistema")).json();
  assert.equal(s.worker.online, false, "recém-desativado não pode aparecer online");
  assert.equal(s.worker.desativado, true);
  assert.equal((await app.inject({ method: "POST", url: "/api/worker/desativado" })).statusCode, 401);
  await w("/api/worker/sinal", { versao: "0.1.0" }); // ativado de novo
  const volta = (await get("/api/sistema")).json();
  assert.equal(volta.worker.online, true);
  assert.equal(volta.worker.desativado, false);
});
