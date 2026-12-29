import { test } from "node:test";
import assert from "node:assert/strict";
import { validarCarrossel } from "./carrossel-schema.js";

const valido = () => ({
  titulo: "Disciplina",
  legenda: "Legenda da peça",
  slides: [
    { modelo: "capa", titulo: "Disciplina vence a motivação", destaques: ["Disciplina"], busca: ["sunrise mountain"] },
    { modelo: "miolo", titulo: "Ideia", texto: "A disciplina é a ponte entre sonhos e conquistas.", destaques: ["ponte"] },
    { modelo: "lista", itens: [{ titulo: "Seja consistente", texto: "Faça o mínimo prometido." }] },
    { modelo: "impacto", texto: "O caráter se constrói nas escolhas." },
    { modelo: "final", titulo: "Siga a conta", texto: "Fortaleça sua mente." },
  ],
});
const erros = (j: unknown) => {
  const r = validarCarrossel(j);
  assert.equal(r.ok, false);
  return r.ok ? [] : r.erros;
};
const tem = (e: string[], trecho: string) => assert.ok(e.some((x) => x.includes(trecho)), `${trecho} em ${JSON.stringify(e)}`);

test("aceita o exemplo válido", () => {
  const r = validarCarrossel(valido());
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.peca.slides.length, 5);
});

test("recusa não-objeto e campos faltando", () => {
  tem(erros(null), "objeto");
  const j = valido() as Record<string, unknown>;
  delete j.legenda;
  tem(erros(j), "legenda");
});

test("recusa primeiro que não é capa e último que não é final", () => {
  const j = valido();
  j.slides[0]!.modelo = "miolo";
  tem(erros(j), "primeiro slide");
  const k = valido();
  k.slides[4]!.modelo = "impacto";
  tem(erros(k), "último slide");
});

test("recusa 11 slides e 3 slides", () => {
  const j = valido();
  while (j.slides.length < 11) j.slides.splice(1, 0, { modelo: "miolo", titulo: "x", texto: "y", destaques: [] } as never);
  tem(erros(j), "entre 4 e 10");
  const k = valido();
  k.slides.splice(1, 2);
  tem(erros(k), "entre 4 e 10");
});

test("itens só em lista, de 1 a 3", () => {
  const j = valido();
  (j.slides[1] as Record<string, unknown>).itens = [{ titulo: "a", texto: "b" }];
  tem(erros(j), "itens");
  const k = valido();
  (k.slides[2] as Record<string, unknown>).itens = [];
  tem(erros(k), "1 a 3 itens");
  const m = valido();
  (m.slides[2] as Record<string, unknown>).itens = Array.from({ length: 4 }, () => ({ titulo: "a", texto: "b" }));
  tem(erros(m), "1 a 3 itens");
});

test("busca só em capa/impacto/final, até 2 termos", () => {
  const j = valido();
  (j.slides[1] as Record<string, unknown>).busca = ["x"];
  tem(erros(j), "busca");
  const k = valido();
  (k.slides[0] as Record<string, unknown>).busca = ["a", "b", "c"];
  tem(erros(k), "no máximo 2");
});

test("destaque precisa estar no conteúdo do slide, até 3", () => {
  const j = valido();
  (j.slides[1] as Record<string, unknown>).destaques = ["inexistente"];
  tem(erros(j), "inexistente");
  const k = valido();
  (k.slides[1] as Record<string, unknown>).destaques = ["A", "disciplina", "ponte", "sonhos"];
  tem(erros(k), "no máximo 3");
});

test("limites de tamanho por campo", () => {
  const j = valido();
  j.slides[0]!.titulo = "x".repeat(81);
  tem(erros(j), "80");
  const k = valido();
  (k.slides[1] as Record<string, unknown>).texto = "x".repeat(241);
  tem(erros(k), "240");
  const m = valido();
  m.legenda = "x".repeat(2201);
  tem(erros(m), "2200");
});

test("modelo desconhecido e conteúdo obrigatório", () => {
  const j = valido();
  (j.slides[1] as Record<string, unknown>).modelo = "banner";
  tem(erros(j), "modelo");
  const k = valido();
  delete (k.slides[3] as Record<string, unknown>).texto;
  tem(erros(k), "texto");
});
