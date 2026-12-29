import { test } from "node:test";
import assert from "node:assert/strict";
import { contraste, FONTES_PERMITIDAS, lerFicha, lerIdentidade, tipoDaImagem } from "./perfil-regras.js";

const ID_OK = { corFundo: "#ffffff", corTexto: "#111111", corDestaque: "#c0392b", corDestaque2: "#1f5fa8", corNeutro: "#888888", fonteTitulo: "Archivo", fonteCorpo: "Archivo" };
const FICHA_OK = { publico: "Donos de pequenas empresas", tom: "Direto", proibido: "Política", cta: "Fale no WhatsApp", idioma: "pt-BR informal" };

test("contraste: preto no branco é 21, branco no branco é 1", () => {
  assert.equal(Math.round(contraste("#000000", "#ffffff") * 100) / 100, 21);
  assert.equal(contraste("#ffffff", "#ffffff"), 1);
});

test("contraste: limite de 4,5 (#767676 no branco passa, #777777 não)", () => {
  assert.ok(contraste("#767676", "#ffffff") >= 4.5);
  assert.ok(contraste("#777777", "#ffffff") < 4.5);
});

test("identidade válida passa e volta normalizada em minúsculas", () => {
  const r = lerIdentidade({ ...ID_OK, corFundo: "#FFFFFF" });
  assert.equal(r.corFundo, "#ffffff");
});

test("identidade: hex inválido, fonte fora da lista e contraste baixo dão 422", () => {
  assert.throws(() => lerIdentidade({ ...ID_OK, corTexto: "#12345" }), { statusCode: 422 });
  assert.throws(() => lerIdentidade({ ...ID_OK, fonteTitulo: "Comic Sans" }), { statusCode: 422 });
  assert.throws(() => lerIdentidade({ ...ID_OK, corTexto: "#eeeeee" }), { statusCode: 422, message: /texto sobre o fundo/ });
  assert.throws(() => lerIdentidade({ ...ID_OK, corDestaque: "#f0f0f0" }), { statusCode: 422, message: /destaque sobre o fundo/ });
  assert.throws(() => lerIdentidade({ ...ID_OK, corDestaque2: "#f0f0f0" }), { statusCode: 422, message: /destaque 2 sobre o fundo/ });
});

test("ficha: todos os campos obrigatórios, 1 a 2000 caracteres, sem espaço nas pontas", () => {
  assert.equal(lerFicha({ ...FICHA_OK, tom: "  Direto  " }).tom, "Direto");
  assert.throws(() => lerFicha({ ...FICHA_OK, cta: "   " }), { statusCode: 422, message: /cta/ });
  assert.throws(() => lerFicha({ ...FICHA_OK, publico: "x".repeat(2001) }), { statusCode: 422 });
  assert.throws(() => lerFicha({ publico: "a" }), { statusCode: 422 });
});

test("tipoDaImagem reconhece pelos bytes, não pela extensão", () => {
  assert.equal(tipoDaImagem(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "png");
  assert.equal(tipoDaImagem(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpeg");
  assert.equal(tipoDaImagem(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")])), "webp");
  assert.equal(tipoDaImagem(Buffer.from("GIF89a")), null);
});

test("lista de fontes é a combinada no plano", () => {
  assert.deepEqual([...FONTES_PERMITIDAS], ["Archivo", "Montserrat", "Oswald", "Playfair Display", "Fredoka", "Bebas Neue"]);
});
