// Uso: pnpm --filter @studioviral/api pode-deployar
// Exit 0 = livre para reiniciar; 3 = há publicação em curso ou perto (mensagem no stderr); outro = erro.
import { pool } from "../src/db/pool.js";
import { motivoParaNaoDeployar } from "../src/db/trava-deploy.js";

try {
  const motivo = await motivoParaNaoDeployar(new Date());
  if (motivo) {
    console.error(`NÃO reiniciar agora: ${motivo}.`);
    process.exitCode = 3;
  } else {
    console.log("livre para reiniciar");
  }
} finally {
  await pool.end();
}
