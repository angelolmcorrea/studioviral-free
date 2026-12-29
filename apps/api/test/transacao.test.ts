import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type pg from "pg";
import { transacaoEm } from "../src/db/transacao.js";

// Cliente falso: um EventEmitter sem ouvinte de "error" derruba o processo (lança no emit), como o pg.Client.
function falso() {
  const c = new EventEmitter() as EventEmitter & { query: (q: string) => Promise<unknown>; release: (e?: Error) => void; queries: string[]; soltouCom: (Error | undefined)[] };
  c.queries = [];
  c.soltouCom = [];
  c.query = async (q: string) => (c.queries.push(q), {});
  c.release = (e?: Error) => void c.soltouCom.push(e);
  return c;
}
const poolDe = (c: ReturnType<typeof falso>) => ({ connect: async () => c as unknown as pg.PoolClient });

test("transação: erro de rede no cliente emprestado não derruba o processo e o cliente quebrado é descartado", async () => {
  const c = falso();
  const erros: string[] = [];
  const quebra = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  await assert.rejects(
    transacaoEm(poolDe(c), async (cl) => {
      (cl as unknown as EventEmitter).emit("error", quebra); // sem ouvinte, isto lançaria aqui
      throw new Error("a query seguinte falha");
    }, (m) => erros.push(m)),
    /a query seguinte falha/,
  );
  assert.deepEqual(c.soltouCom, [quebra], "release(err): o pool destrói o cliente em vez de devolvê-lo");
  assert.equal(c.listenerCount("error"), 0, "o ouvinte sai na devolução (o pool põe o dele)");
  assert.match(erros[0]!, /ECONNRESET/);
});

test("transação: caminho feliz faz BEGIN/COMMIT e devolve o cliente inteiro", async () => {
  const c = falso();
  const r = await transacaoEm(poolDe(c), async () => 42, () => undefined);
  assert.equal(r, 42);
  assert.deepEqual(c.queries, ["BEGIN", "COMMIT"]);
  assert.deepEqual(c.soltouCom, [undefined]);
  assert.equal(c.listenerCount("error"), 0);
});
