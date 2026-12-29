import { test } from "node:test";
import assert from "node:assert/strict";
import { lerAbertas, liberado, marcarAberta, REDES } from "./seguir.js";

test("só libera depois de abrir as duas redes", () => {
  assert.equal(liberado([]), false);
  const uma = marcarAberta([], "instagram");
  assert.equal(liberado(uma), false);
  assert.equal(liberado(marcarAberta(uma, "instagram")), false, "abrir a mesma duas vezes não conta como duas");
  assert.equal(liberado(marcarAberta(uma, "x")), true);
});

test("o valor salvo é lido sem confiar no conteúdo", () => {
  assert.deepEqual(lerAbertas(null), []);
  assert.deepEqual(lerAbertas("instagram,outra,x,x"), ["x", "instagram"]);
});

test("os links apontam para os perfis certos", () => {
  assert.deepEqual(REDES.map((r) => r.url), ["https://x.com/playerdev420", "https://www.instagram.com/correainfo/"]);
});
