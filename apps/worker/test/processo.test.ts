import { after, test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { executarReal } from "../src/motor/processo.js";

const node = process.execPath;
const o = { cwd: tmpdir(), timeoutMs: 20_000 };

// Filho que abre um neto destacado com stdio herdado e imprime o pid dele.
const COM_NETO = (depoisDoNeto: string) =>
  "const { spawn } = require('node:child_process');" +
  "const n = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit', detached: true });" +
  "n.unref(); process.stdout.write('neto=' + n.pid + '\\n');" +
  depoisDoNeto;

const netos: number[] = [];
function pidNeto(stdout: string): number {
  const m = /neto=(\d+)/.exec(stdout);
  assert.ok(m, `sem pid do neto em: ${stdout}`);
  netos.push(Number(m[1]));
  return Number(m[1]);
}

function vivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function morreu(pid: number): Promise<boolean> {
  for (let i = 0; i < 20 && vivo(pid); i++) await new Promise((ok) => setTimeout(ok, 100));
  return !vivo(pid);
}

// Rede de segurança da higiene: se a asserção falhar, não deixa neto vivo na máquina.
after(() => {
  for (const pid of netos) {
    try {
      process.kill(pid);
    } catch {
      /* já morreu, que é o esperado */
    }
  }
});

test("captura stdout, stderr e o código de saída", async () => {
  const r = await executarReal(node, ["-e", "process.stdout.write('oi');process.stderr.write('erro');process.exit(3)"], o);
  assert.deepEqual([r.codigo, r.stdout, r.stderr, r.estourou, r.abortado], [3, "oi", "erro", false, false]);
});

test("timeout mata o processo", async () => {
  const t0 = Date.now();
  const r = await executarReal(node, ["-e", "setTimeout(() => {}, 60000)"], { ...o, timeoutMs: 500 });
  assert.equal(r.estourou, true);
  assert.ok(Date.now() - t0 < 15_000);
});

test("abortar mata o processo", async () => {
  const c = new AbortController();
  setTimeout(() => c.abort(), 300);
  const r = await executarReal(node, ["-e", "setTimeout(() => {}, 60000)"], { ...o, signal: c.signal });
  assert.equal(r.abortado, true);
});

test("sinal já abortado nem abre o processo", async () => {
  const c = new AbortController();
  c.abort();
  const t0 = Date.now();
  const r = await executarReal(node, ["-e", "require('fs').writeFileSync('nao-devia', '')"], { ...o, signal: c.signal });
  assert.deepEqual([r.codigo, r.abortado, r.estourou], [null, true, false]);
  assert.ok(Date.now() - t0 < 1_000);
});

test("executável que não existe devolve código nulo com o erro", async () => {
  const r = await executarReal("nao-existe-sv-123", [], o);
  assert.equal(r.codigo, null);
  assert.match(r.stderr, /ENOENT/);
});

test("neto que herda os pipes não segura a resolução: resolve logo depois que o filho sai", async () => {
  const t0 = Date.now();
  const r = await executarReal(node, ["-e", COM_NETO("process.exit(0);")], o);
  pidNeto(r.stdout);
  assert.equal(r.codigo, 0);
  assert.ok(Date.now() - t0 < 12_000, `demorou ${Date.now() - t0} ms`);
});

test("neto órfão que segurou os pipes é derrubado pelo ParentProcessId e o log diz", { skip: process.platform !== "win32" && "só no Windows" }, async () => {
  const r = await executarReal(node, ["-e", COM_NETO("process.exit(0);")], o);
  const pid = pidNeto(r.stdout);
  assert.ok(await morreu(pid), `neto ${pid} continua vivo`);
  assert.match(r.stderr, new RegExp(`derrubei descendentes órfãos: ${pid}`));
});

test("timeout com neto segurando os pipes ainda resolve, e o neto morre junto", async () => {
  const t0 = Date.now();
  const r = await executarReal(node, ["-e", COM_NETO("setTimeout(() => {}, 60000);")], { ...o, timeoutMs: 1_000 });
  const pid = pidNeto(r.stdout);
  assert.equal(r.estourou, true);
  assert.ok(Date.now() - t0 < 15_000, `demorou ${Date.now() - t0} ms`);
  if (process.platform === "win32") assert.ok(await morreu(pid), `neto ${pid} continua vivo`);
});

test("env explícito substitui o do processo", async () => {
  process.env.SV_SEGREDO = "vazou";
  const r = await executarReal(node, ["-e", "process.stdout.write(String(process.env.SV_SEGREDO) + '|' + String(process.env.SV_VISIVEL))"], {
    ...o,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SV_VISIVEL: "sim" },
  });
  assert.equal(r.stdout, "undefined|sim");
});
