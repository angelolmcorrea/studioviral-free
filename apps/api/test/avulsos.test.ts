import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, entrar, novoApp, resetar, semear, pegar, subir, PNG, WORKER, CONCLUSAO } from "./helpers.js";
import { pool } from "../src/db/pool.js";
import { criarPedidosDeGeracao } from "../src/relogio/pedidos.js";
import { materializarOcorrencias } from "../src/agenda/ocorrencias.js";
import { criarAvulso, conferirHorarioAvulso, AVULSO_MAX_POR_DIA } from "../src/db/avulsos.js";

const app = await novoApp();
after(() => encerrar(app));
let cookie = "";
beforeEach(async () => {
  await resetar();
  await semear();
  cookie = await entrar(app);
});

// Cria à mão uma avulsa a `minutos` de agora (a rota entra na Task 3).
async function avulsaPronta(minutos: number, conta = "lojaexemplo"): Promise<string> {
  const s = await pool.query<{ id: string }>(
    `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo, avulso)
     VALUES ($1, $2, 1, '10:00', 'carrossel', 'avulso', false, true) RETURNING id`,
    [conta, `avulsa-${Math.random().toString(16).slice(2, 10)}`],
  );
  const o = await pool.query<{ id: string }>(
    `INSERT INTO ocorrencia (slot_id, data_original, horario, briefing)
     VALUES ($1, current_date, now() + make_interval(mins => $2), 'tema de teste') RETURNING id`,
    [s.rows[0]!.id, minutos],
  );
  return o.rows[0]!.id;
}

test("a grade da conta não lista o slot de uso único", async () => {
  await avulsaPronta(120);
  const r = await app.inject({ method: "GET", url: "/api/contas/lojaexemplo/slots", headers: { cookie } });
  const chaves = (r.json().slots as { chave: string }[]).map((s) => s.chave);
  assert.ok(chaves.length > 0);
  assert.ok(chaves.every((c) => !c.startsWith("avulsa-")), chaves.join(","));
});

test("a materialização semanal não cria ocorrência a partir do slot avulso", async () => {
  await avulsaPronta(120);
  const antes = (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE s.avulso")).rows[0]!.n;
  await materializarOcorrencias(new Date());
  const depois = (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE s.avulso")).rows[0]!.n;
  assert.equal(depois, antes);
});

test("o relógio cria o pedido de geração da avulsa que entrou na janela de 3 h", async () => {
  const id = await avulsaPronta(100);
  assert.ok((await criarPedidosDeGeracao(new Date())) >= 1);
  const p = await pool.query("SELECT 1 FROM pedido WHERE ocorrencia_id = $1 AND tipo = 'gerar_peca'", [id]);
  assert.equal(p.rowCount, 1);
});

test("o cronograma mostra a avulsa mesmo sem pedido e marca avulsa: true", async () => {
  const id = await avulsaPronta(300);
  const hoje = new Date().toISOString().slice(0, 10);
  const depois = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const r = await app.inject({ method: "GET", url: `/api/cronograma?de=${hoje}&ate=${depois}&conta=lojaexemplo`, headers: { cookie } });
  const item = (r.json().itens as { id: string; avulsa: boolean }[]).find((i) => i.id === id);
  assert.ok(item, "avulsa não apareceu");
  assert.equal(item!.avulsa, true);
});

const post = (payload: unknown) =>
  app.inject({ method: "POST", url: "/api/pedidos-avulsos", headers: { cookie }, payload: payload as object });
const em = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const corpo = (o: Record<string, unknown> = {}) => ({
  contaId: "lojaexemplo", formato: "carrossel", horario: em(100), briefing: "Golpe do falso boleto da NF-e", chave: "chave-0000-0001", ...o,
});

test("cria a avulsa: slot de uso único, ocorrência com briefing e pedido imediato (dentro de 3 h)", async () => {
  const r = await post(corpo());
  assert.equal(r.statusCode, 201, r.body);
  const { ocorrenciaId, repetido } = r.json();
  assert.equal(repetido, false);
  const o = await pool.query<{ briefing: string; avulso: boolean; formato: string; chave: string; conta_id: string }>(
    `SELECT o.briefing, s.avulso, s.formato, s.chave, s.conta_id FROM ocorrencia o JOIN slot s ON s.id = o.slot_id WHERE o.id = $1`,
    [ocorrenciaId],
  );
  assert.equal(o.rows[0]!.briefing, "Golpe do falso boleto da NF-e");
  assert.equal(o.rows[0]!.avulso, true);
  assert.equal(o.rows[0]!.formato, "carrossel");
  assert.match(o.rows[0]!.chave, /^avulsa-[0-9a-f]{8}$/);
  const p = await pool.query<{ prioridade: number; estado: string }>("SELECT prioridade, estado FROM pedido WHERE ocorrencia_id = $1", [ocorrenciaId]);
  assert.equal(p.rowCount, 1);
  assert.equal(p.rows[0]!.estado, "pendente");
  assert.equal(p.rows[0]!.prioridade, 0); // lojaexemplo está em ensaio
});

test("horário além de 3 h: nasce só a ocorrência; o relógio cria o pedido em T-3h", async () => {
  const r = await post(corpo({ horario: em(60 * 24), chave: "chave-0000-0002" }));
  assert.equal(r.statusCode, 201, r.body);
  const p = await pool.query("SELECT 1 FROM pedido WHERE ocorrencia_id = $1", [r.json().ocorrenciaId]);
  assert.equal(p.rowCount, 0);
});

test("a mesma chave devolve a mesma ocorrência e não cria outra", async () => {
  const a = await post(corpo());
  const b = await post(corpo());
  assert.equal(b.statusCode, 200);
  assert.equal(b.json().repetido, true);
  assert.equal(b.json().ocorrenciaId, a.json().ocorrenciaId);
  assert.equal((await pool.query("SELECT 1 FROM slot WHERE avulso")).rowCount, 1);
});

test("recusa: conta desligada, horário perto demais, passado, longe demais, formato, tema vazio, chave curta", async () => {
  await pool.query("UPDATE conta SET modo = 'desligado' WHERE id = 'outraconta'");
  assert.equal((await post(corpo({ contaId: "outraconta", chave: "chave-0000-0003" }))).statusCode, 409);
  assert.equal((await post(corpo({ horario: em(20), chave: "chave-0000-0004" }))).statusCode, 422); // ensaio: mínimo 30
  assert.equal((await post(corpo({ horario: em(-60), chave: "chave-0000-0005" }))).statusCode, 422);
  assert.equal((await post(corpo({ horario: em(60 * 24 * 100), chave: "chave-0000-0006" }))).statusCode, 422);
  assert.equal((await post(corpo({ formato: "stories", chave: "chave-0000-0007" }))).statusCode, 422);
  assert.equal((await post(corpo({ briefing: "   ", chave: "chave-0000-0008" }))).statusCode, 422);
  assert.equal((await post(corpo({ chave: "curta" }))).statusCode, 422);
  assert.equal((await post(corpo({ contaId: "naoexiste", chave: "chave-0000-0009" }))).statusCode, 404);
  assert.equal((await pool.query("SELECT 1 FROM slot WHERE avulso")).rowCount, 0); // nada vazou das recusas
});

test("conta que publica exige 45 min; 40 min é recusado e 50 min passa", async () => {
  await pool.query("UPDATE conta SET modo = 'direto' WHERE id = 'lojaexemplo'");
  assert.equal((await post(corpo({ horario: em(40), chave: "chave-0000-0010" }))).statusCode, 422);
  const ok = await post(corpo({ horario: em(50), chave: "chave-0000-0011" }));
  assert.equal(ok.statusCode, 201, ok.body);
  const p = await pool.query<{ prioridade: number }>("SELECT prioridade FROM pedido WHERE ocorrencia_id = $1", [ok.json().ocorrenciaId]);
  assert.equal(p.rows[0]!.prioridade, 10);
});

test("sem login a rota responde 401", async () => {
  const r = await app.inject({ method: "POST", url: "/api/pedidos-avulsos", payload: corpo() });
  assert.equal(r.statusCode, 401);
});

test("chamadas simultâneas com a mesma chave: as duas resolvem, uma cria e a outra repete", async () => {
  const dados = { contaId: "lojaexemplo", formato: "carrossel" as const, horario: new Date(Date.now() + 100 * 60_000), briefing: "Tema de corrida", chave: "chave-corrida-01" };
  // Aquece o pool: sem conexões prontas as chamadas se enfileiram e a corrida não acontece.
  const quentes = await Promise.all(Array.from({ length: 6 }, () => pool.connect()));
  quentes.forEach((q) => q.release());
  const rs = await Promise.all(Array.from({ length: 6 }, () => criarAvulso(dados, new Date())));
  assert.equal(rs.filter((x) => !x.repetido).length, 1);
  assert.equal(new Set(rs.map((x) => x.ocorrenciaId)).size, 1);
  assert.equal((await pool.query("SELECT 1 FROM slot WHERE avulso")).rowCount, 1);
  assert.equal((await pool.query("SELECT 1 FROM ocorrencia WHERE chave_idempotencia = $1", [dados.chave])).rowCount, 1);
});

test("avulsa de ensaio além da janela diz que a geração começa 2 h antes", async () => {
  const r = await post(corpo({ horario: em(60 * 24), chave: "chave-0000-0020" }));
  assert.equal(r.statusCode, 201, r.body);
  const e = await pool.query<{ mensagem: string }>("SELECT mensagem FROM evento WHERE tipo = 'pedido_avulso' ORDER BY em DESC LIMIT 1");
  assert.match(e.rows[0]!.mensagem, /começa 2 h antes/);
});

test("chave com 70 caracteres é recusada, não cortada", async () => {
  assert.equal((await post(corpo({ chave: "a".repeat(70) }))).statusCode, 422);
  assert.equal((await pool.query("SELECT 1 FROM ocorrencia WHERE chave_idempotencia IS NOT NULL")).rowCount, 0);
});

test("briefing: 2001 caracteres é recusado e exatamente 2000 passa", async () => {
  assert.equal((await post(corpo({ briefing: "x".repeat(2001), chave: "chave-0000-0021" }))).statusCode, 422);
  const ok = await post(corpo({ briefing: "x".repeat(2000), chave: "chave-0000-0022" }));
  assert.equal(ok.statusCode, 201, ok.body);
});

test("horário sem fuso é recusado; com Z passa", async () => {
  assert.equal((await post(corpo({ horario: "2030-03-05T10:00", chave: "chave-0000-0023" }))).statusCode, 422);
  assert.equal((await post(corpo({ horario: "2030-03-05", chave: "chave-0000-0024" }))).statusCode, 422);
  const ok = await post(corpo({ horario: em(60 * 24), chave: "chave-0000-0025" }));
  assert.equal(ok.statusCode, 201, ok.body);
});

test("horário com offset numérico (-03:00 e +00:00) é aceito; sem fuso continua recusado", async () => {
  const alvo = Date.now() + 24 * 3_600_000;
  const comOffsetBr = new Date(alvo - 3 * 3_600_000).toISOString().replace("Z", "-03:00");
  const comOffsetZero = new Date(alvo).toISOString().replace("Z", "+00:00");
  const br = await post(corpo({ horario: comOffsetBr, chave: "chave-0000-0030" }));
  assert.equal(br.statusCode, 201, br.body);
  const zero = await post(corpo({ horario: comOffsetZero, chave: "chave-0000-0031" }));
  assert.equal(zero.statusCode, 201, zero.body);
  assert.equal((await post(corpo({ horario: "2030-03-05T10:00", chave: "chave-0000-0032" }))).statusCode, 422);
  assert.equal((await post(corpo({ horario: "2030-03-05", chave: "chave-0000-0033" }))).statusCode, 422);
});

test("conferirHorarioAvulso: ensaio 30 min, publica 45 min, máximo de 90 dias", () => {
  const agora = new Date("2030-03-04T15:00:00Z");
  const mais = (min: number) => new Date(agora.getTime() + min * 60_000);
  assert.throws(() => conferirHorarioAvulso("ensaio", mais(20), agora), /30 min/);
  assert.doesNotThrow(() => conferirHorarioAvulso("ensaio", mais(40), agora));
  assert.throws(() => conferirHorarioAvulso("direto", mais(40), agora), /45 min/);
  assert.doesNotThrow(() => conferirHorarioAvulso("direto", mais(50), agora));
  assert.throws(() => conferirHorarioAvulso("ensaio", mais(60 * 24 * 100), agora), /longe demais/);
});

test("teto diário: a 11ª avulsa da mesma conta em 24 h responde 429; a repetida (mesma chave) não conta", async () => {
  for (let i = 0; i < AVULSO_MAX_POR_DIA; i++) {
    const r = await post(corpo({ horario: em(60 * 24 + i * 10), chave: `chave-teto-${String(i).padStart(4, "0")}` }));
    assert.equal(r.statusCode, 201, `${i}: ${r.body}`);
  }
  const estouro = await post(corpo({ horario: em(60 * 24 + 500), chave: "chave-teto-9999" }));
  assert.equal(estouro.statusCode, 429);
  const repetida = await post(corpo({ horario: em(60 * 24), chave: "chave-teto-0000" }));
  assert.equal(repetida.statusCode, 200);
  assert.equal(repetida.json().repetido, true);
});

test("o cronograma devolve o briefing da avulsa e null nas da grade", async () => {
  const r = await post(corpo({ horario: em(300), chave: "chave-briefing-01", briefing: "Golpe do falso boleto da NF-e" }));
  assert.equal(r.statusCode, 201, r.body);
  const hoje = new Date().toISOString().slice(0, 10);
  const depois = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const lista = await app.inject({ method: "GET", url: `/api/cronograma?de=${hoje}&ate=${depois}&conta=lojaexemplo`, headers: { cookie } });
  const itens = lista.json().itens as { id: string; briefing: string | null; avulsa: boolean }[];
  const a = itens.find((i) => i.id === r.json().ocorrenciaId);
  assert.equal(a!.briefing, "Golpe do falso boleto da NF-e");
  assert.ok(itens.filter((i) => !i.avulsa).every((i) => i.briefing === null));
});

test("o cronograma devolve designId (ocorrência) e designSlotId (slot)", async () => {
  const info = (await pool.query<{ id: string }>("SELECT id FROM design WHERE nome = 'Reel da loja'")).rows[0]!.id;
  const r = await post(corpo({ horario: em(300), chave: "chave-design-0001", designId: info, formato: "reel" }));
  assert.equal(r.statusCode, 201, r.body);
  const hoje = new Date().toISOString().slice(0, 10);
  const depois = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const lista = await app.inject({ method: "GET", url: `/api/cronograma?de=${hoje}&ate=${depois}&conta=lojaexemplo`, headers: { cookie } });
  const itens = lista.json().itens as { id: string; designId: string | null; designSlotId: string | null; avulsa: boolean }[];
  assert.equal(itens.find((i) => i.id === r.json().ocorrenciaId)!.designId, info);
  assert.ok(itens.filter((i) => !i.avulsa).every((i) => i.designId === null && i.designSlotId === null));
});

test("o detalhe da peça avulsa concluída devolve ocorrencia.briefing", async () => {
  const r = await post(corpo({ chave: "chave-briefing-02", briefing: "Golpe do falso boleto da NF-e" }));
  assert.equal(r.statusCode, 201, r.body);
  const p = await pegar(app);
  assert.equal(p.status, 200);
  const pedidoId = p.pedido!.id;
  await subir(app, pedidoId, 1, "image/png", PNG);
  await subir(app, pedidoId, 2, "image/png", PNG);
  const c = await app.inject({
    method: "POST", url: `/api/worker/pedidos/${pedidoId}/concluir?tentativa=1`, headers: WORKER, payload: { ...CONCLUSAO, midias: 2 },
  });
  assert.equal(c.statusCode, 200, c.body);
  const d = await app.inject({ method: "GET", url: `/api/pecas/${c.json().pecaId}`, headers: { cookie } });
  assert.equal(d.statusCode, 200, d.body);
  assert.equal(d.json().peca.ocorrencia.briefing, "Golpe do falso boleto da NF-e");
  // sem escolha, o pedido resolveu o padrão da conta e a peça o guardou: vem com id e nome
  assert.match(d.json().peca.design.id, /^[0-9a-f-]{36}$/);
  assert.equal(typeof d.json().peca.design.nome, "string");
});

test("conta sem design próprio usa o editorial no carrossel; design restrito a outra conta é recusado", async () => {
  await pool.query("UPDATE conta SET modo = 'ensaio' WHERE id = 'outraconta'");
  const padrao = await pool.query("SELECT d.nome FROM conta_design_padrao p JOIN design d ON d.id = p.design_id WHERE p.conta_id = 'outraconta' AND p.formato = 'carrossel'");
  assert.equal(padrao.rows[0]?.nome, "Carrossel editorial");
  const v4 = (await pool.query("SELECT id FROM design WHERE nome = 'Carrossel da loja'")).rows[0].id;
  const r = await post(corpo({ contaId: "outraconta", formato: "carrossel", chave: "chave-restrito-01", designId: v4 }));
  assert.equal(r.statusCode, 422, r.body);
  assert.equal((await pool.query("SELECT 1 FROM slot WHERE avulso")).rowCount, 0);
});

test("Reel sem design (como sai de fábrica): 422 apontando o Importar vídeo; carrossel segue criando", async () => {
  await pool.query("DELETE FROM conta_design_padrao WHERE formato = 'reel'");
  const r = await post(corpo({ formato: "reel", chave: "chave-sem-reel-01" }));
  assert.equal(r.statusCode, 422, r.body);
  assert.match(r.json().error, /Importar vídeo/);
  assert.equal((await post(corpo({ chave: "chave-sem-reel-02" }))).statusCode, 201);
});
