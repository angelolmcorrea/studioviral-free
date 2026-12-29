import { after } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Pasta temporária sv-<nome>-XXXX, apagada no fim do arquivo de teste que importou este módulo.
// O after é registrado na carga do módulo (fora de qualquer teste), então vale para o arquivo inteiro.
const criadas: string[] = [];

after(async () => {
  for (const d of criadas.splice(0)) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

export async function pastaTemp(nome: string): Promise<string> {
  const d = await mkdtemp(path.join(tmpdir(), `sv-${nome}-`));
  criadas.push(d);
  return d;
}
