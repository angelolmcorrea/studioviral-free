import type pg from "pg";
import { pool } from "../db/pool.js";
import type { NumerosPostIg } from "../instagram/cliente.js";

// 'api' = coleta própria; 'agente' = números importados de outra fonte (reexecutável).
// Regra por coluna: o agente só preenche o que a api deixou nulo (a Meta não dá histórico de seguidores, a importação pode dar);
// o valor da api nunca é trocado por ele, e a linha continua 'api'. Nos demais casos, o nulo nunca apaga o gravado.
export type Origem = "api" | "agente";

export interface NumerosConta {
  seguidores?: number | null; alcance?: number | null; alcanceSeguidores?: number | null; alcanceNaoSeguidores?: number | null;
  views?: number | null; visitasPerfil?: number | null; contasEngajadas?: number | null;
}

export interface NovoPost {
  mediaId: string; contaId: string; tipo: string; publicadoEm: Date; permalink: string | null; legenda: string | null;
}

const MAX_LEGENDA = 2200;

// Monta o SET do upsert. Só recebe nomes de coluna constantes do código, nunca entrada de usuário.
// Linha 'api' + escrita 'agente': coalesce(t.col, EXCLUDED.col) (valor da api vence); senão coalesce(EXCLUDED.col, t.col).
function montarSet(colunas: readonly string[]): string {
  const cols = colunas.map((c) =>
    `${c} = CASE WHEN t.origem = 'api' AND EXCLUDED.origem = 'agente' THEN coalesce(t.${c}, EXCLUDED.${c}) ELSE coalesce(EXCLUDED.${c}, t.${c}) END`);
  cols.push(
    "origem = CASE WHEN t.origem = 'api' THEN 'api' ELSE EXCLUDED.origem END",
    "coletado_em = CASE WHEN t.origem = 'api' AND EXCLUDED.origem = 'agente' THEN t.coletado_em ELSE EXCLUDED.coletado_em END",
  );
  return cols.join(",\n       ");
}

const COLUNAS_CONTA = ["seguidores", "alcance", "alcance_seguidores", "alcance_nao_seguidores", "views", "visitas_perfil", "contas_engajadas"] as const;
const COLUNAS_POST = ["alcance", "curtidas", "comentarios", "salvos", "compartilhamentos", "views"] as const;
const SET_CONTA = montarSet(COLUNAS_CONTA);
const SET_POST = montarSet(COLUNAS_POST);

function consultar(cli: pg.PoolClient | undefined, sql: string, params: unknown[]): Promise<unknown> {
  return cli ? cli.query(sql, params) : pool.query(sql, params);
}

// Valor nulo nunca apaga o gravado. Sobre linha 'api', o 'agente' só preenche colunas nulas (origem e coletado_em ficam da api).
export async function gravarContaDia(
  contaId: string, dia: string, n: NumerosConta, origem: Origem, coletadoEm: Date, cli?: pg.PoolClient,
): Promise<void> {
  await consultar(
    cli,
    `INSERT INTO metrica_conta_dia AS t (conta_id, dia, seguidores, alcance, alcance_seguidores, alcance_nao_seguidores,
                                         views, visitas_perfil, contas_engajadas, origem, coletado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (conta_id, dia) DO UPDATE SET
       ${SET_CONTA}`,
    [
      contaId, dia, n.seguidores ?? null, n.alcance ?? null, n.alcanceSeguidores ?? null, n.alcanceNaoSeguidores ?? null,
      n.views ?? null, n.visitasPerfil ?? null, n.contasEngajadas ?? null, origem, coletadoEm,
    ],
  );
}

// A api atualiza os metadados (a legenda da Meta é a inteira; a importada pode vir cortada). O agente só insere.
export async function gravarPost(p: NovoPost, origem: Origem, cli?: pg.PoolClient): Promise<void> {
  const conflito = origem === "api"
    ? `DO UPDATE SET tipo = EXCLUDED.tipo, publicado_em = EXCLUDED.publicado_em,
         permalink = coalesce(EXCLUDED.permalink, t.permalink), legenda = coalesce(EXCLUDED.legenda, t.legenda), atualizado_em = now()`
    : "DO NOTHING";
  await consultar(
    cli,
    `INSERT INTO post_ig AS t (media_id, conta_id, tipo, publicado_em, permalink, legenda)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (media_id) ${conflito}`,
    [p.mediaId, p.contaId, p.tipo, p.publicadoEm, p.permalink, p.legenda ? Array.from(p.legenda).slice(0, MAX_LEGENDA).join("") : null],
  );
}

// Mesma regra da conta: o agente preenche só os nulos de um retrato 'api'.
export async function gravarRetratoPost(
  mediaId: string, dia: string, n: NumerosPostIg, origem: Origem, coletadoEm: Date, cli?: pg.PoolClient,
): Promise<void> {
  await consultar(
    cli,
    `INSERT INTO metrica_post AS t (media_id, dia, alcance, curtidas, comentarios, salvos, compartilhamentos, views, origem, coletado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (media_id, dia) DO UPDATE SET
       ${SET_POST}`,
    [mediaId, dia, n.alcance, n.curtidas, n.comentarios, n.salvos, n.compartilhamentos, n.views, origem, coletadoEm],
  );
}
