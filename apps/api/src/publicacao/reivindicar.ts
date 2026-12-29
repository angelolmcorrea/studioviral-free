import { comTransacao } from "../db/pool.js";
import type { Nivel } from "../db/eventos.js";
import type { Modo } from "../db/contas.js";
import { ATRASO_MAX_MIN, LEASE_PUBLICACAO_MIN } from "../relogio/regras.js";
import { falharNaTransacao } from "./estado-peca.js";
import { revogarLinks } from "./midia-publica.js";

export interface CandidataPublicacao {
  modo: Modo; ativa: boolean; token_estado: string; pulada: boolean; alvo: Date;
  // Conta só de TikTok (sem Instagram): não usa o token da Meta, exige TikTok conectado e só publica reel.
  plataforma?: "instagram" | "tiktok"; tiktok_estado?: string; formato?: "carrossel" | "reel";
}

// Por que a peça não pode ser publicada agora (null = pode). Conferido na hora, não na geração.
export function motivoParaNaoPublicar(l: CandidataPublicacao, agora: Date): { texto: string; nivel: Nivel } | null {
  if (l.pulada) return { texto: "a ocorrência foi pulada", nivel: "aviso" };
  if (!l.ativa) return { texto: "a conta não publica agora (inativa)", nivel: "aviso" };
  if (l.modo === "ensaio" || l.modo === "desligado") return { texto: `a conta não publica agora (modo ${l.modo})`, nivel: "aviso" };
  if (l.modo === "aprovar") return { texto: "o modo aprovar só publica peça aprovada, e a aprovação chega na fase 3", nivel: "aviso" };
  if (l.plataforma === "tiktok") {
    if (l.formato !== "reel") return { texto: "conta do TikTok só publica reel", nivel: "erro" };
    if (l.tiktok_estado !== "ok") return { texto: `o TikTok da conta está ${l.tiktok_estado ?? "ausente"}: conecte pelo painel`, nivel: "erro" };
  } else if (l.token_estado !== "ok") return { texto: `o token do Instagram está ${l.token_estado}: importe um novo (importar-token)`, nivel: "erro" };
  const atrasoMs = agora.getTime() - l.alvo.getTime();
  if (atrasoMs > ATRASO_MAX_MIN * 60_000) return { texto: `atraso de ${Math.floor(atrasoMs / 60_000)} min, acima de ${ATRASO_MAX_MIN}: não publicado`, nivel: "erro" };
  return null;
}

// programada → publicando para cada peça cujo horário chegou. O FOR UPDATE serializa com o vetar
// (que só muda peça 'programada'): depois daqui, vetar responde 409.
export async function reivindicarPublicacoes(agora: Date): Promise<string[]> {
  const falhas: string[] = [];
  const pegas = await comTransacao(async (c) => {
    const r = await c.query<CandidataPublicacao & { id: string }>(
      `SELECT pc.id, c.modo, c.ativa, c.token_estado, c.plataforma, c.tiktok_estado, pc.formato, o.pulada, coalesce(pc.publicar_em, o.horario) AS alvo
         FROM peca pc
         JOIN ocorrencia o ON o.id = pc.ocorrencia_id
         JOIN slot s ON s.id = o.slot_id
         JOIN conta c ON c.id = s.conta_id
        WHERE pc.estado = 'programada' AND NOT pc.conferir_a_mao AND coalesce(pc.publicar_em, o.horario) <= $1
        ORDER BY alvo
        FOR UPDATE OF pc SKIP LOCKED`,
      [agora],
    );
    const ids: string[] = [];
    for (const l of r.rows) {
      const motivo = motivoParaNaoPublicar(l, agora);
      if (motivo) {
        await falharNaTransacao(c, l.id, motivo.texto, { nivel: motivo.nivel });
        falhas.push(l.id);
        continue;
      }
      await c.query(
        `UPDATE peca SET estado = 'publicando', publicando_ate = $2::timestamptz + make_interval(mins => $3::int),
                publicacao_iniciada_em = $2, publicar_tentativas = 0, ig_container_id = NULL, erro = NULL, atualizado_em = now()
          WHERE id = $1`,
        [l.id, agora, LEASE_PUBLICACAO_MIN],
      );
      // Destino TikTok da mesma peça: só reel, só conta com TikTok conectado. Independe do resultado do Instagram.
      // Linha 'falhou' (falha simples, nada saiu) reabre; 'conferir_a_mao' só sai pela ação "conferido".
      await c.query(
        `INSERT INTO publicacao_tiktok (peca_id, conta_id)
         SELECT pc.id, s.conta_id
           FROM peca pc JOIN ocorrencia o ON o.id = pc.ocorrencia_id JOIN slot s ON s.id = o.slot_id JOIN conta ct ON ct.id = s.conta_id
          WHERE pc.id = $1 AND pc.formato = 'reel' AND ct.tiktok_estado = 'ok'
         ON CONFLICT (peca_id) DO UPDATE
            SET estado = 'pendente', erro = NULL, publish_id = NULL, lease_ate = NULL, atualizado_em = now()
          WHERE publicacao_tiktok.estado = 'falhou'`,
        [l.id],
      );
      // Destino YouTube da mesma peça: só reel, só conta com YouTube conectado. Independe do Instagram e do TikTok.
      // Linha 'falhou' só existe quando nenhuma sessão foi aberta (nada saiu), então reabrir é seguro.
      await c.query(
        `INSERT INTO publicacao_youtube (peca_id, conta_id)
         SELECT pc.id, s.conta_id
           FROM peca pc JOIN ocorrencia o ON o.id = pc.ocorrencia_id JOIN slot s ON s.id = o.slot_id JOIN conta ct ON ct.id = s.conta_id
          WHERE pc.id = $1 AND pc.formato = 'reel' AND ct.youtube_estado = 'ok'
         ON CONFLICT (peca_id) DO UPDATE
            SET estado = 'pendente', erro = NULL, session_url = NULL, video_id = NULL, tentativas = 0, lease_ate = NULL, atualizado_em = now()
          WHERE publicacao_youtube.estado = 'falhou' AND publicacao_youtube.session_url IS NULL`,
        [l.id],
      );
      // Conta só de TikTok não passa pelo publicador do Instagram: quem fecha a peça é o envio ao TikTok.
      if (l.plataforma !== "tiktok") ids.push(l.id);
    }
    return ids;
  });
  for (const id of falhas) await revogarLinks(id);
  return pegas;
}
