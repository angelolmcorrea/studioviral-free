import { test } from "node:test";
import assert from "node:assert/strict";
import { rotuloPrivacidade, urlVideoYoutube } from "./youtube";

test("link do Short e rótulos de privacidade", () => {
  assert.equal(urlVideoYoutube("abc123"), "https://www.youtube.com/shorts/abc123");
  assert.equal(rotuloPrivacidade("private"), "Privado");
  assert.equal(rotuloPrivacidade("unlisted"), "Não listado");
  assert.equal(rotuloPrivacidade("public"), "Público");
  assert.equal(rotuloPrivacidade(null), "—");
  assert.equal(rotuloPrivacidade("outra"), "outra");
});
