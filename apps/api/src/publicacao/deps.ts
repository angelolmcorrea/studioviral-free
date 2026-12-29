import { criarClienteIg, type ClienteIg } from "../instagram/cliente.js";
import { lerToken } from "../instagram/tokens.js";
import { converterParaJpeg, type Conversor } from "./midia-publica.js";

// Tudo o que a publicação usa do mundo de fora. Os testes trocam por versões falsas.
export interface DepsPublicacao {
  ig: ClienteIg;
  lerToken: (contaId: string) => Promise<string | null>;
  converter: Conversor;
  esperar: (ms: number) => Promise<void>;
  agora: () => Date;
}

export function depsPadrao(): DepsPublicacao {
  return {
    ig: criarClienteIg(),
    lerToken,
    converter: converterParaJpeg,
    esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
    agora: () => new Date(),
  };
}
