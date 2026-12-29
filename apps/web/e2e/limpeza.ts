import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// O Playwright mata o servidor do e2e sem `exit` (Windows), então o setup da API não apaga as pastas dele.
export default function limpeza(): void {
  for (const nome of readdirSync(tmpdir())) {
    if (/^studioviral-(media|secrets)-/.test(nome)) rmSync(path.join(tmpdir(), nome), { recursive: true, force: true });
  }
}
