import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { config } from "../src/config.js";
import { gravarToken, lerToken } from "../src/instagram/tokens.js";

test("grava e lê o token de uma conta; arquivo inexistente devolve null", async () => {
  assert.equal(await lerToken("ninguem"), null);
  await gravarToken("outraconta", "IGAA-segredo-1");
  assert.equal(await lerToken("outraconta"), "IGAA-segredo-1");
  await gravarToken("outraconta", "IGAA-segredo-2");
  assert.equal(await lerToken("outraconta"), "IGAA-segredo-2");
  const arq = path.join(config.secretsDir, "ig-outraconta.json");
  assert.deepEqual(JSON.parse(await readFile(arq, "utf8")), { accessToken: "IGAA-segredo-2" });
  if (process.platform !== "win32") assert.equal((await stat(arq)).mode & 0o777, 0o600);
});

test("id de conta inválido é recusado (sem path traversal)", async () => {
  await assert.rejects(gravarToken("../etc", "x"), /conta inválida/);
  await assert.rejects(lerToken("../etc"), /conta inválida/);
});
