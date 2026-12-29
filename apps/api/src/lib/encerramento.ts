// Acompanha as tarefas despachadas fora da volta (publicação, coleta) para o SIGTERM esperar por elas.
export class Rastreador {
  private pendentes_ = new Set<Promise<unknown>>();

  rastrear<T>(p: Promise<T>): Promise<T> {
    this.pendentes_.add(p);
    const fim = (): void => void this.pendentes_.delete(p);
    p.then(fim, fim);
    return p;
  }

  get pendentes(): number {
    return this.pendentes_.size;
  }

  // true = tudo terminou; false = estourou o limite com tarefa ainda rodando.
  async aguardar(timeoutMs: number): Promise<boolean> {
    if (!this.pendentes_.size) return true;
    let timer: NodeJS.Timeout | undefined;
    const limite = new Promise<false>((r) => {
      timer = setTimeout(() => r(false), timeoutMs);
    });
    const tudo = (async (): Promise<true> => {
      while (this.pendentes_.size) await Promise.allSettled([...this.pendentes_]);
      return true;
    })();
    try {
      return await Promise.race([tudo, limite]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface DepsEncerramento {
  parar: () => void; // para o relógio e a limpeza
  fecharHttp: () => Promise<void>;
  rastreador: Rastreador;
  fecharBanco: () => Promise<void>;
  timeoutMs: number;
  log: (mensagem: string) => void;
}

// Ordem: parar de criar trabalho, esperar o que está em curso (o HTTP segue no ar: a Meta busca a mídia nesta API), parar de aceitar pedido, fechar o banco.
// Devolve o código de saída do processo (0 = tudo terminou; 1 = largou tarefa pela metade).
export async function encerrarComCalma(d: DepsEncerramento): Promise<number> {
  d.parar();
  const terminou = await d.rastreador.aguardar(d.timeoutMs);
  if (!terminou) {
    d.log(`encerramento: ${d.rastreador.pendentes} tarefa(s) ainda rodando após ${Math.round(d.timeoutMs / 1000)} s; fechando mesmo assim`);
  }
  await d.fecharHttp().catch((e: unknown) => d.log(`encerramento: http não fechou limpo: ${String(e)}`));
  await d.fecharBanco().catch((e: unknown) => d.log(`encerramento: banco não fechou limpo: ${String(e)}`));
  return terminou ? 0 : 1;
}
