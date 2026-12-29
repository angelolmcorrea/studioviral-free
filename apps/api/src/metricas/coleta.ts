import { pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import { ErroIg } from "../instagram/cliente.js";
import { diaSP, horaSP, inicioDoDiaSP, lerDataIg, somarDias } from "../lib/datas.js";
import type { DepsPublicacao } from "../publicacao/deps.js";
import { marcarTokenInvalido } from "../publicacao/token.js";
import {
  METRICAS_AVISO_HORAS, METRICAS_CONTA_DIAS, METRICAS_CONTA_HORA_SP, METRICAS_CONTA_MAX_DIAS, METRICAS_INTERVALO_MIN,
  METRICAS_PARADA_NUNCA_HORAS, METRICAS_POSTS_DIA_DIAS, METRICAS_POSTS_HORA_DIAS,
} from "../relogio/regras.js";
import { gravarContaDia, gravarPost, gravarRetratoPost } from "./gravar.js";

export type DepsColeta = Pick<DepsPublicacao, "ig" | "lerToken">;

export interface Coletas { conta: string[]; posts: string[] }

const DIA_MS = 86_400_000;
// Coletar só lê: o modo da conta (até 'desligado') não importa.
const ELEGIVEL = "ativa AND token_estado = 'ok' AND ig_user_id IS NOT NULL";

const mensagem = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// Marca a tentativa antes de chamar a Meta: cada conta sai no máximo uma vez por intervalo, mesmo com voltas a cada minuto.
export async function reivindicarColetas(agora: Date): Promise<Coletas> {
  const posts = await pool.query<{ id: string }>(
    `UPDATE conta SET metricas_posts_tentou_em = $1
      WHERE ${ELEGIVEL}
        AND (metricas_posts_tentou_em IS NULL OR metricas_posts_tentou_em <= $1::timestamptz - make_interval(mins => $2::int))
      RETURNING id`,
    [agora, METRICAS_INTERVALO_MIN],
  );
  let conta: string[] = [];
  if (horaSP(agora) >= METRICAS_CONTA_HORA_SP) {
    const r = await pool.query<{ id: string }>(
      `UPDATE conta SET metricas_conta_tentou_em = $1
        WHERE ${ELEGIVEL}
          AND (metricas_conta_dia IS NULL OR metricas_conta_dia < $2::date)
          AND (metricas_conta_tentou_em IS NULL OR metricas_conta_tentou_em <= $1::timestamptz - make_interval(mins => $3::int))
        RETURNING id`,
      [agora, diaSP(agora), METRICAS_INTERVALO_MIN],
    );
    conta = r.rows.map((l) => l.id).sort();
  }
  return { conta, posts: posts.rows.map((l) => l.id).sort() };
}

async function credenciais(contaId: string, d: DepsColeta): Promise<{ token: string; igUserId: string }> {
  const r = await pool.query<{ ig_user_id: string | null }>("SELECT ig_user_id FROM conta WHERE id = $1", [contaId]);
  const igUserId = r.rows[0]?.ig_user_id;
  if (!igUserId) throw new Error("a conta não tem o ID do Instagram");
  const token = await d.lerToken(contaId);
  if (!token) throw new Error("o arquivo do token não está no servidor");
  return { token, igUserId };
}

// Posts publicados com idade em [deDias, ateDias). O retrato vai para o dia de SP de `agora`.
// Falha num post (fora o 190) entra em `falhas` e os outros seguem; 190 aborta e sobe.
export async function coletarPosts(
  contaId: string, agora: Date, d: DepsColeta, janela: { deDias: number; ateDias: number },
): Promise<{ posts: number; falhas: string[] }> {
  const { token, igUserId } = await credenciais(contaId, d);
  const lista = await d.ig.listarPosts(token, igUserId, new Date(agora.getTime() - janela.ateDias * DIA_MS));
  const dia = diaSP(agora);
  let posts = 0;
  const falhas: string[] = [];
  for (const p of lista) {
    const publicado = lerDataIg(p.timestamp);
    if (Number.isNaN(publicado)) {
      falhas.push(`${p.id}: data ilegível '${p.timestamp}'`);
      continue;
    }
    const idade = agora.getTime() - publicado;
    if (idade < janela.deDias * DIA_MS || idade >= janela.ateDias * DIA_MS) continue;
    await gravarPost({ mediaId: p.id, contaId, tipo: p.tipo, publicadoEm: new Date(publicado), permalink: p.permalink, legenda: p.legenda }, "api");
    try {
      const n = await d.ig.insightsPost(token, p.id);
      await gravarRetratoPost(p.id, dia, n, "api", agora);
      posts++;
    } catch (e) {
      if (e instanceof ErroIg && e.tokenInvalido) throw e;
      falhas.push(`${p.id}: ${mensagem(e)}`);
    }
  }
  return { posts, falhas };
}

// Seguidores de hoje (retrato do momento), os dias passados desde a última coleta concluída (no mínimo
// METRICAS_CONTA_DIAS, no máximo METRICAS_CONTA_MAX_DIAS; conta nunca coletada pega o máximo) e posts de 7 a 30 dias.
// O dia só fica marcado se tudo deu certo; falha no meio retenta na hora seguinte.
export async function coletarConta(
  contaId: string, agora: Date, d: DepsColeta,
): Promise<{ dias: number; posts: number; falhas: string[] }> {
  const { token, igUserId } = await credenciais(contaId, d);
  const hoje = diaSP(agora);
  const u = await pool.query<{ ultimo: string | null }>(
    "SELECT to_char(metricas_conta_dia, 'YYYY-MM-DD') AS ultimo FROM conta WHERE id = $1", [contaId],
  );
  const ultimo = u.rows[0]?.ultimo ?? null;
  const dias = ultimo === null
    ? METRICAS_CONTA_MAX_DIAS
    : Math.min(METRICAS_CONTA_MAX_DIAS, Math.max(METRICAS_CONTA_DIAS, Math.round((Date.parse(`${hoje}T00:00:00Z`) - Date.parse(`${ultimo}T00:00:00Z`)) / DIA_MS)));
  const seguidores = await d.ig.seguidores(token, igUserId);
  await gravarContaDia(contaId, hoje, { seguidores }, "api", agora);
  for (let i = 1; i <= dias; i++) {
    const dia = somarDias(hoje, -i);
    const desde = inicioDoDiaSP(dia);
    const ate = inicioDoDiaSP(somarDias(dia, 1));
    const n = await d.ig.insightsConta(token, igUserId, desde, ate);
    const t = await d.ig.alcancePorTipo(token, igUserId, desde, ate);
    await gravarContaDia(contaId, dia, { ...n, alcanceSeguidores: t.seguidores, alcanceNaoSeguidores: t.naoSeguidores }, "api", agora);
  }
  const p = await coletarPosts(contaId, agora, d, { deDias: METRICAS_POSTS_HORA_DIAS, ateDias: METRICAS_POSTS_DIA_DIAS });
  await pool.query("UPDATE conta SET metricas_conta_dia = $2::date WHERE id = $1", [contaId, hoje]);
  return { dias, posts: p.posts, falhas: p.falhas };
}

// No máximo um evento por tipo e conta a cada 24 h: a coleta tenta de novo de hora em hora.
// Tipos separados para um aviso parcial recorrente não esconder uma falha total (nem a escalada).
async function avisarColeta(contaId: string, tipo: string, nivel: "aviso" | "erro", texto: string): Promise<void> {
  const r = await pool.query(
    `SELECT 1 FROM evento WHERE tipo = $3 AND conta_id = $1 AND em > now() - make_interval(hours => $2::int) LIMIT 1`,
    [contaId, METRICAS_AVISO_HORAS, tipo],
  );
  if (r.rowCount) return;
  await registrarEvento({ nivel, tipo, contaId, mensagem: texto });
}

// AAAA-MM-DD -> dd/mm/aaaa.
const dataBR = (dia: string): string => dia.split("-").reverse().join("/");

// Coleta diária da conta falhando vai ao celular (erro) quando: o último sucesso é anterior a hoje − 2,
// ou ela nunca deu certo e já falha há mais de METRICAS_PARADA_NUNCA_HORAS (primeiro metricas_falhou desse tempo).
async function escalarParada(contaId: string, agora: Date): Promise<void> {
  const r = await pool.query<{ ultimo: string | null; handle: string; primeira_falha: string | null }>(
    `SELECT to_char(c.metricas_conta_dia, 'YYYY-MM-DD') AS ultimo, c.handle,
            (SELECT to_char(min(e.em) AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') FROM evento e
              WHERE e.conta_id = c.id AND e.tipo = 'metricas_falhou' AND e.em <= now() - make_interval(hours => $2::int)) AS primeira_falha
       FROM conta c WHERE c.id = $1`,
    [contaId, METRICAS_PARADA_NUNCA_HORAS],
  );
  const l = r.rows[0];
  if (!l) return;
  if (l.ultimo !== null) {
    if (l.ultimo >= somarDias(diaSP(agora), -2)) return;
    await avisarColeta(contaId, "metricas_paradas", "erro",
      `A coleta diária de métricas de @${l.handle} está falhando; último sucesso em ${dataBR(l.ultimo)}.`);
    return;
  }
  if (l.primeira_falha === null) return;
  await avisarColeta(contaId, "metricas_paradas", "erro",
    `A coleta diária de métricas de @${l.handle} nunca deu certo desde ${dataBR(l.primeira_falha)} (permissão de insights do token?).`);
}

// Roda despachada fora da volta do relógio: nunca lança.
async function executar(
  contaId: string, rotulo: string, agora: Date, escalar: boolean, fn: () => Promise<{ falhas: string[] }>,
): Promise<void> {
  let falhas: string[] = [];
  try {
    falhas = (await fn()).falhas;
  } catch (e) {
    const m = mensagem(e);
    try {
      if (e instanceof ErroIg && e.tokenInvalido) await marcarTokenInvalido(contaId, m);
      else {
        await avisarColeta(contaId, "metricas_falhou", "aviso", `A coleta de ${rotulo} falhou; tento de novo em 1 h. ${m}`);
        if (escalar) await escalarParada(contaId, agora);
      }
    } catch (e2) {
      console.error("métricas: não consegui registrar a falha:", e2);
    }
    return;
  }
  if (falhas.length) {
    await avisarColeta(contaId, "metricas_posts_parcial", "aviso", `Coleta de ${rotulo}: ${falhas.length} post(s) sem números (${falhas.slice(0, 3).join("; ")}).`).catch((e: unknown) =>
      console.error("métricas: não consegui registrar o aviso:", e),
    );
  }
}

export async function executarColetaConta(contaId: string, agora: Date, d: DepsColeta): Promise<void> {
  await executar(contaId, "números da conta", agora, true, () => coletarConta(contaId, agora, d));
}

export async function executarColetaPosts(contaId: string, agora: Date, d: DepsColeta): Promise<void> {
  await executar(contaId, "posts recentes", agora, false, () => coletarPosts(contaId, agora, d, { deDias: 0, ateDias: METRICAS_POSTS_HORA_DIAS }));
}
