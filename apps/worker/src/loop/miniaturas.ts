import type { ApiWorker } from "../api/cliente.js";
import type { PedidoMiniatura } from "../motor/miniatura.js";
import type { criarLogDeErro } from "./laco.js";

export interface DepsMiniaturas {
  api: ApiWorker;
  gerar: (p: PedidoMiniatura) => Promise<Buffer>;
  log: (m: string) => void;
  // Sinal de parada do worker: abortado, uma geração interrompida não é culpa do design.
  parar?: AbortSignal;
  // Erro repetido (API fora) sai uma vez só, como no pegar principal.
  erros?: ReturnType<typeof criarLogDeErro>;
}

export type ResultadoMiniatura = "vazio" | "enviada" | "descartada" | "falhou" | "erro";

// Uma miniatura por volta. Roda só quando não há pedido de geração (ver laco.ts): nunca disputa Chrome/CPU com uma peça.
export async function umaVoltaMiniatura(d: DepsMiniaturas): Promise<ResultadoMiniatura> {
  const r = await d.api.pegarMiniatura();
  if (r.tipo === "vazio") return "vazio";
  if (r.tipo !== "ok") {
    const m = `pegar miniatura falhou (${r.tipo}): ${r.erro}`;
    if (d.erros) d.erros.erro(m);
    else d.log(m);
    return "erro";
  }
  d.erros?.ok();
  const p = r.corpo.design;
  d.log(`miniatura: ${p.nome} (${p.motor}, ${p.formato})`);
  let png: Buffer;
  try {
    png = await d.gerar(p);
  } catch (e) {
    const motivo = (e as Error).message;
    d.log(`miniatura falhou: ${motivo}`);
    // Parada pedida: a geração foi cortada, não falhou. Sem falharMiniatura o design volta à fila sozinho (lease).
    if (d.parar?.aborted) return "erro";
    const f = await d.api.falharMiniatura(p.id, motivo);
    if (f.tipo === "conflito") d.log("o design mudou: resultado da falha descartado");
    return "falhou";
  }
  const env = await d.api.enviarMiniatura(p.id, png);
  if (env.tipo === "conflito") {
    // 409: o design mudou (ou foi arquivado) desde que o worker o pegou. Não é falha: a API já recolocou ou descartou.
    d.log("miniatura obsoleta: descartada");
    return "descartada";
  }
  if (env.tipo !== "ok") {
    d.log(`enviar miniatura falhou (${env.tipo})`);
    return "erro";
  }
  return "enviada";
}
