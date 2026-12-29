import { test, after } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, resetar } from "./helpers.js";
import { rotasApi } from "../src/lib/gate.js";

const app = await novoApp();
after(() => encerrar(app));

const ID = "00000000-0000-0000-0000-000000000000";
const preencher = (url: string): string => url.replace(/:id/g, ID).replace(/:ordem/g, "1");

test("só estas rotas são públicas (uma rota marcada publico por engano reprova)", () => {
  const publicas = [...rotasApi].filter(([, papel]) => papel === "publico").map(([chave]) => chave).sort();
  assert.deepEqual(publicas, ["GET /api/publico/midia/:arquivo", "POST /api/login", "POST /api/logout"]);
});

test("toda rota do painel exige sessão e toda rota do worker exige token", async () => {
  await resetar();
  assert.ok(rotasApi.size >= 15, `só ${rotasApi.size} rotas registradas`);
  for (const [chave, papel] of rotasApi) {
    if (papel === "publico") continue;
    const [method, url] = chave.split(" ") as ["GET" | "POST" | "PUT" | "PATCH" | "DELETE", string];
    const r = await app.inject({ method, url: preencher(url), payload: method === "GET" ? undefined : {} });
    assert.equal(r.statusCode, 401, `${chave} respondeu ${r.statusCode}`);
  }
});
