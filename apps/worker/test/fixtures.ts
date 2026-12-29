import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { ApiWorker, PedidoWorker, Resposta } from "../src/api/cliente.js";
import { pastaTemp } from "./tmp.js";

export const PEDIDO: PedidoWorker = {
  id: "11111111-1111-1111-1111-111111111111",
  tipo: "gerar_peca",
  tentativa: 1,
  leaseAte: "2026-11-10T13:15:00.000Z",
  prazoLimite: "2026-11-10T15:00:00.000Z",
  conta: { id: "lojaexemplo", nome: "Loja Exemplo", handle: "lojaexemplo", modo: "ensaio" },
  slot: { chave: "Ter-1200", formato: "carrossel", pilar: "Dica no escritório" },
  ocorrencia: { id: "22222222-2222-2222-2222-222222222222", data: "2026-11-10", horario: "2026-11-10T15:00:00.000Z" },
  briefing: null,
  design: {
    id: "33333333-3333-3333-3333-333333333333", nome: "Carrossel editorial", motor: "carrossel", instrucoesMd: "", aviso: null,
    cores: "design", fontes: "design", exige: [],
  },
  perfil: {
    identidade: null, ficha: null, assets: [], completo: false,
    documentos: [{ titulo: "GUIA", conteudoMd: "# Guia (teste)\n## 9. Checagem\n" }, { titulo: "PLANEJAMENTO", conteudoMd: "# Planejamento (teste)\n" }],
  },
};

export const ok = <T>(corpo: T): Resposta<T> => ({ tipo: "ok", corpo });
export const semEspera = async (): Promise<void> => undefined;

type Metodo = keyof ApiWorker;
export interface ApiFalsa extends ApiWorker {
  chamadas: { metodo: Metodo; args: unknown[] }[];
  doMetodo(m: Metodo): unknown[][];
}

// Responde "ok" em tudo, salvo o que o teste trocar. Cada troca é chamada a cada vez (pode variar).
export function apiFalsa(trocas: Partial<Record<Metodo, (...args: any[]) => Resposta<any> | Promise<Resposta<any>>>> = {}): ApiFalsa {
  const chamadas: { metodo: Metodo; args: unknown[] }[] = [];
  const padrao: Record<Metodo, (...args: any[]) => Resposta<any>> = {
    sinal: () => ok({ ok: true }),
    pegar: () => ({ tipo: "vazio" }),
    renovar: () => ok({ leaseAte: "2026-11-10T13:30:00.000Z" }),
    falhar: () => ok({ estado: "pendente" }),
    subirMidia: () => ok({ bytes: 1 }),
    concluir: () => ok({ pecaId: "p1", estado: "ensaio" }),
    historico: () => ok({ pecas: [] }),
    pegarChat: () => { throw new Error("não usado"); },
    responderChat: () => { throw new Error("não usado"); },
    falharChat: () => { throw new Error("não usado"); },
    pegarMiniatura: () => ({ tipo: "vazio" }),
    enviarMiniatura: () => ok({ ok: true }),
    falharMiniatura: () => ok({ ok: true }),
  };
  const api: any = { chamadas, doMetodo: (m: Metodo) => chamadas.filter((c) => c.metodo === m).map((c) => c.args) };
  for (const m of Object.keys(padrao) as Metodo[]) {
    api[m] = async (...args: unknown[]) => {
      chamadas.push({ metodo: m, args });
      return (trocas[m] ?? padrao[m])(...args);
    };
  }
  return api as ApiFalsa;
}

// Arquivos pequenos numa pasta temporária, na ordem dos nomes.
export async function arquivos(nomes: string[]): Promise<string[]> {
  const dir = await pastaTemp("arq");
  const out: string[] = [];
  for (const n of nomes) {
    const a = path.join(dir, n);
    await writeFile(a, Buffer.from(`conteudo ${n}`));
    out.push(a);
  }
  return out;
}

// carrossel.json de exemplo com os 5 modelos (motor carrossel editorial).
export const PECA_EXEMPLO = {
  titulo: "Três sinais de que a fé amadureceu",
  legenda: "Amadurecer na fé não é saber mais versículos.\n\nSalve para reler.",
  slides: [
    { modelo: "capa", titulo: "Fé madura não grita", destaques: ["não grita"], busca: ["old church interior"] },
    { modelo: "miolo", titulo: "Primeiro sinal", texto: "Você ouve mais do que fala quando alguém sofre.", destaques: ["ouve mais"] },
    { modelo: "lista", itens: [{ titulo: "Paciência", texto: "Espera sem cobrar." }, { titulo: "Constância", texto: "Volta todo dia." }], destaques: ["Paciência"] },
    { modelo: "impacto", texto: "Maturidade é obedecer quando ninguém vê.", destaques: ["ninguém vê"], busca: ["candle in the dark"] },
    { modelo: "final", titulo: "Qual sinal você já vê em você?", destaques: [] },
  ],
};
