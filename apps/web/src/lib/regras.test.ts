import { test } from "node:test";
import assert from "node:assert/strict";
import { acoesDaPeca, acoesSemPeca, gerarPedeHorario, GERAR_DE_NOVO_MIN, GERAR_DE_NOVO_MIN_ENSAIO, lerFontes, podeArrastar, linkDoPost, podeDescartar, podeEditarPedido, rotuloDoItem, podeSoltarEm, variacao } from "./regras.js";
import type { Conta, EstadoOcorrencia, Resumo } from "./tipos.js";

const conta = (o: Partial<Conta> = {}): Conta => ({
  id: "outraconta", nome: "Outra Conta", handle: "outraconta_1", cor: "#C8102E", modo: "direto", ativa: true,
  tokenEstado: "ok", tokenExpiraEm: null, ...o,
});

const item = (estado: EstadoOcorrencia, pecaId: string | null = "p", conferirAMao = false) => ({ estado, pecaId, conferirAMao });

test("arrasta só vaga sem peça e peça programada de conta que publica", () => {
  const c = conta();
  assert.equal(podeArrastar(item("vaga", null), c), true);
  assert.equal(podeArrastar(item("programada"), c), true);
  for (const estado of ["gerando", "ensaio", "publicando", "publicada", "falhou", "vetada", "pulada", "perdida"] as const) {
    assert.equal(podeArrastar(item(estado), c), false, estado);
  }
});

test("programada não arrasta se a conta não publica ou se pede conferência", () => {
  assert.equal(podeArrastar(item("programada"), conta({ tokenEstado: "invalido" })), false);
  assert.equal(podeArrastar(item("programada"), conta({ tokenEstado: "ausente" })), false);
  assert.equal(podeArrastar(item("programada"), conta({ modo: "ensaio" })), false);
  assert.equal(podeArrastar(item("programada"), conta({ modo: "desligado" })), false);
  assert.equal(podeArrastar(item("programada"), conta({ ativa: false })), false);
  assert.equal(podeArrastar(item("programada", "p", true), conta()), false);
  assert.equal(podeArrastar(item("programada"), conta({ modo: "veto" })), true);
  // a vaga continua arrastável mesmo em ensaio: mover a vaga só muda o horário da ocorrência
  assert.equal(podeArrastar(item("vaga", null), conta({ modo: "ensaio" })), true);
});

test("gerar de novo pede horário novo quando falta folga (45 min; 30 no ensaio)", () => {
  assert.equal(GERAR_DE_NOVO_MIN, 45);
  assert.equal(GERAR_DE_NOVO_MIN_ENSAIO, 30);
  const agora = new Date("2026-11-11T12:00:00.000Z");
  const em = (min: number) => new Date(agora.getTime() + min * 60_000).toISOString();
  assert.equal(gerarPedeHorario(em(44), conta(), agora), true);
  assert.equal(gerarPedeHorario(em(45), conta(), agora), false);
  assert.equal(gerarPedeHorario(em(-10), conta(), agora), true);
  assert.equal(gerarPedeHorario(em(29), conta({ modo: "ensaio" }), agora), true);
  assert.equal(gerarPedeHorario(em(30), conta({ modo: "ensaio" }), agora), false);
  assert.equal(gerarPedeHorario(em(40), conta({ modo: "ensaio" }), agora), false);
});

test("não solta em dia que já passou", () => {
  assert.equal(podeSoltarEm("2026-11-10", "2026-11-11"), false);
  assert.equal(podeSoltarEm("2026-11-11", "2026-11-11"), true);
  assert.equal(podeSoltarEm("2026-11-12", "2026-11-11"), true);
});

test("ações da peça por estado, numa conta que publica", () => {
  const c = conta();
  assert.deepEqual(acoesDaPeca({ estado: "programada", conferirAMao: false }, c), ["vetar", "publicarAgora", "reprogramar", "gerarDeNovo"]);
  assert.deepEqual(acoesDaPeca({ estado: "ensaio", conferirAMao: false }, c), ["publicarAgora", "reprogramar", "gerarDeNovo"]);
  assert.deepEqual(acoesDaPeca({ estado: "vetada", conferirAMao: false }, c), ["publicarAgora", "reprogramar", "gerarDeNovo"]);
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: false }, c), ["publicarAgora", "reprogramar", "gerarDeNovo"]);
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: true }, c), ["conferido"]);
  assert.deepEqual(acoesDaPeca({ estado: "publicando", conferirAMao: true }, c), []);
  assert.deepEqual(acoesDaPeca({ estado: "publicada", conferirAMao: false }, c), []);
});

test("conta em ensaio ou sem token não publica, mas gera de novo", () => {
  assert.deepEqual(acoesDaPeca({ estado: "ensaio", conferirAMao: false }, conta({ modo: "ensaio" })), ["gerarDeNovo"]);
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: false }, conta({ tokenEstado: "invalido" })), ["gerarDeNovo"]);
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: false }, conta({ modo: "desligado" })), []);
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: false }, conta({ ativa: false })), []);
});

test("conta TikTok publica sem token da Meta; peça importada não oferece gerar de novo", () => {
  const tt = conta({ plataforma: "tiktok", tokenEstado: "ausente" });
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: false, post: { importado: true } }, tt), ["publicarAgora", "reprogramar"]);
  assert.deepEqual(acoesDaPeca({ estado: "programada", conferirAMao: false, post: { importado: true } }, tt), ["vetar", "publicarAgora", "reprogramar"]);
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: false }, tt), ["publicarAgora", "reprogramar", "gerarDeNovo"]);
  assert.deepEqual(acoesDaPeca({ estado: "falhou", conferirAMao: false }, conta({ tokenEstado: "ausente" })), ["gerarDeNovo"]);
});

test("item sem peça: só gerar de novo, e só quando a geração falhou", () => {
  assert.deepEqual(acoesSemPeca({ estado: "falhou", pecaId: null }, conta()), ["gerarDeNovo"]);
  assert.deepEqual(acoesSemPeca({ estado: "vaga", pecaId: null }, conta()), []);
  assert.deepEqual(acoesSemPeca({ estado: "falhou", pecaId: "p" }, conta()), []);
  assert.deepEqual(acoesSemPeca({ estado: "falhou", pecaId: null }, conta({ modo: "desligado" })), []);
});

const resumo = (atual: Partial<Record<string, number | null>>, antes: Partial<Record<string, number | null>>, cobAtual = 7, cobAntes = 7): Resumo => {
  const t = (v: Partial<Record<string, number | null>>, cob: number) => ({
    alcance: v.alcance ?? null, views: v.views ?? null, visitasPerfil: null, contasEngajadas: null,
    diasComDado: { alcance: cob, views: cob, visitasPerfil: 0, contasEngajadas: 0 },
  });
  return {
    conta: "lojaexemplo", dias: 7,
    periodo: { de: "2026-11-05", ate: "2026-11-11", totais: t(atual, cobAtual) },
    anterior: { de: "2026-10-29", ate: "2026-11-04", totais: t(antes, cobAntes) },
    seguidores: { atual: 100, antes: 90 },
  };
};

test("variação só com a mesma cobertura nos dois períodos", () => {
  assert.equal(variacao(resumo({ alcance: 150 }, { alcance: 100 }), "alcance"), 0.5);
  assert.equal(variacao(resumo({ alcance: 150 }, { alcance: 100 }, 7, 5), "alcance"), null);
  assert.equal(variacao(resumo({ alcance: 150 }, { alcance: 0 }), "alcance"), null);
  assert.equal(variacao(resumo({ alcance: null }, { alcance: 100 }), "alcance"), null);
  assert.equal(variacao(resumo({}, {}, 0, 0), "visitasPerfil"), null);
});

test("lerFontes aceita só fontes com URL https e ignora o resto", () => {
  const post = {
    fontes: [
      { afirmacao: "Atalho X", url: "https://support.microsoft.com/a", data: "2026-11-11", veiculo: "Suporte Microsoft" },
      { afirmacao: "sem url" },
      { afirmacao: "javascript", url: "javascript:alert(1)" },
      "lixo",
    ],
  };
  assert.deepEqual(lerFontes(post), [
    { afirmacao: "Atalho X", url: "https://support.microsoft.com/a", veiculo: "Suporte Microsoft", data: "2026-11-11" },
  ]);
  assert.deepEqual(lerFontes(null), []);
  assert.deepEqual(lerFontes({ fontes: "x" }), []);
});

test("podeEditarPedido: só vaga sem peça de conta que gera", () => {
  assert.equal(podeEditarPedido({ estado: "vaga", pecaId: null }, conta()), true);
  assert.equal(podeEditarPedido({ estado: "vaga", pecaId: null }, conta({ modo: "ensaio" })), true);
  assert.equal(podeEditarPedido({ estado: "vaga", pecaId: null }, conta({ modo: "desligado" })), false);
  for (const estado of ["gerando", "ensaio", "programada", "publicando", "publicada", "falhou", "vetada", "pulada", "perdida"] as const) {
    assert.equal(podeEditarPedido({ estado, pecaId: null }, conta()), false, estado);
  }
  assert.equal(podeEditarPedido({ estado: "vaga", pecaId: "p" }, conta()), false);
});

test("podeDescartar: antes de publicar; nunca publicada, publicando, gerando ou a conferir", () => {
  for (const estado of ["ensaio", "programada", "vetada", "falhou"] as const) assert.equal(podeDescartar(item(estado)), true, estado);
  assert.equal(podeDescartar(item("vaga", null)), true);
  assert.equal(podeDescartar(item("falhou", null)), true);
  assert.equal(podeDescartar(item("pulada", null)), true, "pulada sai do cronograma");
  for (const estado of ["gerando", "publicando", "publicada", "perdida"] as const) assert.equal(podeDescartar(item(estado, null)), false, estado);
  assert.equal(podeDescartar(item("publicada")), false);
  assert.equal(podeDescartar(item("publicando")), false);
  assert.equal(podeDescartar(item("falhou", "p", true)), false);
});

test("linkDoPost: só publicada com link do Instagram", () => {
  const ig = "https://www.instagram.com/p/ABC123/";
  assert.equal(linkDoPost({ estado: "publicada", permalink: ig }), ig);
  assert.equal(linkDoPost({ estado: "publicada", permalink: null }), null);
  assert.equal(linkDoPost({ estado: "publicada" }), null);
  assert.equal(linkDoPost({ estado: "programada", permalink: ig }), null);
  assert.equal(linkDoPost({ estado: "publicada", permalink: "https://evil.example/p/1" }), null);
  assert.equal(linkDoPost({ estado: "publicada", permalink: "javascript:alert(1)" }), null);
});

test("rotuloDoItem: título, depois o tema pedido, depois avulsa/pilar", () => {
  const slot = { pilar: "Humor TI" };
  assert.equal(rotuloDoItem({ titulo: "Golpe do boleto", briefing: "x", slot }), "Golpe do boleto");
  assert.equal(rotuloDoItem({ titulo: null, briefing: "Dia da Consciência Negra", slot }), "Dia da Consciência Negra");
  assert.equal(rotuloDoItem({ titulo: null, briefing: null, slot }), "Humor TI");
  assert.equal(rotuloDoItem({ titulo: null, avulsa: true, slot }), "Peça avulsa");
});
