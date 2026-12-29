import { stat } from "node:fs/promises";
import path from "node:path";
import type { ApiWorker, ItemHistorico, PedidoWorker } from "../api/cliente.js";

export type ResultadoMotor =
  | { ok: true; titulo: string; legenda: string; post: Record<string, unknown>; arquivos: string[] }
  | { ok: false; erro: string; definitivo: boolean };

export interface ContextoMotor {
  signal: AbortSignal; // abortado quando o pedido deixa de ser desta tentativa (renovar = 409)
  log: (msg: string) => void;
  historico: () => Promise<ItemHistorico[]>;
}

export interface Motor {
  gerar(p: PedidoWorker, ctx: ContextoMotor): Promise<ResultadoMotor>;
}

export type ResultadoExecucao = "concluido" | "falhou" | "descartado" | "incerto";

// Limites da API (apps/api/src/fila/deposito.ts): conferidos antes de subir.
export const LIMITE_BYTES: Record<string, number> = {
  "image/png": 30 * 1024 * 1024,
  "image/jpeg": 30 * 1024 * 1024,
  "video/mp4": 300 * 1024 * 1024,
};
const TIPO_POR_EXTENSAO: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp4": "video/mp4",
};
// Repetição por tempo: 2, 5, 10, 20 s e depois 30 s fixos, até somar REPETIR_ATE_MS de espera.
const ESPERAS_REPETIR_MS = [2_000, 5_000, 10_000, 20_000];
const ESPERA_FIXA_MS = 30_000;
export const REPETIR_ATE_MS = 10 * 60_000;
export const RENOVAR_CADA_MS = 5 * 60_000; // lease de 15 min na API
export const HISTORICO_DIAS = 60;

export interface OpcoesExecucao {
  log: (msg: string) => void;
  esperar?: (ms: number) => Promise<void>;
  renovarCadaMs?: number;
  agora?: () => number; // relógio (ms) para o teto de repetição; padrão Date.now
}

export async function executarPedido(api: ApiWorker, motor: Motor, p: PedidoWorker, o: OpcoesExecucao): Promise<ResultadoExecucao> {
  const esperar = o.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const log = (m: string) => {
    try {
      o.log(`[${p.conta.id} ${p.slot.chave} ${p.ocorrencia.data} t${p.tentativa}] ${m}`);
    } catch {
      /* log quebrado não derruba o pedido */
    }
  };

  const agora = o.agora ?? Date.now;
  // Repete fn enquanto deveRepetir(resultado), por até REPETIR_ATE_MS de espera somada.
  const comRepeticao = async <T>(fn: () => Promise<T>, deveRepetir: (r: T) => boolean): Promise<T> => {
    const inicio = agora();
    let r = await fn();
    let total = 0;
    for (let k = 0; deveRepetir(r) && total < REPETIR_ATE_MS && agora() - inicio < REPETIR_ATE_MS && !perdido; k++) {
      const e = ESPERAS_REPETIR_MS[k] ?? ESPERA_FIXA_MS;
      await esperar(e);
      total += e;
      r = await fn();
    }
    return r;
  };

  // falhar não é idempotente, mas repetir só dá 409 (já aplicado): repete em 5xx/rede.
  const falhar = async (erro: string, definitivo: boolean): Promise<ResultadoExecucao> => {
    log(`falhou${definitivo ? " (definitivo)" : ""}: ${erro}`);
    const r = await comRepeticao(() => api.falhar(p.id, p.tentativa, erro, definitivo), (x) => x.tipo === "instavel");
    if (r.tipo === "ok" || r.tipo === "conflito") return "falhou";
    if (r.tipo === "recusado") {
      log(`a API recusou o falhar (${r.status}: ${r.erro})`);
      return "falhou";
    }
    log(`falhar sem resposta: ${r.tipo === "instavel" ? r.erro : r.tipo}`);
    return "incerto";
  };

  const ctrl = new AbortController();
  let perdido = false;
  let encerrado = false;
  const renovar = async () => {
    const r = await api.renovar(p.id, p.tentativa);
    if (encerrado) return;
    if (r.tipo === "conflito") {
      perdido = true;
      clearInterval(timer);
      ctrl.abort(new Error("o pedido não é mais desta tentativa"));
      log("renovar: 409, trabalho abortado");
    } else if (r.tipo !== "ok") {
      log(`renovar falhou (${r.tipo})${"erro" in r ? `: ${r.erro}` : ""}; tenta de novo na próxima volta`);
    }
  };
  const timer = setInterval(() => {
    renovar().catch((e: unknown) => log(`renovar lançou: ${(e as Error).message}`));
  }, o.renovarCadaMs ?? RENOVAR_CADA_MS);

  try {
    let res: ResultadoMotor;
    try {
      res = await motor.gerar(p, {
        signal: ctrl.signal,
        log,
        historico: async () => {
          const h = await api.historico(p.conta.id, HISTORICO_DIAS);
          if (h.tipo !== "ok") throw new Error(`histórico indisponível (${h.tipo})`);
          return h.corpo.pecas;
        },
      });
    } catch (e) {
      res = { ok: false, erro: `erro no motor: ${(e as Error).message}`, definitivo: false };
    }
    if (perdido) return "descartado";
    if (!res.ok) return await falhar(res.erro, res.definitivo);

    try {
      // Confere tipo e tamanho antes de subir qualquer coisa.
      const midias: { arquivo: string; tipo: string; bytes: number }[] = [];
      for (const arquivo of res.arquivos) {
        const tipo = TIPO_POR_EXTENSAO[path.extname(arquivo).toLowerCase()];
        if (!tipo) return await falhar(`arquivo de tipo não aceito: ${path.basename(arquivo)}`, false);
        const bytes = (await stat(arquivo)).size;
        if (bytes > LIMITE_BYTES[tipo]!) {
          return await falhar(`${path.basename(arquivo)} tem ${Math.round(bytes / 1024 / 1024)} MB, acima do limite da API`, false);
        }
        midias.push({ arquivo, tipo, bytes });
      }

      for (let i = 0; i < midias.length; i++) {
        const m = midias[i]!;
        // 5xx ou falha ao conectar (rede:false): repete. Conexão caída no meio (rede:true): não repete (pode ser um 413 disfarçado).
        const r = await comRepeticao(
          () => api.subirMidia(p.id, p.tentativa, i + 1, m.arquivo, m.tipo, m.bytes, ctrl.signal),
          (x) => x.tipo === "instavel" && !x.rede,
        );
        if (perdido) {
          log(`mídia ${i + 1}: renovar deu 409 durante o envio, descartado`);
          return "descartado";
        }
        if (r.tipo === "ok") continue;
        if (r.tipo === "conflito") {
          log(`mídia ${i + 1}: 409 (${r.erro}), descartado`);
          return "descartado";
        }
        if (r.tipo === "instavel") return await falhar(`envio da mídia ${i + 1} caiu (${r.erro}); não repito o envio`, false);
        if (r.tipo === "recusado") return await falhar(`a API recusou a mídia ${i + 1} (${r.status}: ${r.erro})`, false);
        return await falhar(`resposta inesperada ao subir a mídia ${i + 1}`, false);
      }

      const dados = { titulo: res.titulo, legenda: res.legenda, post: res.post, midias: midias.length };
      let instavelAntes = false;
      let total = 0;
      let ultima = false; // chamada iniciada depois de o renovar dar 409: é a última
      const inicio = agora();
      for (let k = 0; ; k++) {
        if (perdido) ultima = true;
        const r = await api.concluir(p.id, p.tentativa, dados);
        if (r.tipo === "ok") {
          log(`concluído: peça ${r.corpo?.pecaId ?? "?"} (${r.corpo?.estado ?? "?"})`);
          return "concluido";
        }
        if (r.tipo === "conflito") {
          // Ex.: ocorrência já tem peça / foi pulada. Se o pedido já não for desta tentativa, o falhar leva 409 e não faz mal.
          log(`concluir: 409 (${r.erro}), descartado`);
          // Só "já tem peça" é erro; "foi pulada" ou outra tentativa só descarta.
          if (!perdido && r.erro.includes("já tem peça")) await falhar(`a API recusou a conclusão (409: ${r.erro})`, true);
          return "descartado";
        }
        if (r.tipo === "recusado") {
          if (instavelAntes) {
            // A conclusão anterior pode ter sido aplicada sem resposta: não falhar o pedido.
            log(`concluir recusado (${r.status}: ${r.erro}) depois de resposta perdida; resultado incerto`);
            return "incerto";
          }
          return await falhar(`a API recusou a conclusão (${r.status}: ${r.erro})`, false);
        }
        instavelAntes = true;
        // O renovar dá 409 também quando um concluir anterior foi aplicado: depois do 409 faz-se mais UMA chamada.
        if (ultima || total >= REPETIR_ATE_MS || agora() - inicio >= REPETIR_ATE_MS) {
          log(`concluir sem resposta depois de ${k + 1} tentativas: ${r.tipo === "instavel" ? r.erro : r.tipo}`);
          return "incerto";
        }
        if (perdido) continue; // chamada extra na hora, sem espera
        const e = ESPERAS_REPETIR_MS[k] ?? ESPERA_FIXA_MS;
        await esperar(e);
        total += e;
      }
    } catch (e) {
      return await falhar(`erro no executor: ${(e as Error).message}`, false);
    }
  } finally {
    encerrado = true;
    clearInterval(timer);
  }
}
