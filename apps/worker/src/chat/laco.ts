import type { ApiWorker } from "../api/cliente.js";
import { criarLogDeErro } from "../loop/laco.js";
import { executarTurno, type DepsTurno } from "./turno.js";

export interface DepsLacoChat extends Omit<DepsTurno, "api"> {
  api: ApiWorker;
  agora: () => Date;
  parar: AbortSignal;
  intervaloMs?: number; // padrão 2 s
  esperar?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

// Faixa do chat: pega um turno por vez, em paralelo ao laço dos pedidos de geração.
export async function rodarChat(d: DepsLacoChat): Promise<void> {
  const erros = criarLogDeErro(d.log, () => d.agora().getTime());
  const esperar = d.esperar ?? ((ms: number, signal?: AbortSignal) => new Promise<void>((ok) => {
    const t = setTimeout(ok, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
  }));
  const base = d.intervaloMs ?? 2_000;
  let espera = base; // cresce em erro seguido (base, 2x, 4x... até 30 s) e volta à base no primeiro sucesso/vazio
  while (!d.parar.aborted) {
    let ocupado = false;
    let deuErro = false;
    try {
      const r = await d.api.pegarChat();
      if (r.tipo === "ok") {
        erros.ok();
        espera = base;
        ocupado = true;
        await executarTurno(d, r.corpo.turno);
      } else if (r.tipo === "vazio") {
        erros.ok();
        espera = base;
      } else {
        deuErro = true;
        erros.erro(`chat: pegar falhou (${r.tipo})${"erro" in r ? `: ${r.erro}` : ""}`);
      }
    } catch (e) {
      deuErro = true;
      erros.erro(`chat: erro na volta: ${(e as Error).message}`);
    }
    if (!ocupado) {
      await esperar(espera, d.parar);
      if (deuErro) espera = Math.min(espera * 2, 30_000);
    }
  }
}
