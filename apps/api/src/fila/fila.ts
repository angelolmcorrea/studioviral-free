import { limparStaging, limparStagingTentativa } from "./deposito.js";
import { comTransacao, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import type { Formato, Modo } from "../db/contas.js";
import { formatarSP } from "../lib/datas.js";
import { LEASE_MIN } from "../relogio/regras.js";
import { perfilParaWorker, type PerfilWorker } from "../db/perfil.js";
import { conferirExigencias, resolverDesign, type Motor, type CoresDesign, type FontesDesign, type ExigenciaDesign } from "../db/designs.js";

export interface PedidoParaWorker {
  id: string;
  tipo: "gerar_peca";
  tentativa: number;
  leaseAte: string;
  prazoLimite: string;
  conta: { id: string; nome: string; handle: string; modo: Modo };
  slot: { chave: string; formato: Formato; pilar: string };
  ocorrencia: { id: string; data: string; horario: string };
  briefing: string | null;
  design: { id: string; nome: string; motor: Motor; instrucoesMd: string; cores: CoresDesign; fontes: FontesDesign; exige: ExigenciaDesign[]; aviso: string | null };
  perfil: PerfilWorker;
}

interface LinhaPega {
  id: string; tipo: "gerar_peca"; tentativas: number; lease_ate: Date; prazo_limite: Date;
  conta_id: string; conta_nome: string; handle: string; modo: Modo;
  chave: string; formato: Formato; pilar: string;
  ocorrencia_id: string; data: string; horario: Date; briefing: string | null;
}

// Maior prioridade primeiro; empate pelo mais antigo. SKIP LOCKED: dois workers nunca pegam o mesmo.
export async function pegarPedido(agora: Date): Promise<PedidoParaWorker | null> {
  const r = await pool.query<LinhaPega>(
    `WITH proximo AS (
       SELECT id FROM pedido
        WHERE estado = 'pendente' AND disponivel_em <= $1 AND prazo_limite > $1
          AND NOT EXISTS (SELECT 1 FROM ocorrencia oc WHERE oc.id = pedido.ocorrencia_id AND oc.pulada)
        ORDER BY prioridade DESC, disponivel_em, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
     ), pego AS (
       UPDATE pedido p
          SET estado = 'em_execucao', tentativas = p.tentativas + 1,
              lease_ate = $1::timestamptz + make_interval(mins => $2::int), atualizado_em = now()
         FROM proximo WHERE p.id = proximo.id
       RETURNING p.id, p.tipo, p.tentativas, p.lease_ate, p.prazo_limite, p.ocorrencia_id
     )
     SELECT pego.id, pego.tipo, pego.tentativas, pego.lease_ate, pego.prazo_limite,
            c.id AS conta_id, c.nome AS conta_nome, c.handle, c.modo,
            s.chave, s.formato, s.pilar,
            o.id AS ocorrencia_id, to_char(o.data_original, 'YYYY-MM-DD') AS data, o.horario, o.briefing
       FROM pego
       JOIN ocorrencia o ON o.id = pego.ocorrencia_id
       JOIN slot s ON s.id = o.slot_id
       JOIN conta c ON c.id = s.conta_id`,
    [agora, LEASE_MIN],
  );
  const l = r.rows[0];
  if (!l) return null;
  let resolvido;
  try {
    resolvido = await resolverDesign(pool, l.ocorrencia_id);
  } catch (e) {
    // Só "sem padrão / não encontrado" (404) é falha definitiva; erro de banco ou bug sobe (o lease do pedido expira e ele volta).
    if ((e as { statusCode?: number }).statusCode !== 404) throw e;
    // Conta sem padrão para o formato: o pedido já foi pego (tentativa contada); falha definitiva e visível.
    await falharPedido(l.id, l.tentativas, `sem design: ${(e as Error).message}`, true, agora);
    return null;
  }
  const { design, aviso } = resolvido;
  try {
    await conferirExigencias(pool, l.conta_id, design);
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode !== 422) throw e;
    await falharPedido(l.id, l.tentativas, (e as Error).message, true, agora);
    return null;
  }
  await pool.query("UPDATE pedido SET design_id = $2, design_aviso = $3 WHERE id = $1", [l.id, design.id, aviso]);
  const perfil = await perfilParaWorker(pool, l.conta_id);
  return {
    id: l.id,
    tipo: l.tipo,
    tentativa: l.tentativas,
    leaseAte: l.lease_ate.toISOString(),
    prazoLimite: l.prazo_limite.toISOString(),
    conta: { id: l.conta_id, nome: l.conta_nome, handle: l.handle, modo: l.modo },
    slot: { chave: l.chave, formato: l.formato, pilar: l.pilar },
    ocorrencia: { id: l.ocorrencia_id, data: l.data, horario: l.horario.toISOString() },
    briefing: l.briefing,
    design: { id: design.id, nome: design.nome, motor: design.motor, instrucoesMd: design.instrucoesMd, cores: design.cores, fontes: design.fontes, exige: design.exige, aviso },
    perfil,
  };
}

export async function renovarLease(id: string, tentativa: number, agora: Date): Promise<Date | null> {
  const r = await pool.query<{ lease_ate: Date }>(
    `UPDATE pedido SET lease_ate = $2::timestamptz + make_interval(mins => $3::int), atualizado_em = now()
      WHERE id = $1 AND estado = 'em_execucao' AND tentativas = $4 RETURNING lease_ate`,
    [id, agora, LEASE_MIN, tentativa],
  );
  return r.rows[0]?.lease_ate ?? null;
}

// definitivo = não adianta tentar de novo (ex.: limite de uso no ensaio).
export async function falharPedido(
  id: string, tentativa: number, erro: string, definitivo: boolean, agora: Date,
): Promise<"pendente" | "falhou" | null> {
  // UPDATE e evento na mesma transação: se o processo morrer no meio, a falha não se perde calada.
  const novo = await comTransacao(async (c) => {
    const r = await c.query<{ estado: "pendente" | "falhou"; conta_id: string; chave: string; horario: Date }>(
      `UPDATE pedido p
          SET estado = CASE WHEN NOT $3::boolean AND p.tentativas < p.max_tentativas AND p.prazo_limite > $4
                            THEN 'pendente' ELSE 'falhou' END,
              erro = left($2, 2000), lease_ate = NULL, atualizado_em = now()
         FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
        WHERE o.id = p.ocorrencia_id AND p.id = $1 AND p.estado = 'em_execucao' AND p.tentativas = $5
        RETURNING p.estado, s.conta_id, s.chave, o.horario`,
      [id, erro, definitivo, agora, tentativa],
    );
    const l = r.rows[0];
    if (!l) return null;
    const falhou = l.estado === "falhou";
    await registrarEvento(
      {
        nivel: falhou ? "erro" : "aviso",
        tipo: falhou ? "geracao_falhou" : "geracao_retentativa",
        contaId: l.conta_id,
        pedidoId: id,
        mensagem: `Geração de ${l.chave} (${formatarSP(l.horario)}) ${falhou ? "falhou" : "vai tentar de novo"}: ${erro}`,
      },
      c,
    );
    return l.estado;
  });
  if (novo === "falhou") await limparStaging(id);
  else if (novo) await limparStagingTentativa(id, tentativa);
  return novo;
}

export async function registrarSinal(versao: string | null, agora: Date): Promise<void> {
  await pool.query(
    `INSERT INTO worker_sinal (id, visto_em, versao) VALUES (1, $1, $2)
     ON CONFLICT (id) DO UPDATE SET visto_em = EXCLUDED.visto_em, versao = EXCLUDED.versao, desativado_em = NULL`,
    [agora, versao],
  );
}

// O PC avisa que o worker foi desativado de propósito (bandeja). Sem sinal anterior não há linha: nada a marcar.
export async function registrarDesativado(agora: Date): Promise<void> {
  await pool.query("UPDATE worker_sinal SET desativado_em = $1 WHERE id = 1", [agora]);
}
