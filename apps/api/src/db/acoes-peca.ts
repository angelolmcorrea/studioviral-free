import { rm } from "node:fs/promises";
import { comTransacao } from "./pool.js";
import { registrarEvento } from "./eventos.js";
import type { Modo } from "./contas.js";
import { dirPeca } from "../fila/deposito.js";
import { erroHttp } from "../lib/erros.js";
import { formatarSP } from "../lib/datas.js";
import {
  GERAR_DE_NOVO_FOLGA_MIN, GERAR_DE_NOVO_MIN, GERAR_DE_NOVO_MIN_ENSAIO, PRIORIDADE_ENSAIO, PRIORIDADE_NORMAL,
} from "../relogio/regras.js";

// Volta a peça para 'programada' com horário próprio; o relógio publica quando `quando` chegar.
async function voltarParaProgramada(id: string, quando: Date, rotulo: string): Promise<void> {
  await comTransacao(async (c) => {
    const r = await c.query<{
      estado: string; ig_media_id: string | null; conferir_a_mao: boolean; modo: Modo; ativa: boolean;
      token_estado: string; plataforma: string; conta_id: string; chave: string;
    }>(
      `SELECT pc.estado, pc.ig_media_id, pc.conferir_a_mao, c.modo, c.ativa, c.token_estado, c.plataforma, c.id AS conta_id, s.chave
         FROM peca pc JOIN ocorrencia o ON o.id = pc.ocorrencia_id
         JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
        WHERE pc.id = $1
        FOR UPDATE OF pc`,
      [id],
    );
    const p = r.rows[0];
    if (!p) throw erroHttp(404, "peça não encontrada");
    if (!["ensaio", "programada", "vetada", "falhou"].includes(p.estado) || p.ig_media_id) {
      throw erroHttp(409, `peça ${p.estado} não pode ser publicada por aqui`);
    }
    if (p.conferir_a_mao) throw erroHttp(409, "não deu para saber se esta peça saiu: confira no Instagram antes");
    if (!p.ativa || (p.modo !== "direto" && p.modo !== "veto")) {
      throw erroHttp(409, `a conta está ${p.ativa ? `em modo ${p.modo}` : "inativa"} e não publica`);
    }
    // Conta TikTok não usa token da Meta; o estado do TikTok é conferido na reivindicação (peça falha com o motivo).
    if (p.plataforma !== "tiktok" && p.token_estado !== "ok") throw erroHttp(409, `o token do Instagram está ${p.token_estado}`);
    await c.query(
      `UPDATE peca SET estado = 'programada', publicar_em = $2, erro = NULL, ig_container_id = NULL, publicar_tentativas = 0,
              publicacao_iniciada_em = NULL, publicando_ate = NULL, atualizado_em = now()
        WHERE id = $1`,
      [id, quando],
    );
    await registrarEvento({ nivel: "info", tipo: "peca_reprogramada", contaId: p.conta_id, pecaId: id, mensagem: `${p.chave}: ${rotulo}` }, c);
  });
}

// A pessoa olhou o Instagram e disse se o post saiu. Só vale para peça que pede conferência e não está sendo publicada.
export async function marcarConferido(id: string, saiu: boolean, permalink: string | undefined, agora: Date): Promise<void> {
  await comTransacao(async (c) => {
    const r = await c.query<{ estado: string; conferir_a_mao: boolean; conta_id: string; chave: string }>(
      `SELECT pc.estado, pc.conferir_a_mao, c.id AS conta_id, s.chave
         FROM peca pc JOIN ocorrencia o ON o.id = pc.ocorrencia_id
         JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
        WHERE pc.id = $1
        FOR UPDATE OF pc`,
      [id],
    );
    const p = r.rows[0];
    if (!p) throw erroHttp(404, "peça não encontrada");
    if (!p.conferir_a_mao) throw erroHttp(409, "esta peça não está marcada para conferir no Instagram");
    if (p.estado === "publicando") throw erroHttp(409, "a peça está sendo publicada agora");
    if (saiu) {
      await c.query(
        `UPDATE peca SET estado = 'publicada', conferir_a_mao = false, permalink = coalesce($2, permalink),
                publicada_em = coalesce(publicada_em, $3), erro = NULL, publicando_ate = NULL, atualizado_em = now()
          WHERE id = $1`,
        [id, permalink ?? null, agora],
      );
    } else {
      // Não saiu: o estado segue 'falhou'; sem a marca e sem o contêiner velho, publicar agora e gerar de novo voltam a valer.
      await c.query(
        `UPDATE peca SET conferir_a_mao = false, publicar_tentativas = 0, ig_container_id = NULL, atualizado_em = now()
          WHERE id = $1`,
        [id],
      );
    }
    await registrarEvento(
      { nivel: "info", tipo: "peca_conferida", contaId: p.conta_id, pecaId: id, mensagem: `${p.chave}: conferido no Instagram (${saiu ? "saiu" : "não saiu"})` },
      c,
    );
  });
}

export async function publicarAgora(id: string, agora: Date): Promise<void> {
  await voltarParaProgramada(id, agora, "publicar agora");
}

export async function reprogramarPeca(id: string, horario: Date, agora: Date): Promise<void> {
  if (horario.getTime() < agora.getTime() + 60_000) throw erroHttp(422, "o horário precisa estar pelo menos 1 min no futuro");
  await voltarParaProgramada(id, horario, `reprogramada para ${formatarSP(horario)}`);
}

// Descarta a peça (se houver) e cria um pedido de geração disponível agora.
export async function gerarDeNovo(ocorrenciaId: string, horario: Date | undefined, agora: Date): Promise<void> {
  const descartada = await comTransacao(async (c) => {
    const r = await c.query<{ modo: Modo; ativa: boolean; pulada: boolean; horario: Date; conta_id: string; chave: string }>(
      `SELECT c.modo, c.ativa, o.pulada, o.horario, c.id AS conta_id, s.chave
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
        WHERE o.id = $1
        FOR NO KEY UPDATE OF o`,
      [ocorrenciaId],
    );
    const o = r.rows[0];
    if (!o) throw erroHttp(404, "ocorrência não encontrada");
    if (!o.ativa || o.modo === "desligado") throw erroHttp(409, "a conta está desligada");
    if (o.pulada) throw erroHttp(409, "a ocorrência está pulada; reative antes");
    const vivos = await c.query<{ estado: string }>(
      "SELECT estado FROM pedido WHERE ocorrencia_id = $1 AND tipo = 'gerar_peca' AND estado <> 'cancelado' FOR UPDATE",
      [ocorrenciaId],
    );
    if (vivos.rows.some((p) => p.estado === "em_execucao")) throw erroHttp(409, "a peça está sendo gerada agora");
    if (vivos.rows.some((p) => p.estado === "pendente")) throw erroHttp(409, "já há um pedido de geração na fila");
    const pc = await c.query<{ id: string; estado: string; ig_media_id: string | null; conferir_a_mao: boolean; importado: boolean }>(
      "SELECT id, estado, ig_media_id, conferir_a_mao, coalesce((post->>'importado')::boolean, false) AS importado FROM peca WHERE ocorrencia_id = $1 FOR UPDATE",
      [ocorrenciaId],
    );
    const peca = pc.rows[0];
    if (peca) {
      if (peca.estado === "publicada" || peca.ig_media_id) throw erroHttp(409, "a peça já foi publicada");
      if (peca.estado === "publicando") throw erroHttp(409, "a peça está sendo publicada agora");
      if (peca.conferir_a_mao) throw erroHttp(409, "a publicação desta peça precisa ser conferida no Instagram antes");
      if (peca.importado) throw erroHttp(409, "vídeo importado não se gera de novo: use publicar agora ou importe outro");
    }
    const ensaio = o.modo === "ensaio";
    const h = horario ?? o.horario;
    const minimo = ensaio ? GERAR_DE_NOVO_MIN_ENSAIO : GERAR_DE_NOVO_MIN;
    if (h.getTime() < agora.getTime() + minimo * 60_000) throw erroHttp(422, `horário perto demais: gerar de novo precisa de ${minimo} min`);
    if (horario) await c.query("UPDATE ocorrencia SET horario = $2 WHERE id = $1", [ocorrenciaId, horario]);
    if (peca) await c.query("DELETE FROM peca WHERE id = $1", [peca.id]); // mídia e links caem em cascata
    await c.query(
      "UPDATE pedido SET estado = 'cancelado', atualizado_em = now() WHERE ocorrencia_id = $1 AND estado IN ('falhou', 'concluido')",
      [ocorrenciaId],
    );
    const prazo = ensaio ? h : new Date(h.getTime() - GERAR_DE_NOVO_FOLGA_MIN * 60_000);
    await c.query(
      "INSERT INTO pedido (tipo, ocorrencia_id, prioridade, disponivel_em, prazo_limite) VALUES ('gerar_peca', $1, $2, $3, $4)",
      [ocorrenciaId, ensaio ? PRIORIDADE_ENSAIO : PRIORIDADE_NORMAL, agora, prazo],
    );
    await registrarEvento(
      { nivel: "info", tipo: "gerar_de_novo", contaId: o.conta_id, mensagem: `${o.chave} (${formatarSP(h)}): gerar de novo${peca ? "; a peça anterior foi descartada" : ""}` },
      c,
    );
    return peca?.id ?? null;
  });
  if (descartada) await rm(dirPeca(descartada), { recursive: true, force: true }).catch(() => undefined);
}

// Descarta a ocorrência: apaga a peça (e a mídia), cancela os pedidos e a tira do cronograma (marca `descartada_em`
// e `pulada`; a linha fica porque a materialização da grade a recriaria como vaga). Peça publicada, em publicação ou a conferir no
// Instagram não se descarta, e pedido em execução também não (o worker está com ele).
export async function descartarOcorrencia(ocorrenciaId: string): Promise<void> {
  const apagada = await comTransacao(async (c) => {
    const r = await c.query<{ pulada: boolean; descartada: boolean; conta_id: string; chave: string }>(
      `SELECT o.pulada, o.descartada_em IS NOT NULL AS descartada, c.id AS conta_id, s.chave
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
        WHERE o.id = $1
        FOR NO KEY UPDATE OF o`,
      [ocorrenciaId],
    );
    const o = r.rows[0];
    if (!o) throw erroHttp(404, "ocorrência não encontrada");
    if (o.descartada) throw erroHttp(409, "a ocorrência já foi descartada");
    const vivos = await c.query<{ estado: string }>(
      "SELECT estado FROM pedido WHERE ocorrencia_id = $1 AND tipo = 'gerar_peca' AND estado <> 'cancelado' FOR UPDATE",
      [ocorrenciaId],
    );
    if (vivos.rows.some((p) => p.estado === "em_execucao")) throw erroHttp(409, "a peça está sendo gerada agora");
    const pc = await c.query<{ id: string; estado: string; ig_media_id: string | null; conferir_a_mao: boolean; importado: boolean }>(
      "SELECT id, estado, ig_media_id, conferir_a_mao, coalesce((post->>'importado')::boolean, false) AS importado FROM peca WHERE ocorrencia_id = $1 FOR UPDATE",
      [ocorrenciaId],
    );
    const peca = pc.rows[0];
    if (peca) {
      if (peca.estado === "publicada" || peca.ig_media_id) throw erroHttp(409, "a peça já foi publicada; não dá para descartar");
      if (peca.estado === "publicando") throw erroHttp(409, "a peça está sendo publicada agora");
      if (peca.conferir_a_mao) throw erroHttp(409, "a publicação desta peça precisa ser conferida no Instagram antes");
      if (peca.importado) throw erroHttp(409, "vídeo importado não se gera de novo: use publicar agora ou importe outro");
    }
    if (peca) await c.query("DELETE FROM peca WHERE id = $1", [peca.id]); // mídia e links caem em cascata
    await c.query(
      "UPDATE pedido SET estado = 'cancelado', atualizado_em = now() WHERE ocorrencia_id = $1 AND estado IN ('pendente', 'falhou', 'concluido')",
      [ocorrenciaId],
    );
    await c.query("UPDATE ocorrencia SET pulada = true, descartada_em = now() WHERE id = $1", [ocorrenciaId]);
    await registrarEvento(
      { nivel: "info", tipo: "ocorrencia_descartada", contaId: o.conta_id, mensagem: `${o.chave}: descartada${peca ? "; a peça foi apagada" : ""}` },
      c,
    );
    return peca?.id ?? null;
  });
  if (apagada) await rm(dirPeca(apagada), { recursive: true, force: true }).catch(() => undefined);
}
