import { test } from "node:test";
import assert from "node:assert/strict";
import { caminhoArea, caminhoSuave, maximoArredondado, pontos, serieDoPeriodo, trechos } from "./grafico.js";
import type { Dia } from "./tipos.js";

const dia = (d: string, alcance: number | null, views: number | null = null): Dia => ({
  dia: d, seguidores: null, alcance, alcanceSeguidores: null, alcanceNaoSeguidores: null, views, visitasPerfil: null, contasEngajadas: null,
});

test("serieDoPeriodo alinha aos dias e põe null onde falta", () => {
  const s = serieDoPeriodo("2026-11-01", "2026-11-04", [dia("2026-11-01", 10), dia("2026-11-03", 30, 5)], "alcance");
  assert.deepEqual(s, [10, null, 30, null]);
  assert.deepEqual(serieDoPeriodo("2026-11-01", "2026-11-02", [], "views"), [null, null]);
});

test("maximoArredondado sobe para 1, 2 ou 5 vezes potência de 10", () => {
  assert.equal(maximoArredondado([null, null]), 1);
  assert.equal(maximoArredondado([0]), 1);
  assert.equal(maximoArredondado([5]), 5);
  assert.equal(maximoArredondado([87, 3]), 100);
  assert.equal(maximoArredondado([120]), 200);
  assert.equal(maximoArredondado([1234]), 2000);
  assert.equal(maximoArredondado([4100]), 5000);
});

test("pontos mapeia para a área do gráfico (y cresce para baixo)", () => {
  assert.deepEqual(pontos([0, null, 50], 100, 40, 50), [{ x: 0, y: 40 }, null, { x: 100, y: 0 }]);
  assert.deepEqual(pontos([25], 100, 40, 50), [{ x: 50, y: 20 }]);
});

test("trechos separa a linha onde falta dado", () => {
  const p = [{ x: 0, y: 1 }, { x: 1, y: 2 }, null, { x: 3, y: 4 }];
  assert.deepEqual(trechos(p), [[{ x: 0, y: 1 }, { x: 1, y: 2 }], [{ x: 3, y: 4 }]]);
  assert.deepEqual(trechos([null]), []);
});

test("caminhoSuave (Catmull-Rom) e caminhoArea", () => {
  assert.equal(caminhoSuave([{ x: 0, y: 10 }, { x: 10, y: 0 }]), "M0,10 C1.67,8.33 8.33,1.67 10,0");
  assert.equal(caminhoSuave([{ x: 5, y: 5 }]), "M5,5");
  assert.equal(caminhoArea([{ x: 0, y: 10 }, { x: 10, y: 0 }], 40), "M0,10 C1.67,8.33 8.33,1.67 10,0 L10,40 L0,40 Z");
});
