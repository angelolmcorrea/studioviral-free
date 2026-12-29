import { test } from "node:test";
import assert from "node:assert/strict";
import { avaliarContraste, FONTES, rotuloFaltando, tamanhoLegivel } from "./perfil";

const ID = { corFundo: "#ffffff", corTexto: "#111111", corDestaque: "#c0392b", corDestaque2: "#1f5fa8", corNeutro: "#888888", fonteTitulo: "Archivo", fonteCorpo: "Archivo" };

test("avaliarContraste: tudo ok, e o par ruim aparece com a razão", () => {
  assert.deepEqual(avaliarContraste(ID).filter((p) => !p.ok), []);
  const ruim = avaliarContraste({ ...ID, corTexto: "#eeeeee" }).find((p) => !p.ok)!;
  assert.equal(ruim.nome, "Texto sobre o fundo");
  assert.equal(ruim.minimo, 4.5);
});

test("neutro (texto de apoio) entra no contraste, mínimo 3", () => {
  const n = avaliarContraste({ ...ID, corNeutro: "#eeeeee" }).find((p) => !p.ok)!;
  assert.equal(n.nome, "Neutro (texto de apoio) sobre o fundo");
  assert.equal(n.minimo, 3);
});

test("hex incompleto não quebra (ok = false)", () => {
  assert.equal(avaliarContraste({ ...ID, corTexto: "#12" })[0]!.ok, false);
});

test("FONTES igual à da API", () => {
  assert.deepEqual([...FONTES], ["Archivo", "Montserrat", "Oswald", "Playfair Display", "Fredoka", "Bebas Neue"]);
});

test("rótulos e tamanhos", () => {
  assert.equal(rotuloFaltando(["ficha", "logo"]), "Falta: ficha, logo");
  assert.equal(rotuloFaltando([]), "");
  assert.equal(tamanhoLegivel(1536), "1,5 KB");
  assert.equal(tamanhoLegivel(5 * 1024 * 1024), "5,0 MB");
});
