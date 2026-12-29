import type { ApiWorker } from "../api/cliente.js";
import { executarPedido, type Motor, type ResultadoExecucao } from "./executor.js";

export interface DepsLaco {
  api: ApiWorker;
  motor: Motor;
  log: (m: string) => void;
  agora: () => Date;
  esperar?: (ms: number) => Promise<void>;
  // Faixa de miniatura: chamada só quando a volta devolve "vazio" (nunca disputa o Chrome com uma peça).
  miniaturas?: () => Promise<unknown>;
}

export type ResultadoVolta = "vazio" | "erro" | ResultadoExecucao;

function logSeguro(d: Pick<DepsLaco, "log">, m: string): void {
  try {
    d.log(m);
  } catch {
    /* log quebrado não derruba o laço */
  }
}

// Erro repetido (401, API fora) não enche o log: escreve na primeira vez, quando muda e a cada 10 min,
// com quantas vezes repetiu no meio; avisa quando volta ao normal.
export const REPETIR_ERRO_A_CADA_MS = 10 * 60_000;
export function criarLogDeErro(log: (m: string) => void, agoraMs: () => number = Date.now) {
  let ultimo: string | null = null;
  let quando = 0;
  let calados = 0;
  return {
    erro(m: string) {
      if (m === ultimo && agoraMs() - quando < REPETIR_ERRO_A_CADA_MS) {
        calados++;
        return;
      }
      log(calados ? `${m} (repetiu ${calados} vez(es) desde o último aviso)` : m);
      ultimo = m;
      quando = agoraMs();
      calados = 0;
    },
    ok() {
      if (ultimo !== null) log(`voltou ao normal depois de: ${ultimo}`);
      ultimo = null;
      calados = 0;
    },
  };
}

// Uma volta: pede um pedido e executa (um por vez).
export async function umaVolta(d: DepsLaco, erros?: ReturnType<typeof criarLogDeErro>): Promise<ResultadoVolta> {
  const r = await d.api.pegar();
  if (r.tipo !== "ok" && r.tipo !== "vazio") {
    const m = `pegar falhou (${r.tipo}): ${r.erro}`;
    if (erros) erros.erro(m);
    else logSeguro(d, m);
    return "erro";
  }
  erros?.ok();
  if (r.tipo === "vazio") return "vazio";
  const p = r.corpo.pedido;
  logSeguro(d, `pedido ${p.id}: ${p.conta.id} ${p.slot.chave} ${p.slot.formato} de ${p.ocorrencia.data} (tentativa ${p.tentativa}, modo ${p.conta.modo})`);
  return executarPedido(d.api, d.motor, p, { log: (m) => logSeguro(d, m), esperar: d.esperar });
}

function esperarOuParar(ms: number, parar: AbortSignal): Promise<void> {
  return new Promise((ok) => {
    if (parar.aborted) return ok();
    const fim = () => {
      clearTimeout(t);
      ok();
    };
    const t = setTimeout(() => {
      parar.removeEventListener("abort", fim);
      ok();
    }, ms);
    parar.addEventListener("abort", fim, { once: true });
  });
}

// Sinal a cada 30 s (o pegar não atualiza o sinal); pede trabalho a cada 15 s quando está ocioso.
export async function rodar(
  d: DepsLaco & { versao: string; parar: AbortSignal; intervaloMs?: number; sinalMs?: number },
): Promise<void> {
  const log = (m: string) => logSeguro(d, m);
  const erros = criarLogDeErro(log, () => d.agora().getTime());
  const errosSinal = criarLogDeErro(log, () => d.agora().getTime());
  const sinal = async () => {
    try {
      const r = await d.api.sinal(d.versao);
      if (r.tipo !== "ok") errosSinal.erro(`sinal falhou (${r.tipo})`);
      else errosSinal.ok();
    } catch (e) {
      errosSinal.erro(`sinal lançou: ${(e as Error).message}`);
    }
  };
  await sinal();
  const t = setInterval(() => void sinal(), d.sinalMs ?? 30_000);
  try {
    while (!d.parar.aborted) {
      const v = await umaVolta(d, erros).catch((e: unknown) => {
        log(`erro na volta: ${(e as Error).message}`);
        return "erro" as const;
      });
      if (v === "vazio" && d.miniaturas && !d.parar.aborted) await d.miniaturas().catch((e: unknown) => log(`erro na miniatura: ${(e as Error).message}`));
      if (v === "vazio" || v === "erro") await esperarOuParar(d.intervaloMs ?? 15_000, d.parar);
    }
  } finally {
    clearInterval(t);
  }
}
