import { test } from "node:test";
import assert from "node:assert/strict";
import { lerTema } from "./tema.js";

test("tema salvo: só 'dark' liga o escuro; o resto é claro", () => {
  assert.equal(lerTema("dark"), "dark");
  assert.equal(lerTema("light"), "light");
  assert.equal(lerTema(null), "light");
  assert.equal(lerTema("lixo"), "light");
});
