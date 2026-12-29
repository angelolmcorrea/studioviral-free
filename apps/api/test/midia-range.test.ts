import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { intervaloDeBytes } from "../src/routes/painel.js";

test("sem Range devolve null", () => assert.equal(intervaloDeBytes(undefined, 100), null));
test("bytes=0-", () => assert.deepEqual(intervaloDeBytes("bytes=0-", 100), { ini: 0, fim: 99 }));
test("bytes=10-19", () => assert.deepEqual(intervaloDeBytes("bytes=10-19", 100), { ini: 10, fim: 19 }));
test("fim além do tamanho é cortado", () => assert.deepEqual(intervaloDeBytes("bytes=90-500", 100), { ini: 90, fim: 99 }));
test("bytes=-20 é o sufixo", () => assert.deepEqual(intervaloDeBytes("bytes=-20", 100), { ini: 80, fim: 99 }));
test("início fora do arquivo é inválido", () => assert.equal(intervaloDeBytes("bytes=100-", 100), "invalido"));
test("ini > fim é inválido", () => assert.equal(intervaloDeBytes("bytes=50-10", 100), "invalido"));
test("formato estranho vira resposta inteira", () => assert.equal(intervaloDeBytes("items=0-5", 100), null));
