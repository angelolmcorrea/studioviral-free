import { test } from "node:test";
import assert from "node:assert/strict";
import {
  diasParaTokenVencer, falhas24h, geraAs, itensDeAtencao, legendaSemFormato, proximosPosts, pecasDaSemana, ultimasPecas, melhorDia, mediaPorDia, percNaoSeguidores, periodoDe, proximaGeracao, resumoEngajamento,
  rotuloGeracao, saudacao, subtituloInicio, textoVariacao, ultimoPost,
  contaGera, diasComAlcance, rotuloWorker, seguidoresDoPeriodo, workerOffline, workerOnline,
} from "./inicio.js";
import type { Dia, Evento, ItemCronograma, PostComNumeros } from "./tipos.js";

const dia = (d: string, o: Partial<Dia> = {}): Dia => ({
  dia: d, seguidores: null, alcance: null, alcanceSeguidores: null, alcanceNaoSeguidores: null, views: null, visitasPerfil: null, contasEngajadas: null, ...o,
});
const post = (publicadoEm: string, o: Partial<PostComNumeros> = {}): PostComNumeros => ({
  mediaId: publicadoEm, tipo: "REELS", publicadoEm, permalink: null, legenda: null, pecaId: null, alcance: null, curtidas: null,
  comentarios: null, salvos: null, compartilhamentos: null, views: null, coletadoEm: null, ...o,
});

test("saudação pelo horário de São Paulo", () => {
  assert.equal(saudacao(new Date("2026-11-12T08:59:00Z")), "Bom dia"); // 05:59
  assert.equal(saudacao(new Date("2026-11-12T14:59:00Z")), "Bom dia"); // 11:59
  assert.equal(saudacao(new Date("2026-11-12T15:00:00Z")), "Boa tarde"); // 12:00
  assert.equal(saudacao(new Date("2026-11-12T20:59:00Z")), "Boa tarde"); // 17:59
  assert.equal(saudacao(new Date("2026-11-12T21:00:00Z")), "Boa noite"); // 18:00
  assert.equal(saudacao(new Date("2026-11-12T02:00:00Z")), "Boa noite"); // 23:00 do dia 11
});

test("período como o resumo da API", () => {
  assert.deepEqual(periodoDe("2026-11-12", 7), { de: "2026-11-05", ate: "2026-11-11" });
});

test("média, melhor dia e % de não seguidores ignoram dias sem dado", () => {
  const l = [
    dia("2026-11-01", { alcance: 100, alcanceNaoSeguidores: 60 }),
    dia("2026-11-02"),
    dia("2026-11-03", { alcance: 301, alcanceNaoSeguidores: 70 }),
    dia("2026-11-04", { alcance: 50 }),
  ];
  assert.equal(mediaPorDia(l), 150);
  assert.equal(melhorDia(l), 301);
  assert.equal(percNaoSeguidores(l), 32); // 130 / 401
});

test("derivações da lista vazia ou só com null devolvem null", () => {
  for (const l of [[], [dia("2026-11-01")]]) {
    assert.equal(mediaPorDia(l), null);
    assert.equal(melhorDia(l), null);
    assert.equal(percNaoSeguidores(l), null);
  }
  assert.equal(percNaoSeguidores([dia("2026-11-01", { alcance: 0, alcanceNaoSeguidores: 0 })]), null);
  assert.equal(melhorDia([dia("2026-11-01", { alcance: 0 })]), 0);
});

test("texto da variação", () => {
  assert.equal(textoVariacao(0.124), "+12%");
  assert.equal(textoVariacao(-0.05), "-5%");
  assert.equal(textoVariacao(0), "0%");
  assert.equal(textoVariacao(null), null);
});

test("engajamento soma só posts do período e trata null como ausente", () => {
  const l = [
    post("2026-11-10T15:00:00Z", { curtidas: 10, comentarios: 2, salvos: 3, compartilhamentos: 1 }),
    post("2026-11-08T15:00:00Z", { curtidas: 5, salvos: null, compartilhamentos: 4 }),
    post("2026-10-01T15:00:00Z", { curtidas: 999, salvos: 99, compartilhamentos: 99 }),
  ];
  assert.deepEqual(resumoEngajamento(l, "2026-11-05", "2026-11-11"), { salvos: 3, envios: 5, interacoes: 25, posts: 2 });
  assert.equal(resumoEngajamento(l, "2026-11-11", "2026-11-11"), null);
  assert.equal(resumoEngajamento([], "2026-11-05", "2026-11-11"), null);
});

test("engajamento: post não coletado não vira zero", () => {
  const nulos = [post("2026-11-08T15:00:00Z"), post("2026-11-09T15:00:00Z")];
  assert.deepEqual(resumoEngajamento(nulos, "2026-11-05", "2026-11-11"), { salvos: null, envios: null, interacoes: null, posts: 2 });
  const alguns = [post("2026-11-08T15:00:00Z"), post("2026-11-09T15:00:00Z", { salvos: 4, curtidas: 10 })];
  assert.deepEqual(resumoEngajamento(alguns, "2026-11-05", "2026-11-11"), { salvos: 4, envios: null, interacoes: 14, posts: 2 });
  const zero = [post("2026-11-08T15:00:00Z", { salvos: 0, compartilhamentos: 0, curtidas: 0, comentarios: 0 })];
  assert.deepEqual(resumoEngajamento(zero, "2026-11-05", "2026-11-11"), { salvos: 0, envios: 0, interacoes: 0, posts: 1 });
  assert.equal(resumoEngajamento([], "2026-11-05", "2026-11-11"), null);
});

test("seguidores do período vêm do último dia com dado do diário", () => {
  const d = [dia("2026-11-05", { seguidores: 210 }), dia("2026-11-06"), dia("2026-11-07", { seguidores: 216 }), dia("2026-11-08")];
  assert.deepEqual(seguidoresDoPeriodo(d, 212), { atual: 216, dia: "2026-11-07", delta: 4 });
  assert.deepEqual(seguidoresDoPeriodo(d, null), { atual: 216, dia: "2026-11-07", delta: null });
  assert.equal(seguidoresDoPeriodo([dia("2026-11-05"), dia("2026-11-06")], 200), null);
  assert.equal(seguidoresDoPeriodo([], 200), null);
});

test("dias com alcance medido", () => {
  assert.equal(diasComAlcance([dia("a", { alcance: 1 }), dia("b"), dia("c", { alcance: 0 })]), 2);
});

test("último post é o mais recente", () => {
  const l = [post("2026-11-08T15:00:00Z"), post("2026-11-10T15:00:00Z"), post("2026-11-09T15:00:00Z")];
  assert.equal(ultimoPost(l)?.publicadoEm, "2026-11-10T15:00:00Z");
  assert.equal(ultimoPost([]), null);
});

const item = (id: string, horario: string, o: Partial<ItemCronograma> = {}): ItemCronograma => ({
  id, conta: { id: "lojaexemplo", nome: "", cor: "" }, slot: { chave: "x", formato: "reel", pilar: "", hora: "08:00" },
  dataOriginal: horario.slice(0, 10), horario, estado: "vaga", pecaId: null, titulo: null, erro: null, conferirAMao: false, ...o,
});

test("gera às: T-3h, ou T-2h em ensaio", () => {
  assert.equal(geraAs("2026-11-16T11:00:00Z", { modo: "direto" }).toISOString(), "2026-11-16T08:00:00.000Z");
  assert.equal(geraAs("2026-11-16T11:00:00Z", { modo: "ensaio" }).toISOString(), "2026-11-16T09:00:00.000Z");
});

test("próxima geração: primeiro vago sem peça cujo pedido ainda não nasceu", () => {
  const conta = { id: "lojaexemplo", modo: "ensaio" as const, ativa: true };
  const agora = new Date("2026-11-12T12:00:00Z");
  const l = [
    item("passado", "2026-11-12T13:00:00Z"), // gera 11:00, já passou
    item("peca", "2026-11-13T11:00:00Z", { pecaId: "p" }),
    item("outra", "2026-11-13T09:00:00Z", { conta: { id: "outraconta", nome: "", cor: "" } }),
    item("alvo", "2026-11-16T11:00:00Z"),
    item("depois", "2026-11-17T11:00:00Z"),
  ];
  assert.equal(proximaGeracao(l, conta, agora)?.toISOString(), "2026-11-16T09:00:00.000Z");
  assert.equal(proximaGeracao([], conta, agora), null);
  // Conta que não gera (desligada ou inativa) não tem próxima geração.
  assert.equal(proximaGeracao(l, { ...conta, modo: "desligado" }, agora), null);
  assert.equal(proximaGeracao(l, { ...conta, ativa: false }, agora), null);
  assert.equal(contaGera(conta), true);
  assert.equal(contaGera({ ativa: true, modo: "desligado" }), false);
  assert.equal(rotuloGeracao(new Date("2026-11-16T08:00:00Z"), agora), "segunda, 05:00");
  assert.equal(rotuloGeracao(new Date("2026-11-12T20:00:00Z"), agora), "hoje, 17:00");
  assert.equal(rotuloGeracao(new Date("2026-11-13T20:00:00Z"), agora), "amanhã, 17:00");
});

const ev = (em: string, nivel: Evento["nivel"], contaId: string | null): Evento => ({
  id: em + nivel, em, nivel, tipo: "t", contaId, pedidoId: null, pecaId: null, mensagem: "",
});

test("falhas das últimas 24 h: só erro, da conta ou geral", () => {
  const agora = new Date("2026-11-12T12:00:00Z");
  const l = [
    ev("2026-11-12T10:00:00Z", "erro", "lojaexemplo"),
    ev("2026-11-12T09:00:00Z", "erro", null),
    ev("2026-11-12T09:00:00Z", "aviso", "lojaexemplo"),
    ev("2026-11-12T09:00:00Z", "erro", "outraconta"),
    ev("2026-11-11T11:59:00Z", "erro", "lojaexemplo"),
  ];
  assert.equal(falhas24h(l, "lojaexemplo", agora), 2);
  assert.equal(falhas24h([], "lojaexemplo", agora), 0);
});

test("falhas 24 h: lista cheia sem alcançar 24 h atrás é inconclusiva", () => {
  const agora = new Date("2026-11-12T12:00:00Z");
  const cheia = (inicio: number) => Array.from({ length: 100 }, (_, n) => ev(new Date(Date.parse("2026-11-12T11:00:00Z") - (inicio + n) * 60_000).toISOString(), "info", "lojaexemplo"));
  // 100 eventos nos últimos ~100 min: nada garante que não houve falha antes deles dentro das 24 h.
  assert.equal(falhas24h(cheia(0), "lojaexemplo", agora), null);
  // Falha confirmada dentro da lista cheia: conta mesmo assim.
  assert.equal(falhas24h([ev("2026-11-12T10:00:00Z", "erro", "lojaexemplo"), ...cheia(0).slice(1)], "lojaexemplo", agora), 1);
  // A lista cheia já alcança além das 24 h: conclusiva.
  assert.equal(falhas24h(cheia(24 * 60), "lojaexemplo", agora), 0);
});

test("subtítulo só com fatos conhecidos", () => {
  assert.equal(subtituloInicio(0, "segunda, 05:00"), "Nada falhou nas últimas 24 h. Próxima geração: segunda, 05:00.");
  assert.equal(subtituloInicio(1, null), "1 falha nas últimas 24 h.");
  assert.equal(subtituloInicio(3, "hoje, 05:00"), "3 falhas nas últimas 24 h. Próxima geração: hoje, 05:00.");
  assert.equal(subtituloInicio(null, null), "");
  assert.equal(subtituloInicio(null, "segunda, 05:00"), "Próxima geração: segunda, 05:00.");
});

const AGORA = new Date("2026-11-12T12:00:00Z");
const contaOk = { handle: "outraconta", tokenEstado: "ok" as const, tokenExpiraEm: "2027-01-01T00:00:00Z" };
const sisOk = { worker: { vistoEm: null, versao: null, online: true }, relogio: { ultimaVolta: null, online: true, falhando: false, ultimoErro: null } };

test("próximos posts: do futuro, sem pulados, em ordem, no máximo n", () => {
  const l = [
    item("c", "2026-11-14T11:00:00Z"), item("passado", "2026-11-11T11:00:00Z"), item("pulo", "2026-11-12T20:00:00Z", { estado: "pulada" }),
    item("a", "2026-11-13T11:00:00Z"), item("b", "2026-11-13T15:00:00Z"), item("d", "2026-11-15T11:00:00Z"), item("e", "2026-11-16T11:00:00Z"),
  ];
  assert.deepEqual(proximosPosts(l, AGORA).map((i) => i.id), ["a", "b", "c", "d"]);
  assert.deepEqual(proximosPosts([], AGORA), []);
});

test("últimas peças: só com peça, até hoje, da mais recente", () => {
  const l = [
    item("sem", "2026-11-11T11:00:00Z"), item("a", "2026-11-10T11:00:00Z", { pecaId: "pa" }), item("b", "2026-11-11T11:00:00Z", { pecaId: "pb" }),
    item("futura", "2026-11-14T11:00:00Z", { pecaId: "pf" }), item("hoje", "2026-11-12T20:00:00Z", { pecaId: "ph" }),
  ];
  assert.deepEqual(ultimasPecas(l, "2026-11-12", 2).map((i) => i.id), ["hoje", "b"]);
});

test("peças da semana: domingo a sábado de SP, sem vetada nem pulada", () => {
  const l = [
    item("sab-antes", "2026-11-08T02:00:00Z", { estado: "publicada" }), // sábado 07/11 23:00 em SP: fora
    item("dom", "2026-11-08T12:00:00Z", { estado: "publicada" }),
    item("seg", "2026-11-09T12:00:00Z", { estado: "falhou" }),
    item("ter", "2026-11-10T12:00:00Z", { estado: "vetada" }),
    item("qua", "2026-11-11T12:00:00Z", { estado: "pulada" }),
    item("sab", "2026-11-15T02:00:00Z", { estado: "programada" }), // sábado 14/11 23:00 em SP: dentro
    item("sex", "2026-11-13T12:00:00Z", { estado: "vaga" }),
    item("dom2", "2026-11-15T12:00:00Z", { estado: "vaga" }),
  ];
  assert.deepEqual(pecasDaSemana(l, "2026-11-12"), { prontas: 2, total: 4 });
  assert.deepEqual(pecasDaSemana([], "2026-11-12"), { prontas: 0, total: 0 });
});

test("legenda sem o formato repetido", () => {
  assert.equal(legendaSemFormato("Reel · Já tentou desligar e ligar?"), "Já tentou desligar e ligar?");
  assert.equal(legendaSemFormato("Carrossel · Senha de Wi-Fi"), "Senha de Wi-Fi");
  assert.equal(legendaSemFormato("Já tentou?"), "Já tentou?");
});

test("dias para o token vencer só com token ok e validade", () => {
  assert.equal(diasParaTokenVencer({ tokenEstado: "ok", tokenExpiraEm: "2026-11-22T13:00:00Z" }, AGORA), 10);
  assert.equal(diasParaTokenVencer({ tokenEstado: "ok", tokenExpiraEm: "2026-11-10T12:00:00Z" }, AGORA), -2);
  assert.equal(diasParaTokenVencer({ tokenEstado: "ok", tokenExpiraEm: null }, AGORA), null);
  assert.equal(diasParaTokenVencer({ tokenEstado: "invalido", tokenExpiraEm: "2026-11-22T13:00:00Z" }, AGORA), null);
});

test("atenção: falha, conferir à mão e perdida das últimas 24 h; perdida antiga fica de fora", () => {
  const l = [
    item("falha", "2026-11-05T11:00:00Z", { estado: "falhou", erro: "Limite de uso do Opus" }),
    item("peca-falha", "2026-11-06T11:00:00Z", { estado: "falhou", pecaId: "p1", erro: null }),
    item("conf", "2026-11-14T11:00:00Z", { estado: "ensaio", pecaId: "p2", conferirAMao: true, titulo: "Copiou e perdeu?" }),
    item("perdida-recente", "2026-11-12T03:00:00Z", { estado: "perdida" }),
    item("perdida-antiga", "2026-11-01T11:00:00Z", { estado: "perdida" }),
    item("ok", "2026-11-13T11:00:00Z", { estado: "ensaio", pecaId: "p3" }),
  ];
  const r = itensDeAtencao(l, contaOk, sisOk, AGORA);
  assert.deepEqual(r.map((x) => x.id).sort(), ["conf", "falha", "peca-falha", "perdida-recente"]);
  assert.equal(r.find((x) => x.id === "falha")!.titulo, "Geração de qui 05/11 falhou.");
  assert.equal(r.find((x) => x.id === "falha")!.texto, "Limite de uso do Opus");
  assert.equal(r.find((x) => x.id === "peca-falha")!.titulo, "Peça de sex 06/11 falhou.");
  assert.equal(r.find((x) => x.id === "peca-falha")!.texto, "Sem detalhe do erro.");
  assert.deepEqual(r.find((x) => x.id === "conf")!.alvo, { tipo: "peca", id: "p2" });
  assert.equal(r[0]!.nivel, "erro");
  assert.equal(r[r.length - 1]!.nivel, "aviso");
});

test("atenção: token, worker e relógio; sem nada, lista vazia", () => {
  assert.deepEqual(itensDeAtencao([], contaOk, sisOk, AGORA), []);
  assert.deepEqual(itensDeAtencao([], contaOk, null, AGORA), []);
  const perto = itensDeAtencao([], { ...contaOk, tokenExpiraEm: "2026-11-22T13:00:00Z" }, sisOk, AGORA);
  assert.deepEqual(perto.map((x) => [x.nivel, x.titulo]), [["aviso", "Token de @outraconta vence em 10 dias."]]);
  assert.equal(itensDeAtencao([], { ...contaOk, tokenExpiraEm: "2026-11-10T12:00:00Z" }, sisOk, AGORA)[0]!.titulo, "Token de @outraconta venceu.");
  assert.equal(itensDeAtencao([], { ...contaOk, tokenExpiraEm: "2026-11-12T20:00:00Z" }, sisOk, AGORA)[0]!.titulo, "Token de @outraconta vence hoje.");
  assert.deepEqual(itensDeAtencao([], { ...contaOk, tokenEstado: "ausente", tokenExpiraEm: null }, sisOk, AGORA).map((x) => [x.nivel, x.titulo, x.texto]), [["aviso", "Sem token em @outraconta.", "Importe em Contas."]]);
  assert.equal(itensDeAtencao([], { ...contaOk, tokenExpiraEm: null }, sisOk, AGORA)[0]!.titulo, "Token de @outraconta sem validade conhecida.");
  assert.equal(itensDeAtencao([], { ...contaOk, tokenEstado: "invalido" }, sisOk, AGORA)[0]!.titulo, "Token de @outraconta inválido.");
  const sis = { worker: { vistoEm: null, versao: null, online: false }, relogio: { ultimaVolta: null, online: false, falhando: true, ultimoErro: "x" } };
  assert.deepEqual(itensDeAtencao([], contaOk, sis, AGORA).map((x) => x.id), ["worker", "relogio"]);
  const falhando = { ...sisOk, relogio: { ultimaVolta: null, online: true, falhando: true, ultimoErro: "boom" } };
  assert.equal(itensDeAtencao([], contaOk, falhando, AGORA)[0]!.texto, "boom");
});

test("worker online/offline: mesmo critério do WorkerPC; sem sinal do servidor não afirma offline", () => {
  const w = (online: boolean) => ({ worker: { vistoEm: null, versao: null, online } });
  assert.equal(workerOnline(w(true)), true);
  assert.equal(workerOnline(w(false)), false);
  assert.equal(workerOnline(null), false);
  assert.equal(workerOffline(w(false)), true);
  assert.equal(workerOffline(w(true)), false);
  assert.equal(workerOffline(null), false);
});

test("rotuloWorker: online, desativado de propósito ou offline", () => {
  const w = (online: boolean, desativado?: boolean) => ({ worker: { vistoEm: null, versao: null, online, desativado } });
  assert.equal(rotuloWorker(w(true)), "Online");
  assert.equal(rotuloWorker(w(false, true)), "Desativado");
  assert.equal(rotuloWorker(w(false, false)), "Offline");
  assert.equal(rotuloWorker(w(false)), "Offline");
  assert.equal(rotuloWorker(null), "Offline");
});
