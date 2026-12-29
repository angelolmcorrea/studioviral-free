export type Pingar = () => Promise<void>;

// GET na URL do healthchecks.io ao fim de cada volta boa do relógio. Nunca lança: o monitor não pode derrubar a volta.
// A URL é segredo; as mensagens de log não a repetem (nem a do erro de rede, que pode embuti-la).
export function criarPing(url: string, f: typeof fetch = fetch): Pingar {
  if (!url) return async () => {};
  return async () => {
    try {
      const r = await f(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) console.error(`healthcheck: o serviço respondeu ${r.status}`);
    } catch {
      console.error("healthcheck: sem resposta do serviço");
    }
  };
}
