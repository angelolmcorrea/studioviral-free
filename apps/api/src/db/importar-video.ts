import { randomUUID } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { comTransacao, ehViolacaoUnica, pool } from "./pool.js";
import { registrarEvento } from "./eventos.js";
import { AVULSO_MAX_DIAS, AVULSO_MAX_POR_DIA } from "./avulsos.js";
import { dirPeca, type VideoImportado } from "../fila/deposito.js";
import { erroHttp } from "../lib/erros.js";
import { formatarSP } from "../lib/datas.js";
import type { Modo } from "./contas.js";

export interface DadosImportacao {
  contaId: string;
  titulo: string; // já aparado, 1 a 200 caracteres
  legenda: string; // já aparada, 1 a 2200 caracteres
  horario: Date | null; // null = fica esperando o "publicar agora"
  chave: string; // idempotência, 8 a 64 caracteres
  arquivo: VideoImportado;
}

export interface ResultadoImportacao {
  pecaId: string;
  ocorrenciaId: string;
  repetido: boolean;
}

const MIN_A_FRENTE_MS = 60_000;

// Cria a peça pronta a partir de um MP4 já no staging. A mídia só muda de pasta no último passo antes do COMMIT.
// Quem chama apaga o staging se vier `repetido` ou erro.
export async function importarVideo(d: DadosImportacao, agora: Date): Promise<ResultadoImportacao> {
  try {
    return await importarTx(d, agora);
  } catch (e) {
    // Corrida: outra requisição com a mesma chave gravou entre o SELECT e o INSERT.
    if (ehViolacaoUnica(e) && (e as { constraint?: string }).constraint === "ux_ocorrencia_idempotencia") {
      const r = await pool.query<{ ocorrencia_id: string; peca_id: string }>(
        "SELECT o.id AS ocorrencia_id, pc.id AS peca_id FROM ocorrencia o JOIN peca pc ON pc.ocorrencia_id = o.id WHERE o.chave_idempotencia = $1",
        [d.chave],
      );
      if (r.rows[0]) return { ocorrenciaId: r.rows[0].ocorrencia_id, pecaId: r.rows[0].peca_id, repetido: true };
    }
    throw e;
  }
}

async function importarTx(d: DadosImportacao, agora: Date): Promise<ResultadoImportacao> {
  let movida: { pecaId: string } | null = null;
  try {
    return await comTransacao(async (c) => {
      const antigo = await c.query<{ ocorrencia_id: string; peca_id: string | null }>(
        `SELECT o.id AS ocorrencia_id, pc.id AS peca_id FROM ocorrencia o LEFT JOIN peca pc ON pc.ocorrencia_id = o.id
          WHERE o.chave_idempotencia = $1`,
        [d.chave],
      );
      if (antigo.rows[0]?.peca_id) return { ocorrenciaId: antigo.rows[0].ocorrencia_id, pecaId: antigo.rows[0].peca_id, repetido: true };

      const ct = await c.query<{ modo: Modo; ativa: boolean; plataforma: string; ig_user_id: string | null }>(
        "SELECT modo, ativa, plataforma, ig_user_id FROM conta WHERE id = $1 FOR SHARE", [d.contaId],
      );
      const conta = ct.rows[0];
      if (!conta) throw erroHttp(404, "conta não encontrada");
      // Conta do Instagram publica pelo mesmo caminho do reel gerado (dirPeca/1.mp4 + link público para a Meta).
      if (conta.plataforma !== "tiktok" && !conta.ig_user_id) throw erroHttp(422, "a conta não tem o ID do Instagram configurado");
      if (!conta.ativa || conta.modo === "desligado") throw erroHttp(409, "a conta está desligada");
      if (conta.modo === "ensaio") throw erroHttp(409, "a conta está em ensaio e não publica: ponha em direto ou veto para importar");

      const quando = d.horario ?? new Date(agora.getTime() + AVULSO_MAX_DIAS * 86_400_000);
      if (d.horario) {
        if (d.horario.getTime() < agora.getTime() + MIN_A_FRENTE_MS) throw erroHttp(422, "o horário precisa estar pelo menos 1 min no futuro");
        if (d.horario.getTime() > agora.getTime() + AVULSO_MAX_DIAS * 86_400_000) throw erroHttp(422, `horário longe demais (máximo ${AVULSO_MAX_DIAS} dias)`);
      }

      const hoje = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
          WHERE s.avulso AND s.conta_id = $1 AND o.criado_em > $2::timestamptz - interval '24 hours'`,
        [d.contaId, agora],
      );
      if (hoje.rows[0]!.n >= AVULSO_MAX_POR_DIA) throw erroHttp(429, `limite de ${AVULSO_MAX_POR_DIA} peças avulsas por conta em 24 h`);

      const chaveSlot = `avulsa-${randomUUID().slice(0, 8)}`;
      const s = await c.query<{ id: string }>(
        `INSERT INTO slot (conta_id, chave, dia_semana, hora, formato, pilar, ativo, avulso)
         VALUES ($1, $2,
                 extract(dow FROM ($3::timestamptz AT TIME ZONE 'America/Sao_Paulo'))::smallint,
                 ($3::timestamptz AT TIME ZONE 'America/Sao_Paulo')::time,
                 'reel', 'avulso', false, true)
         RETURNING id`,
        [d.contaId, chaveSlot, quando],
      );
      const o = await c.query<{ id: string }>(
        `INSERT INTO ocorrencia (slot_id, data_original, horario, briefing, chave_idempotencia)
         VALUES ($1, ($2::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date, $2, $3, $4) RETURNING id`,
        [s.rows[0]!.id, quando, d.titulo, d.chave],
      );
      const ocorrenciaId = o.rows[0]!.id;
      const p = await c.query<{ id: string }>(
        `INSERT INTO peca (ocorrencia_id, estado, titulo, legenda, post, formato)
         VALUES ($1, 'programada', $2, $3, $4, 'reel') RETURNING id`,
        [ocorrenciaId, d.titulo, d.legenda, JSON.stringify({ importado: true })],
      );
      const pecaId = p.rows[0]!.id;
      await c.query("INSERT INTO midia (peca_id, ordem, tipo, bytes, sha256) VALUES ($1, 1, 'mp4', $2, $3)", [pecaId, d.arquivo.bytes, d.arquivo.sha256]);
      await registrarEvento(
        {
          nivel: "info", tipo: "video_importado", contaId: d.contaId, pecaId,
          mensagem: `${chaveSlot}: vídeo importado (${d.titulo})${d.horario ? ` para ${formatarSP(d.horario)}` : "; espera o publicar agora"}`,
        },
        c,
      );
      // Último passo antes do COMMIT: se o rename falha, a transação desfaz tudo e o MP4 fica no staging.
      await mkdir(path.join(config.mediaDir, "pecas"), { recursive: true });
      await rename(d.arquivo.dir, dirPeca(pecaId));
      movida = { pecaId };
      return { ocorrenciaId, pecaId, repetido: false };
    });
  } catch (e) {
    // Erro depois do rename (o COMMIT pode ter sido aplicado): só devolve a pasta se a peça NÃO existe no banco.
    const m = movida as { pecaId: string } | null;
    if (m) {
      const existe = await pool.query("SELECT 1 FROM peca WHERE id = $1", [m.pecaId]).then((r) => (r.rowCount ?? 0) > 0, () => true);
      if (!existe) await rename(dirPeca(m.pecaId), d.arquivo.dir).catch(() => undefined);
    }
    throw e;
  }
}

// Apaga o staging de uma importação que não virou peça (repetida ou recusada).
export async function descartarStagingImportado(arquivo: VideoImportado): Promise<void> {
  await rm(arquivo.dir, { recursive: true, force: true }).catch(() => undefined);
}
