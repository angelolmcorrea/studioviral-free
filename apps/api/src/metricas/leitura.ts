import { pool } from "../db/pool.js";
import { diaSP, inicioDoDiaSP, somarDias } from "../lib/datas.js";

export interface Totais {
  alcance: number | null; views: number | null; visitasPerfil: number | null; contasEngajadas: number | null;
  // Dias com dado por métrica (count ignora nulos): mostra quando os dois períodos não são comparáveis.
  diasComDado: { alcance: number; views: number; visitasPerfil: number; contasEngajadas: number };
}
export interface Resumo {
  conta: string; dias: number;
  periodo: { de: string; ate: string; totais: Totais };
  anterior: { de: string; ate: string; totais: Totais };
  seguidores: { atual: number | null; antes: number | null };
}
export interface Dia {
  dia: string; seguidores: number | null; alcance: number | null; alcanceSeguidores: number | null; alcanceNaoSeguidores: number | null;
  views: number | null; visitasPerfil: number | null; contasEngajadas: number | null;
}
export interface PostComNumeros {
  mediaId: string; tipo: string; publicadoEm: string; permalink: string | null; legenda: string | null; pecaId: string | null;
  alcance: number | null; curtidas: number | null; comentarios: number | null; salvos: number | null;
  compartilhamentos: number | null; views: number | null; coletadoEm: string | null;
}

export async function contaExiste(id: string): Promise<boolean> {
  const r = await pool.query("SELECT 1 FROM conta WHERE id = $1", [id]);
  return (r.rowCount ?? 0) > 0;
}

async function totais(contaId: string, de: string, ate: string): Promise<Totais> {
  const r = await pool.query<Totais>(
    `SELECT sum(alcance)::int AS alcance, sum(views)::int AS views, sum(visitas_perfil)::int AS "visitasPerfil",
            sum(contas_engajadas)::int AS "contasEngajadas", json_build_object('alcance', count(alcance)::int, 'views', count(views)::int,
            'visitasPerfil', count(visitas_perfil)::int, 'contasEngajadas', count(contas_engajadas)::int) AS "diasComDado"
       FROM metrica_conta_dia WHERE conta_id = $1 AND dia BETWEEN $2::date AND $3::date`,
    [contaId, de, ate],
  );
  return r.rows[0]!;
}

async function seguidoresAte(contaId: string, dia: string): Promise<number | null> {
  const r = await pool.query<{ seguidores: number }>(
    `SELECT seguidores FROM metrica_conta_dia
      WHERE conta_id = $1 AND seguidores IS NOT NULL AND dia <= $2::date ORDER BY dia DESC LIMIT 1`,
    [contaId, dia],
  );
  return r.rows[0]?.seguidores ?? null;
}

// Hoje (SP) fica fora: o dia ainda não terminou. Alcance somado dia a dia.
export async function resumo(contaId: string, dias: number, agora: Date): Promise<Resumo> {
  const hoje = diaSP(agora);
  const ate = somarDias(hoje, -1);
  const de = somarDias(hoje, -dias);
  const antAte = somarDias(de, -1);
  const antDe = somarDias(de, -dias);
  return {
    conta: contaId, dias,
    periodo: { de, ate, totais: await totais(contaId, de, ate) },
    anterior: { de: antDe, ate: antAte, totais: await totais(contaId, antDe, antAte) },
    seguidores: { atual: await seguidoresAte(contaId, hoje), antes: await seguidoresAte(contaId, antAte) },
  };
}

export async function diario(contaId: string, de: string, ate: string): Promise<Dia[]> {
  const r = await pool.query<Dia>(
    `SELECT to_char(d::date, 'YYYY-MM-DD') AS dia, m.seguidores, m.alcance, m.alcance_seguidores AS "alcanceSeguidores",
            m.alcance_nao_seguidores AS "alcanceNaoSeguidores", m.views, m.visitas_perfil AS "visitasPerfil",
            m.contas_engajadas AS "contasEngajadas"
       FROM generate_series($2::date, $3::date, interval '1 day') d
       LEFT JOIN metrica_conta_dia m ON m.conta_id = $1 AND m.dia = d::date
      ORDER BY d`,
    [contaId, de, ate],
  );
  return r.rows;
}

// Posts publicados desde a meia-noite (SP) de hoje − dias, com o retrato mais recente de cada um.
export async function postsRecentes(contaId: string, dias: number, agora: Date): Promise<PostComNumeros[]> {
  const desde = inicioDoDiaSP(somarDias(diaSP(agora), -dias));
  const r = await pool.query<Omit<PostComNumeros, "publicadoEm" | "coletadoEm"> & { publicadoEm: Date; coletadoEm: Date | null }>(
    `SELECT p.media_id AS "mediaId", p.tipo, p.publicado_em AS "publicadoEm", p.permalink, p.legenda, pc.id AS "pecaId",
            r.alcance, r.curtidas, r.comentarios, r.salvos, r.compartilhamentos, r.views, r.coletado_em AS "coletadoEm"
       FROM post_ig p
       LEFT JOIN LATERAL (SELECT * FROM metrica_post m WHERE m.media_id = p.media_id ORDER BY m.dia DESC LIMIT 1) r ON true
       LEFT JOIN LATERAL (SELECT id FROM peca WHERE ig_media_id = p.media_id LIMIT 1) pc ON true
      WHERE p.conta_id = $1 AND p.publicado_em >= $2
      ORDER BY p.publicado_em DESC`,
    [contaId, desde],
  );
  return r.rows.map((l) => ({ ...l, publicadoEm: l.publicadoEm.toISOString(), coletadoEm: l.coletadoEm?.toISOString() ?? null }));
}
