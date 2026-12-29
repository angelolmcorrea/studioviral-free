// Limite em memória (instância única). A tentativa é contada antes de qualquer await,
// então rajadas paralelas não furam o limite. Reiniciar o serviço zera.
export interface Limitador {
  reservar(chave: string, agora: number): { permitido: boolean; esperaSeg?: number };
  sucesso(chave: string): void;
  limpar(): void;
  tamanho(): number;
}

interface Registro { tentativas: number; primeiro: number; travadoAte: number }

const LIMITE_MAPA = 5000;
const INTERVALO_PODA_MS = 60 * 1000;

export function criarLimitador(opts: { max: number; janelaMs: number; lockMs: number }): Limitador {
  const mapa = new Map<string, Registro>();
  let ultimaPoda = -Infinity;
  return {
    reservar(chave, agora) {
      if (mapa.size >= LIMITE_MAPA && agora - ultimaPoda >= INTERVALO_PODA_MS) {
        ultimaPoda = agora;
        for (const [k, r] of mapa) if (r.travadoAte <= agora && agora - r.primeiro > opts.janelaMs) mapa.delete(k);
      }
      // Cheio mesmo após a poda: expulsa a entrada mais antiga (ordem de inserção) em vez de recusar ou crescer.
      if (mapa.size >= LIMITE_MAPA && !mapa.has(chave)) {
        const antiga = mapa.keys().next().value;
        if (antiga !== undefined) mapa.delete(antiga);
      }
      let r = mapa.get(chave);
      if (r && r.travadoAte > agora) return { permitido: false, esperaSeg: Math.ceil((r.travadoAte - agora) / 1000) };
      if (!r || agora - r.primeiro > opts.janelaMs) r = { tentativas: 0, primeiro: agora, travadoAte: 0 };
      r.tentativas++;
      if (r.tentativas >= opts.max) r.travadoAte = agora + opts.lockMs;
      mapa.set(chave, r);
      return { permitido: true };
    },
    sucesso(chave) {
      mapa.delete(chave);
    },
    limpar() {
      mapa.clear();
    },
    tamanho() {
      return mapa.size;
    },
  };
}

const QUINZE_MIN = 15 * 60 * 1000;
export const limitePorLogin = criarLimitador({ max: 5, janelaMs: QUINZE_MIN, lockMs: QUINZE_MIN });
export const limitePorIp = criarLimitador({ max: 30, janelaMs: QUINZE_MIN, lockMs: QUINZE_MIN });
// Importar token: no máximo 10 tentativas por minuto por usuário (cada tentativa vira uma chamada à Meta).
export const limiteImportar = criarLimitador({ max: 10, janelaMs: 60_000, lockMs: 60_000 });

export function limparLimites(): void {
  limitePorLogin.limpar();
  limitePorIp.limpar();
  limiteImportar.limpar();
}
