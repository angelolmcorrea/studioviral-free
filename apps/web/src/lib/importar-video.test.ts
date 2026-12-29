process.env.TZ = "America/Sao_Paulo"; // datetime-local e interpretado no fuso local; fixa antes de qualquer new Date
import { test } from "node:test";
import assert from "node:assert/strict";
import { cabecalhosImportacao, validarImportacao, LIMITE_MP4_BYTES } from "./importar-video.js";

const ok = { nome: "ep1.mp4", tipo: "video/mp4", tamanho: 10_000_000, titulo: "Episódio 1", legenda: "Legenda", horario: "" };

test("aceita um envio completo, com e sem horário", () => {
  assert.equal(validarImportacao(ok), null);
  assert.equal(validarImportacao({ ...ok, horario: "2030-03-04T12:00" }, new Date("2030-03-04T10:00:00Z")), null);
});

test("recusa arquivo ausente, não-MP4 e acima de 300 MB", () => {
  assert.match(validarImportacao({ ...ok, nome: "", tamanho: 0 }) ?? "", /arquivo/i);
  assert.match(validarImportacao({ ...ok, nome: "a.mov", tipo: "video/quicktime" }) ?? "", /mp4/i);
  assert.match(validarImportacao({ ...ok, tamanho: LIMITE_MP4_BYTES + 1 }) ?? "", /300 MB/);
});

test("recusa título e legenda vazios ou longos", () => {
  assert.match(validarImportacao({ ...ok, titulo: " " }) ?? "", /título/i);
  assert.match(validarImportacao({ ...ok, titulo: "a".repeat(201) }) ?? "", /título/i);
  assert.match(validarImportacao({ ...ok, legenda: "" }) ?? "", /legenda/i);
  assert.match(validarImportacao({ ...ok, legenda: "a".repeat(2201) }) ?? "", /legenda/i);
});

test("recusa legenda cujo cabeçalho codificado passa de 12000 caracteres", () => {
  // 1100 emojis: length 2200 (passa na regra de 2200), mas encodeURIComponent dá 13200 > 12000
  const legenda = "😀".repeat(1100);
  assert.equal(legenda.length, 2200);
  assert.ok(encodeURIComponent(legenda).length > 12_000);
  assert.match(validarImportacao({ ...ok, legenda }) ?? "", /símbolos\/emojis demais/);
});

test("recusa horário no passado ou a menos de 1 min", () => {
  const agora = new Date("2030-03-04T15:00:00Z"); // 12:00 em SP
  assert.match(validarImportacao({ ...ok, horario: "2030-03-04T11:00" }, agora) ?? "", /horário/i);
  assert.match(validarImportacao({ ...ok, horario: "2030-03-04T12:00" }, agora) ?? "", /horário/i);
});

test("cabecalhosImportacao codifica título e legenda e manda o horário em ISO com fuso", () => {
  const h = cabecalhosImportacao({ titulo: "Episódio 1", legenda: "É assim", horario: "2030-03-04T12:00" }, "chave-0001-abcd");
  assert.equal(h["x-titulo"], encodeURIComponent("Episódio 1"));
  assert.equal(h["x-legenda"], encodeURIComponent("É assim"));
  assert.equal(h["x-chave"], "chave-0001-abcd");
  assert.match(h["x-horario"]!, /Z$/);
  assert.equal(cabecalhosImportacao({ titulo: "a", legenda: "b", horario: "" }, "chave-0001-abcd")["x-horario"], undefined);
});
