import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { arquivoEnvWorker, avisosDeSubida, carregarEnvWorker, lerConfig, RAIZ_REPO, SAIDA_PADRAO } from "../src/config.js";

import { pastaTemp } from "./tmp.js";

const ler = (env: NodeJS.ProcessEnv) => lerConfig(env);

const BASE = {
  API_URL: "http://127.0.0.1:3024/",
  WORKER_TOKEN: "x".repeat(43),
  CLAUDE_EXE: "C:\\claude.exe",
  CHROME_EXE: "C:\\chrome.exe",
};

test("lerConfig lê o worker.env e completa os padrões, com a saída fora do repo", () => {
  const c = ler({ ...BASE });
  assert.equal(c.apiUrl, "http://127.0.0.1:3024");
  assert.equal(c.travaPorta, 47631);
  assert.equal(c.saidaDir, path.resolve(SAIDA_PADRAO));
  assert.equal(c.raizRepo, RAIZ_REPO);
  assert.ok(c.dadosMotorDir.endsWith(path.join("worker", "motor")));
});

test("SAIDA_DIR precisa ser absoluto e fora do repo", () => {
  assert.equal(ler({ ...BASE, SAIDA_DIR: "D:\\sv-saida" }).saidaDir, "D:\\sv-saida");
  assert.throws(() => ler({ ...BASE, SAIDA_DIR: "saida" }), /absoluto/);
  assert.throws(() => ler({ ...BASE, SAIDA_DIR: path.join(RAIZ_REPO, "apps", "worker", "saida") }), /SAIDA_DIR não pode ficar dentro de/);
});

test("SAIDA_DIR fora de C:\\Users e do home, absoluto com unidade", () => {
  for (const ruim of ["C:\\Users\\fulano\\saida", "c:\\users\\Public\\x", path.join(os.homedir(), "Documents", "sv")]) {
    assert.throws(() => ler({ ...BASE, SAIDA_DIR: ruim }), /SAIDA_DIR não pode ficar dentro de/, ruim);
  }
  for (const relativo of ["saida", "\\saida"]) assert.throws(() => ler({ ...BASE, SAIDA_DIR: relativo }), /SAIDA_DIR precisa ser caminho absoluto/, relativo);
});

test("lerConfig recusa o que falta, endereço sem https e token curto", () => {
  const { API_URL: _semUso, ...semUrl } = BASE;
  assert.throws(() => ler(semUrl), /API_URL/);
  assert.throws(() => ler({ ...BASE, API_URL: "http://exemplo.com" }), /API_URL/);
  assert.throws(() => ler({ ...BASE, WORKER_TOKEN: "curto" }), /WORKER_TOKEN/);
});

test("worker.env fica no perfil do usuário, e STUDIOVIRAL_WORKER_ENV troca o caminho", () => {
  assert.equal(arquivoEnvWorker({ USERPROFILE: "C:\\Users\\fulano" }), path.join("C:\\Users\\fulano", ".studioviral", "worker.env"));
  assert.equal(arquivoEnvWorker({ USERPROFILE: "C:\\Users\\fulano", STUDIOVIRAL_WORKER_ENV: "D:\\cfg\\w.env" }), "D:\\cfg\\w.env");
});

test("carregarEnvWorker sem o arquivo dá erro claro; com ele, preenche o env sem sobrescrever", async () => {
  const dir = await pastaTemp("cfg");
  assert.throws(() => carregarEnvWorker({ USERPROFILE: dir }), /não encontrada em .*worker\.env.*\.env\.example/);
  const arq = path.join(dir, "w.env");
  await writeFile(arq, "API_URL=http://127.0.0.1:3024\nWORKER_TOKEN=do-arquivo\n", "utf8");
  const env: NodeJS.ProcessEnv = { STUDIOVIRAL_WORKER_ENV: arq, API_URL: "https://ja.definido" };
  assert.equal(carregarEnvWorker(env), arq);
  assert.equal(env.WORKER_TOKEN, "do-arquivo");
  assert.equal(env.API_URL, "https://ja.definido");
});

test("MODELO_SESSAO é opcional: vazio fica null, sonnet passa, valor estranho impede a subida", () => {
  assert.equal(ler(BASE).modeloSessao, null);
  assert.equal(ler({ ...BASE, MODELO_SESSAO: "sonnet" }).modeloSessao, "sonnet");
  assert.throws(() => ler({ ...BASE, MODELO_SESSAO: "--dangerously-skip-permissions" }), /MODELO_SESSAO/);
});

test("MODELO_CHAT é opcional: vazio fica null, haiku passa, valor estranho impede a subida", () => {
  assert.equal(ler(BASE).modeloChat, null);
  assert.equal(ler({ ...BASE, MODELO_CHAT: "haiku" }).modeloChat, "haiku");
  assert.throws(() => ler({ ...BASE, MODELO_CHAT: "--x" }), /MODELO_CHAT/);
});

test("avisosDeSubida aponta o Claude ou o Chrome que faltam, sem lançar", () => {
  const cfg = { claudeExe: "C:\\c.exe", chromeExe: "C:\\g.exe" };
  assert.deepEqual(avisosDeSubida(cfg, () => true), []);
  const a = avisosDeSubida(cfg, () => false);
  assert.match(a[0]!, /CLAUDE_EXE não existe/);
  assert.match(a[1]!, /CHROME_EXE não existe/);
});
