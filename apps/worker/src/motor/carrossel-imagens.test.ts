import { test } from "node:test";
import assert from "node:assert/strict";
import { escolherImagens } from "./carrossel-imagens.js";
import type { ImagemBaixada } from "./commons.js";

const slides = [
  { modelo: "capa", busca: ["a", "b", "c"] },
  { modelo: "miolo" },
  { modelo: "impacto", busca: ["x"] },
  { modelo: "lista" },
  { modelo: "final", busca: ["z"] },
];

test("só capa, impacto e final recebem imagem", async () => {
  const chamadas: number[] = [];
  const r = await escolherImagens({
    slides,
    fundosConta: [],
    recentes: [],
    buscar: async (i) => {
      chamadas.push(i);
      return [{ arquivo: `img${i}.jpg`, credito: `Autor ${i}` }];
    },
  });
  assert.deepEqual([...r.porSlide.keys()], [0, 2, 4]);
  assert.deepEqual(chamadas, [0, 2, 4]);
});

test("com fundos da conta nunca chama buscar e não repete na peça", async () => {
  let buscou = 0;
  const r = await escolherImagens({
    slides,
    fundosConta: [{ id: "f1", arquivo: "C:/f/1.png" }, { id: "f2", arquivo: "C:/f/2.png" }, { id: "f3", arquivo: "C:/f/3.png" }],
    recentes: [],
    buscar: async () => { buscou++; return []; },
  });
  assert.equal(buscou, 0);
  const ids = [...r.porSlide.values()].map((v) => v.fundoId);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(r.creditos, []);
  assert.ok([...r.porSlide.values()].every((v) => v.credito === null));
});

test("2 fundos e 3 slides de imagem: reaproveita o menos recente só quando acaba", async () => {
  const r = await escolherImagens({
    slides,
    fundosConta: [{ id: "f1", arquivo: "1.png" }, { id: "f2", arquivo: "2.png" }],
    recentes: ["f2"],
    buscar: async () => [],
  });
  const ids = [...r.porSlide.values()].map((v) => v.fundoId);
  assert.deepEqual(ids, ["f1", "f2", "f1"]);
});

test("prefere fundos fora dos recentes e, entre recentes, o usado há mais tempo", async () => {
  const r = await escolherImagens({
    slides: [{ modelo: "capa" }, { modelo: "impacto" }, { modelo: "final" }],
    fundosConta: [{ id: "a", arquivo: "a.png" }, { id: "b", arquivo: "b.png" }, { id: "c", arquivo: "c.png" }],
    recentes: ["c", "a"], // do mais antigo ao mais novo
    buscar: async () => [],
  });
  assert.deepEqual([...r.porSlide.values()].map((v) => v.fundoId), ["b", "c", "a"]);
});

test("busca recebe no máximo os 2 primeiros termos", async () => {
  let termos: string[] = [];
  await escolherImagens({
    slides: [{ modelo: "capa", busca: ["a", "b", "c"] }],
    fundosConta: [],
    recentes: [],
    buscar: async (_i, t) => { termos = t; return []; },
  });
  assert.deepEqual(termos, ["a", "b"]);
});

test("sem fundos e busca vazia: slide sem fundo, sem erro", async () => {
  const r = await escolherImagens({ slides, fundosConta: [], recentes: [], buscar: async () => [] });
  assert.equal(r.porSlide.size, 0);
  assert.deepEqual(r.creditos, []);
});

test("busca que lança erro vira slide sem fundo", async () => {
  const r = await escolherImagens({ slides: [{ modelo: "capa", busca: ["a"] }], fundosConta: [], recentes: [], buscar: async () => { throw new Error("rede"); } });
  assert.equal(r.porSlide.size, 0);
});

test("créditos deduplicados, na ordem dos slides", async () => {
  const por: Record<number, ImagemBaixada[]> = {
    0: [{ arquivo: "0.jpg", credito: "Ana (CC BY)" }],
    2: [{ arquivo: "2.jpg", credito: "Bia (CC BY)" }],
    4: [{ arquivo: "4.jpg", credito: "Ana (CC BY)" }],
  };
  const r = await escolherImagens({ slides, fundosConta: [], recentes: [], buscar: async (i) => por[i] ?? [] });
  assert.deepEqual(r.creditos, ["Ana (CC BY)", "Bia (CC BY)"]);
  assert.equal(r.porSlide.get(4)?.credito, "Ana (CC BY)");
  assert.equal(r.porSlide.get(0)?.fundoId, null);
});
