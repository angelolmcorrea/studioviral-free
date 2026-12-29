import { existsSync } from "node:fs";
import { appendFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { conferirImagem } from "./imagem.js";
import { criarPrazo, minutos } from "./prazo.js";
import { servirPasta } from "./servidor-pasta.js";
import type { Executor } from "./processo.js";

export interface ResultadoRender {
  ok: boolean;
  motivo: string;
  imagens: string[]; // o que a revisão visual olha
  log: string;
}

export interface OpcoesCarrossel {
  exec: Executor;
  chromeExe: string;
  postDir: string;
  entrega: string;
  prefixo: string;
  slug: string;
  signal?: AbortSignal;
  ate?: Date | null; // instante limite; null/ausente = sem limite
  agora?: () => Date;
}

export const CHROME_TIMEOUT_MS = 90_000;
export const CARROSSEL_MINIMO_MS = 60_000; // menos que isso até o limite: nem abre o Chrome

// Chrome headless, 1080x1350, um PNG por HTML de <post>/carrossel.
export async function renderizarCarrossel(o: OpcoesCarrossel): Promise<ResultadoRender> {
  const log = path.join(o.postDir, "render.log");
  const prazo = criarPrazo(o.ate, o.agora);
  const semTempo = (motivo: string): ResultadoRender => ({ ok: false, motivo, imagens: [], log });
  if (prazo.restaMs() < CARROSSEL_MINIMO_MS) return semTempo(`sem tempo para o render: faltam ${minutos(prazo.restaMs())} até o limite`);
  const htmls = (await readdir(path.join(o.postDir, "carrossel"))).filter((n) => n.endsWith(".html")).sort();
  const perfil = path.join(o.postDir, ".chrome-profile");
  const imagens: string[] = [];
  const erros: string[] = [];
  // O Chrome abre os slides por http, servidos só da pasta da peça; nunca por file:// (servidor-pasta.ts).
  const srv = await servirPasta(o.postDir);
  try {
    for (let i = 0; i < htmls.length; i++) {
      const saida = path.join(o.entrega, `${o.prefixo}_carrossel_${o.slug}_${String(i + 1).padStart(2, "0")}.png`);
      const url = `${srv.url}/carrossel/${encodeURIComponent(htmls[i]!)}`;
      const args = [
        "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
        `--user-data-dir=${perfil}`, "--window-size=1080,1350", "--virtual-time-budget=3000", `--screenshot=${saida}`, url,
      ];
      for (let t = 1; t <= 2 && !existsSync(saida); t++) {
        if (o.signal?.aborted) throw new Error("abortado");
        if (prazo.restaMs() <= 0) break;
        await o.exec(o.chromeExe, args, { cwd: o.postDir, timeoutMs: prazo.timeout(CHROME_TIMEOUT_MS), signal: o.signal, logArq: log });
      }
      if (prazo.restaMs() <= 0 && !existsSync(saida)) {
        erros.push(`prazo estourou no slide ${i + 1}`);
        break;
      }
      const e = await conferirImagem(saida, 1080, 1350);
      if (e) erros.push(e);
      else imagens.push(saida);
    }
  } finally {
    await srv.fechar();
    const recusados = srv.log.filter((l) => !l.startsWith("200 "));
    if (recusados.length) await appendFile(log, `servidor do carrossel recusou: ${recusados.join(", ")}\n`, "utf8").catch(() => undefined);
  }
  await rm(perfil, { recursive: true, force: true }).catch(() => undefined);
  await appendFile(log, `carrossel: ${imagens.length}/${htmls.length} ok; ${erros.join("; ")}\n`, "utf8");
  if (prazo.restaMs() < 0) erros.push("render terminou depois do prazo");
  return { ok: erros.length === 0 && imagens.length >= 3, motivo: erros.join("; "), imagens, log };
}
