import { comTransacao, pool } from "./pool.js";
import { registrarEvento, listarEventos, type Evento } from "./eventos.js";
import type { Formato, Modo } from "./contas.js";
import { estadoDaOcorrencia, type EstadoOcorrencia } from "../painel/estado.js";
import { erroHttp } from "../lib/erros.js";
import { exigirFormatoGeravel } from "./designs.js";
import { formatarSP } from "../lib/datas.js";
import { PRAZO_ANTES_MIN, RELOGIO_PARADO_APOS_MS, WORKER_OFFLINE_APOS_MS } from "../relogio/regras.js";
import type { TipoMidia } from "../fila/deposito.js";

export interface ItemCronograma {
  id: string;
  conta: { id: string; nome: string; cor: string };
  slot: { chave: string; formato: Formato; pilar: string; hora: string };
  dataOriginal: string;
  horario: string;
  estado: EstadoOcorrencia;
  pecaId: string | null;
  titulo: string | null;
  erro: string | null;
  conferirAMao: boolean;
  avulsa: boolean;
  briefing: string | null;
  permalink: string | null;
  designId: string | null; // escolha da própria ocorrência
  designSlotId: string | null; // escolha do slot (vale quando a ocorrência não escolheu)
}

interface LinhaCronograma {
  id: string; data_original: string; horario: Date; pulada: boolean;
  chave: string; formato: Formato; pilar: string; hora: string; conta_id: string; conta_nome: string; cor: string;
  peca_id: string | null; peca_estado: string | null; titulo: string | null; peca_erro: string | null;
  horario_efetivo: Date; pedido_estado: string | null; pedido_erro: string | null; conferir_a_mao: boolean; avulsa: boolean;
  briefing: string | null; permalink: string | null; design_id: string | null; design_slot_id: string | null;
}

// de/ate: datas de São Paulo (YYYY-MM-DD), ate inclusive.
export async function cronograma(de: string, ate: string, contaId: string | null, agora: Date): Promise<ItemCronograma[]> {
  const r = await pool.query<LinhaCronograma>(
    `SELECT o.id, to_char(o.data_original, 'YYYY-MM-DD') AS data_original, o.horario, o.pulada,
            s.chave, s.formato, s.pilar, to_char(s.hora, 'HH24:MI') AS hora, c.id AS conta_id, c.nome AS conta_nome, c.cor,
            s.avulso AS avulsa, o.briefing, pc.permalink, o.design_id, s.design_id AS design_slot_id,
            pc.id AS peca_id, pc.estado AS peca_estado, pc.titulo, pc.erro AS peca_erro,
            pd.estado AS pedido_estado, pd.erro AS pedido_erro, coalesce(pc.conferir_a_mao, false) AS conferir_a_mao,
            coalesce(pc.publicar_em, o.horario) AS horario_efetivo
       FROM ocorrencia o
       JOIN slot s ON s.id = o.slot_id
       JOIN conta c ON c.id = s.conta_id
       LEFT JOIN peca pc ON pc.ocorrencia_id = o.id
       LEFT JOIN LATERAL (
         SELECT estado, erro FROM pedido
          WHERE ocorrencia_id = o.id AND tipo = 'gerar_peca' AND estado <> 'cancelado'
          ORDER BY criado_em DESC LIMIT 1
       ) pd ON true
      WHERE o.descartada_em IS NULL
        AND coalesce(pc.publicar_em, o.horario) >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
        AND coalesce(pc.publicar_em, o.horario) < (($2::date) + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'
        AND ($3::text IS NULL OR c.id = $3)
        AND (pc.id IS NOT NULL OR pd.estado IN ('pendente', 'em_execucao', 'concluido') OR ((s.ativo OR s.avulso) AND c.ativa AND c.modo <> 'desligado'))
      ORDER BY coalesce(pc.publicar_em, o.horario), c.id`,
    [de, ate, contaId],
  );
  return r.rows.map((l) => {
    const estado = estadoDaOcorrencia(
      { horario: l.horario, pulada: l.pulada, pecaEstado: l.peca_estado, pedidoEstado: l.pedido_estado },
      agora,
    );
    return {
      id: l.id,
      conta: { id: l.conta_id, nome: l.conta_nome, cor: l.cor },
      slot: { chave: l.chave, formato: l.formato, pilar: l.pilar, hora: l.hora },
      dataOriginal: l.data_original,
      horario: l.horario_efetivo.toISOString(),
      estado,
      pecaId: l.peca_id,
      titulo: l.titulo,
      erro: estado === "falhou" ? (l.peca_erro ?? l.pedido_erro) : null,
      conferirAMao: l.conferir_a_mao,
      avulsa: l.avulsa,
      briefing: l.briefing,
      permalink: l.permalink,
      designId: l.design_id,
      designSlotId: l.design_slot_id,
    };
  });
}

// briefing: texto (3 a 2000) grava o tema; null limpa (só a vaga da grade; a avulsa precisa de tema).
// formato: só a avulsa (o slot dela é de uso único); a grade troca de formato editando o slot.
export interface MudancaOcorrencia { horario?: Date; pulada?: boolean; briefing?: string | null; formato?: Formato }

export async function alterarOcorrencia(id: string, m: MudancaOcorrencia, agora: Date): Promise<void> {
  await comTransacao(async (c) => {
    const r = await c.query<{ modo: Modo; conta_id: string; chave: string; horario: Date; tem_peca: boolean; slot_id: string; avulso: boolean }>(
      `SELECT c.modo, c.id AS conta_id, s.chave, o.horario, s.id AS slot_id, s.avulso,
              EXISTS (SELECT 1 FROM peca pc WHERE pc.ocorrencia_id = o.id) AS tem_peca
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
        WHERE o.id = $1
        FOR NO KEY UPDATE OF o`,
      [id],
    );
    const o = r.rows[0];
    if (!o) throw erroHttp(404, "ocorrência não encontrada");
    if (o.tem_peca) throw erroHttp(409, "a ocorrência já tem peça; mexa na peça, não na vaga");
    // Trava o pedido vivo também: o worker não pega nem conclui enquanto esta transação decide.
    const vivo = await c.query<{ estado: string }>(
      "SELECT estado FROM pedido WHERE ocorrencia_id = $1 AND tipo = 'gerar_peca' AND estado <> 'cancelado' FOR UPDATE",
      [id],
    );
    if (vivo.rows.some((p) => p.estado === "em_execucao")) throw erroHttp(409, "a peça está sendo gerada agora");
    // Pedido concluído: a peça existe ou está sendo gravada agora.
    if (vivo.rows.some((p) => p.estado === "concluido")) throw erroHttp(409, "a ocorrência já tem peça; mexa na peça, não na vaga");
    const partes: string[] = [];
    // Precisa sobrar tempo para gerar: ensaio 30 min; quem publica, o prazo de geração + 15 min.
    const minimoMin = o.modo === "ensaio" ? 30 : PRAZO_ANTES_MIN + 15;
    const perto = (h: Date): boolean => h.getTime() < agora.getTime() + minimoMin * 60_000;
    // Reativar sem novo horário vale o mesmo teste, sobre o horário atual.
    if (m.pulada === false && !m.horario && perto(o.horario)) {
      throw erroHttp(422, "horário perto demais: não sobra tempo para gerar a peça");
    }
    if (m.horario) {
      if (perto(m.horario)) throw erroHttp(422, "horário perto demais: não sobra tempo para gerar a peça");
      await c.query("UPDATE ocorrencia SET horario = $2 WHERE id = $1", [id, m.horario]);
      partes.push(`movida para ${formatarSP(m.horario)}`);
    }
    if (m.pulada !== undefined) {
      await c.query("UPDATE ocorrencia SET pulada = $2 WHERE id = $1", [id, m.pulada]);
      partes.push(m.pulada ? "pulada" : "reativada");
    }
    if (m.briefing !== undefined) {
      if (m.briefing === null && o.avulso) throw erroHttp(422, "a peça avulsa precisa de tema");
      await c.query("UPDATE ocorrencia SET briefing = $2 WHERE id = $1", [id, m.briefing]);
      partes.push(m.briefing === null ? "tema removido" : "tema alterado");
    }
    if (m.formato !== undefined) {
      if (!o.avulso) throw erroHttp(422, "só a peça avulsa troca de formato; na grade, edite o slot");
      await exigirFormatoGeravel(c, o.conta_id, m.formato);
      await c.query("UPDATE slot SET formato = $2 WHERE id = $1", [o.slot_id, m.formato]);
      partes.push(`formato ${m.formato}`);
    }
    // Horário ou pulada novos: o pedido antigo morre e o relógio cria outro. Tema e formato valem no pedido
    // pendente (o worker lê da ocorrência e do slot ao pegar), então não o cancelam.
    if (m.horario !== undefined || m.pulada !== undefined) {
      await c.query(
        "UPDATE pedido SET estado = 'cancelado', atualizado_em = now() WHERE ocorrencia_id = $1 AND estado IN ('pendente', 'falhou')",
        [id],
      );
    }
    await registrarEvento({ nivel: "info", tipo: "ocorrencia_alterada", contaId: o.conta_id, mensagem: `${o.chave}: ${partes.join(", ")}` }, c);
  });
}

export interface DetalhePeca {
  id: string; estado: string; titulo: string | null; legenda: string | null; post: unknown;
  erro: string | null; permalink: string | null; publicadaEm: Date | null;
  publicarEm: Date | null; conferirAMao: boolean;
  ocorrencia: { id: string; horario: string; briefing: string | null };
  slot: { chave: string; formato: Formato; pilar: string };
  conta: { id: string; nome: string; cor: string };
  midias: { ordem: number; tipo: TipoMidia; bytes: number }[];
  design: { id: string; nome: string } | null;
}

export async function detalhePeca(id: string): Promise<DetalhePeca | null> {
  const r = await pool.query<{
    id: string; estado: string; titulo: string | null; legenda: string | null; post: unknown; erro: string | null;
    permalink: string | null; publicada_em: Date | null; publicar_em: Date | null; conferir_a_mao: boolean; ocorrencia_id: string; horario: Date; briefing: string | null;
    chave: string; formato: Formato; pilar: string; conta_id: string; conta_nome: string; cor: string;
    design_id: string | null; design_nome: string | null;
  }>(
    `SELECT pc.id, pc.estado, pc.titulo, pc.legenda, pc.post, pc.erro, pc.permalink, pc.publicada_em, pc.publicar_em, pc.conferir_a_mao,
            o.id AS ocorrencia_id, o.horario, o.briefing, s.chave, pc.formato, s.pilar,
            c.id AS conta_id, c.nome AS conta_nome, c.cor, d.id AS design_id, d.nome AS design_nome
       FROM peca pc JOIN ocorrencia o ON o.id = pc.ocorrencia_id
       JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
       LEFT JOIN design d ON d.id = pc.design_id
      WHERE pc.id = $1`,
    [id],
  );
  const l = r.rows[0];
  if (!l) return null;
  const m = await pool.query<{ ordem: number; tipo: TipoMidia; bytes: string }>(
    "SELECT ordem, tipo, bytes FROM midia WHERE peca_id = $1 ORDER BY ordem",
    [id],
  );
  return {
    id: l.id, estado: l.estado, titulo: l.titulo, legenda: l.legenda, post: l.post, erro: l.erro,
    permalink: l.permalink, publicadaEm: l.publicada_em, publicarEm: l.publicar_em, conferirAMao: l.conferir_a_mao,
    ocorrencia: { id: l.ocorrencia_id, horario: l.horario.toISOString(), briefing: l.briefing },
    slot: { chave: l.chave, formato: l.formato, pilar: l.pilar },
    conta: { id: l.conta_id, nome: l.conta_nome, cor: l.cor },
    midias: m.rows.map((x) => ({ ordem: x.ordem, tipo: x.tipo, bytes: Number(x.bytes) })),
    design: l.design_id && l.design_nome ? { id: l.design_id, nome: l.design_nome } : null,
  };
}

export async function tipoDaMidia(pecaId: string, ordem: number): Promise<TipoMidia | null> {
  const r = await pool.query<{ tipo: TipoMidia }>("SELECT tipo FROM midia WHERE peca_id = $1 AND ordem = $2", [pecaId, ordem]);
  return r.rows[0]?.tipo ?? null;
}

// Só peça programada pode ser vetada (ensaio não publica; publicada já saiu).
export async function vetarPeca(id: string): Promise<"vetada" | "nao_encontrada" | "estado_invalido"> {
  // Estado e evento na mesma transação.
  const vetou = await comTransacao(async (c) => {
    const r = await c.query<{ conta_id: string; titulo: string | null; chave: string }>(
      `UPDATE peca pc SET estado = 'vetada', atualizado_em = now()
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
        WHERE o.id = pc.ocorrencia_id AND pc.id = $1 AND pc.estado = 'programada'
        RETURNING s.conta_id, pc.titulo, s.chave`,
      [id],
    );
    const l = r.rows[0];
    if (l) {
      await registrarEvento({ nivel: "info", tipo: "peca_vetada", contaId: l.conta_id, pecaId: id, mensagem: `${l.chave}: peça vetada (${l.titulo ?? "sem título"})` }, c);
      return true;
    }
    return false;
  });
  if (vetou) return "vetada";
  const existe = await pool.query("SELECT 1 FROM peca WHERE id = $1", [id]);
  return (existe.rowCount ?? 0) > 0 ? "estado_invalido" : "nao_encontrada";
}

export interface Sistema {
  worker: { vistoEm: Date | null; versao: string | null; online: boolean; desativado: boolean };
  relogio: { ultimaVolta: Date | null; online: boolean; falhando: boolean; ultimoErro: string | null };
  pedidos: {
    id: string; estado: string; tentativas: number; erro: string | null; disponivelEm: Date; prazoLimite: Date;
    atualizadoEm: Date; chave: string; contaId: string; horario: Date;
  }[];
  eventos: Evento[];
}

export async function sistema(agora: Date): Promise<Sistema> {
  const w = await pool.query<{ visto_em: Date; versao: string | null; desativado_em: Date | null }>(
    "SELECT visto_em, versao, desativado_em FROM worker_sinal WHERE id = 1",
  );
  const vistoEm = w.rows[0]?.visto_em ?? null;
  const desativado = (w.rows[0]?.desativado_em ?? null) !== null; // o sinal seguinte do worker limpa a marca
  const rel = await pool.query<{ ultima_volta: Date | null; falhando: boolean; ultimo_erro: string | null }>(
    "SELECT ultima_volta, falhando, ultimo_erro FROM relogio_sinal WHERE id = 1",
  );
  const ultimaVolta = rel.rows[0]?.ultima_volta ?? null;
  const pedidos = await pool.query<Sistema["pedidos"][number]>(
    `SELECT p.id, p.estado, p.tentativas, p.erro, p.disponivel_em AS "disponivelEm", p.prazo_limite AS "prazoLimite",
            p.atualizado_em AS "atualizadoEm", s.chave, s.conta_id AS "contaId", o.horario
       FROM pedido p JOIN ocorrencia o ON o.id = p.ocorrencia_id JOIN slot s ON s.id = o.slot_id
      ORDER BY p.atualizado_em DESC LIMIT 50`,
  );
  return {
    worker: {
      vistoEm,
      versao: w.rows[0]?.versao ?? null,
      online: !desativado && vistoEm !== null && agora.getTime() - vistoEm.getTime() < WORKER_OFFLINE_APOS_MS,
      desativado,
    },
    relogio: {
      ultimaVolta,
      online: ultimaVolta !== null && agora.getTime() - ultimaVolta.getTime() < RELOGIO_PARADO_APOS_MS,
      falhando: rel.rows[0]?.falhando ?? false,
      ultimoErro: rel.rows[0]?.ultimo_erro ?? null,
    },
    pedidos: pedidos.rows,
    eventos: await listarEventos(100),
  };
}
