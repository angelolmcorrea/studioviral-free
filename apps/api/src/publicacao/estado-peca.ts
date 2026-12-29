import type pg from "pg";
import { comTransacao } from "../db/pool.js";
import { registrarEvento, type Nivel } from "../db/eventos.js";
import { revogarLinks } from "./midia-publica.js";

export interface OpcoesFalha { conferir?: boolean; nivel?: Nivel }

// Estado e evento na mesma transação. Só sai de 'programada' ou 'publicando' (nunca desfaz 'publicada').
// Devolve se mudou a peça. Sem cerca de posse: quem chama pode ser uma execução antiga.
// conferir_a_mao também liga se já houve tentativa de media_publish (publicar_tentativas > 0): a reivindicação
// zera o contador e publicarContainer o incrementa numa escrita com cerca antes de chamar a Meta; a trava da
// linha ordena as duas escritas, então uma falha (de qualquer execução) depois de uma tentativa nunca sai
// como falha simples, que o "publicar agora" republicaria com outro contêiner.
export async function falharNaTransacao(c: pg.PoolClient, id: string, motivo: string, o: OpcoesFalha = {}): Promise<boolean> {
  const r = await c.query<{ conta_id: string; chave: string }>(
    `UPDATE peca pc SET estado = 'falhou', erro = left($2, 2000), conferir_a_mao = ($3 OR pc.publicar_tentativas > 0),
            publicando_ate = NULL, atualizado_em = now()
       FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
      WHERE o.id = pc.ocorrencia_id AND pc.id = $1 AND pc.estado IN ('programada', 'publicando')
      RETURNING s.conta_id, s.chave`,
    [id, motivo, o.conferir ?? false],
  );
  const l = r.rows[0];
  if (!l) return false;
  await registrarEvento(
    { nivel: o.nivel ?? "erro", tipo: "publicacao_falhou", contaId: l.conta_id, pecaId: id, mensagem: `Publicação de ${l.chave} falhou: ${motivo}` },
    c,
  );
  return true;
}

// "pendente" quando a peça já tinha saído de 'programada'/'publicando' por outro caminho: aí não revoga os
// links, que podem ser os que a Meta está baixando para a execução que de fato é dona da peça.
export async function falharPublicacao(id: string, motivo: string, o: OpcoesFalha = {}): Promise<"falhou" | "pendente"> {
  const mudou = await comTransacao((c) => falharNaTransacao(c, id, motivo, o));
  if (!mudou) return "pendente";
  await revogarLinks(id);
  return "falhou";
}
