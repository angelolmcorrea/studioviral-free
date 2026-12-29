import type pg from "pg";

// Transação num cliente emprestado do pool. Enquanto emprestado, o pg-pool tira o ouvinte de "error" dele: uma
// conexão derrubada (ECONNRESET) emitia "error" sem ouvinte e derrubava a API inteira (prova da colagem, 16/11).
// Aqui o erro é registrado, a query em curso falha normalmente e o cliente volta com release(err): o pool o descarta.
export async function transacaoEm<T>(
  p: { connect(): Promise<pg.PoolClient> },
  fn: (c: pg.PoolClient) => Promise<T>,
  log: (m: string) => void = (m) => console.error(m),
): Promise<T> {
  const client = await p.connect();
  let quebrou: Error | undefined;
  const aoErro = (e: Error) => {
    quebrou = e;
    log(`pg cliente em transação: ${e.message}`);
  };
  client.on("error", aoErro);
  try {
    await client.query("BEGIN");
    const r = await fn(client);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    if (!quebrou) await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.removeListener("error", aoErro);
    client.release(quebrou);
  }
}
