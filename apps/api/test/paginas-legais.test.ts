import { test, after } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp } from "./helpers.js";

const app = await novoApp();
after(() => encerrar(app));

for (const [url, titulo] of [["/privacidade", "Política de Privacidade"], ["/termos", "Termos de Uso"]] as const) {
  test(`${url} abre sem login, em HTML, com a versão em inglês`, async () => {
    const r = await app.inject({ method: "GET", url });
    assert.equal(r.statusCode, 200);
    assert.match(String(r.headers["content-type"]), /^text\/html/);
    assert.ok(r.body.includes(titulo));
    assert.match(r.body, /Privacy Policy|Terms of Use/);
    assert.match(r.body, /responsável por esta instalação/);
    assert.match(r.body, /the operator of this installation/);
    assert.ok(!r.body.includes("<script"));
  });
}
