import { pool } from "../db/pool.js";

export type Avisar = (titulo: string, mensagem: string) => Promise<void>;

// NTFY_URL = https://ntfy.sh/<tópico>. O tópico é o único segredo (servidor público): 24+ caracteres aleatórios.
export function criarAvisoNtfy(urlTopico: string, f: typeof fetch = fetch): Avisar {
  const u = new URL(urlTopico);
  const topico = u.pathname.replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(topico)) throw new Error("NTFY_URL: o tópico precisa de 24 a 64 caracteres [A-Za-z0-9_-]");
  const base = `${u.protocol}//${u.host}`;
  return async (titulo, mensagem) => {
    const r = await f(base, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: topico, title: titulo, message: mensagem, priority: 4, tags: ["warning"] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw Object.assign(new Error(`ntfy respondeu ${r.status}`), { status: r.status });
  };
}

export async function enviarAvisos(agora: Date, avisar: Avisar | null): Promise<number> {
  if (!avisar) return 0;
  const r = await pool.query<{ id: string; mensagem: string; conta: string | null }>(
    `SELECT e.id::text, e.mensagem, c.nome AS conta
       FROM evento e LEFT JOIN conta c ON c.id = e.conta_id
      WHERE e.nivel = 'erro' AND e.notificado_em IS NULL AND e.em > $1::timestamptz - interval '24 hours'
      ORDER BY e.id LIMIT 20`,
    [agora],
  );
  let enviados = 0;
  for (const e of r.rows) {
    let permanente = false;
    try {
      await avisar(`StudioViral · ${e.conta ?? "sistema"}`, e.mensagem);
    } catch (err) {
      const status = (err as { status?: unknown }).status;
      console.error("ntfy:", err instanceof Error ? err.message : err);
      // 4xx é recusa permanente deste aviso: marca e segue, para não travar a fila. Rede e 5xx esperam a próxima volta.
      if (typeof status === "number" && status >= 400 && status < 500) permanente = true;
      else break;
    }
    try {
      await pool.query("UPDATE evento SET notificado_em = $2 WHERE id = $1", [e.id, agora]);
    } catch (err) {
      console.error("ntfy: não consegui marcar o evento como notificado:", err instanceof Error ? err.message : err);
      break;
    }
    if (!permanente) enviados++;
  }
  return enviados;
}
