// Uso (rode no seu terminal; nunca cole o token em chat, print ou repositório):
//   pnpm --filter @studioviral/api importar-token <conta> [dias-para-vencer]
// dias-para-vencer: 60 para token recém-gerado; menos se ele já tem idade.
import { createInterface } from "node:readline/promises";
import { pool } from "../src/db/pool.js";
import { criarClienteIg } from "../src/instagram/cliente.js";
import { formatarSP } from "../src/lib/datas.js";
import { definirToken } from "../src/publicacao/token.js";

const contaId = process.argv[2] ?? "";
const dias = Number(process.argv[3] ?? 60);
if (!/^[a-z0-9-]{2,30}$/.test(contaId) || !Number.isInteger(dias) || dias < 1 || dias > 60) {
  console.error("uso: pnpm --filter @studioviral/api importar-token <conta> [dias-para-vencer, 1 a 60, padrão 60]");
  process.exit(2);
}
const c = await pool.query<{ ig_user_id: string | null; handle: string }>("SELECT ig_user_id, handle FROM conta WHERE id = $1", [contaId]);
const conta = c.rows[0];
if (!conta) {
  console.error(`a conta ${contaId} não existe (rode o seed antes)`);
  process.exit(2);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const token = (await rl.question(`Cole o token de @${conta.handle} e tecle Enter: `)).trim();
rl.close();
if (!token) {
  console.error("token vazio");
  process.exit(2);
}
const eu = await criarClienteIg().eu(token).catch(falhar);
if (conta.ig_user_id && eu.userId !== conta.ig_user_id) {
  console.error(`o token é de @${eu.username} (${eu.userId}), não da conta ${contaId} (${conta.ig_user_id}); nada gravado`);
  await pool.end();
  process.exit(1);
}
const agora = new Date();
const expira = new Date(agora.getTime() + dias * 86_400_000);
await definirToken(contaId, token, expira).catch(falhar);
console.log(`token de @${eu.username} gravado; vence por volta de ${formatarSP(expira)}; renovação automática a cada 7 dias`);
await pool.end();

// As mensagens do ErroIg já vêm sem o token; nunca imprimir o token aqui.
async function falhar(e: unknown): Promise<never> {
  console.error(`não consegui validar o token: ${e instanceof Error ? e.message : String(e)}`);
  await pool.end();
  process.exit(1);
}
