import type pg from "pg";
import { comTransacao, ehViolacaoUnica, pool } from "./pool.js";
import { erroHttp } from "../lib/erros.js";
import {
  DOC_MAX_BYTES, DOC_TITULO_MAX, DOCS_TOTAL_MAX_BYTES, type Ficha, type Fonte, type Identidade, type TipoAsset,
} from "../lib/perfil-regras.js";

export interface DocumentoResumo { id: string; titulo: string; ordem: number; bytes: number; atualizadoEm: string }
export interface AssetResumo { id: string; tipo: TipoAsset; mime: string; bytes: number; largura: number; altura: number; criadoEm: string }
export interface Perfil {
  identidade: Identidade | null; ficha: Ficha | null;
  documentos: DocumentoResumo[]; assets: AssetResumo[];
  completo: boolean; faltando: Array<"ficha" | "identidade" | "logo">;
}
export interface PerfilWorker {
  identidade: Identidade | null; ficha: Ficha | null;
  documentos: Array<{ titulo: string; conteudoMd: string }>;
  assets: Array<{ id: string; tipo: TipoAsset; mime: string; largura: number; altura: number }>;
  completo: boolean;
}

type Q = Pick<pg.Pool, "query"> | pg.PoolClient;

export async function conferirConta(q: Q, contaId: string, travar = false): Promise<void> {
  const r = await q.query(`SELECT 1 FROM conta WHERE id = $1${travar ? " FOR UPDATE" : ""}`, [contaId]);
  if (!r.rowCount) throw erroHttp(404, "conta não encontrada");
}

async function lerIdentidadeDb(q: Q, contaId: string): Promise<Identidade | null> {
  const r = await q.query<{ f: string; t: string; d: string; d2: string; n: string; ft: Fonte; fc: Fonte }>(
    `SELECT cor_fundo f, cor_texto t, cor_destaque d, cor_destaque2 d2, cor_neutro n, fonte_titulo ft, fonte_corpo fc
       FROM conta_identidade WHERE conta_id = $1`, [contaId]);
  const l = r.rows[0];
  return l ? { corFundo: l.f, corTexto: l.t, corDestaque: l.d, corDestaque2: l.d2, corNeutro: l.n, fonteTitulo: l.ft, fonteCorpo: l.fc } : null;
}

async function lerFichaDb(q: Q, contaId: string): Promise<Ficha | null> {
  const r = await q.query<Ficha & { assinatura: string | null }>("SELECT publico, tom, proibido, cta, idioma, assinatura FROM conta_ficha WHERE conta_id = $1", [contaId]);
  const l = r.rows[0];
  if (!l) return null;
  const { assinatura, ...resto } = l;
  return assinatura ? { ...resto, assinatura } : resto;
}

async function lerAssetsDb(q: Q, contaId: string): Promise<AssetResumo[]> {
  const r = await q.query<AssetResumo & { criadoEm: Date }>(
    `SELECT id, tipo, mime, bytes, largura, altura, criado_em AS "criadoEm" FROM conta_asset
      WHERE conta_id = $1 ORDER BY tipo, criado_em`, [contaId]);
  return r.rows.map((a) => ({ ...a, criadoEm: new Date(a.criadoEm).toISOString() }));
}

function faltandoDe(i: Identidade | null, f: Ficha | null, assets: Array<{ tipo: TipoAsset }>): Perfil["faltando"] {
  const out: Perfil["faltando"] = [];
  if (!f) out.push("ficha");
  if (!i) out.push("identidade");
  if (!assets.some((a) => a.tipo === "logo")) out.push("logo");
  return out;
}

export async function lerPerfil(contaId: string): Promise<Perfil> {
  await conferirConta(pool, contaId);
  const [identidade, ficha, assets] = await Promise.all([lerIdentidadeDb(pool, contaId), lerFichaDb(pool, contaId), lerAssetsDb(pool, contaId)]);
  const d = await pool.query<{ id: string; titulo: string; ordem: number; bytes: number; atualizadoEm: Date }>(
    `SELECT id, titulo, ordem, octet_length(conteudo_md) AS bytes, atualizado_em AS "atualizadoEm"
       FROM conta_documento WHERE conta_id = $1 ORDER BY ordem, titulo`, [contaId]);
  const documentos = d.rows.map((x) => ({ ...x, atualizadoEm: new Date(x.atualizadoEm).toISOString() }));
  const faltando = faltandoDe(identidade, ficha, assets);
  return { identidade, ficha, documentos, assets, completo: faltando.length === 0, faltando };
}

export async function gravarPerfil(contaId: string, i: Identidade, f: Ficha): Promise<void> {
  await comTransacao(async (c) => {
    await conferirConta(c, contaId, true);
    await c.query(
      `INSERT INTO conta_identidade (conta_id, cor_fundo, cor_texto, cor_destaque, cor_destaque2, cor_neutro, fonte_titulo, fonte_corpo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (conta_id) DO UPDATE SET cor_fundo = $2, cor_texto = $3, cor_destaque = $4, cor_destaque2 = $5, cor_neutro = $6,
         fonte_titulo = $7, fonte_corpo = $8, atualizado_em = now()`,
      [contaId, i.corFundo, i.corTexto, i.corDestaque, i.corDestaque2, i.corNeutro, i.fonteTitulo, i.fonteCorpo]);
    await c.query(
      `INSERT INTO conta_ficha (conta_id, publico, tom, proibido, cta, idioma, assinatura) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (conta_id) DO UPDATE SET publico = $2, tom = $3, proibido = $4, cta = $5, idioma = $6, assinatura = $7, atualizado_em = now()`,
      [contaId, f.publico, f.tom, f.proibido, f.cta, f.idioma, f.assinatura ?? null]);
  });
}

export interface DadosDocumento { titulo: string; conteudoMd: string; ordem?: number }

export function lerDadosDocumento(b: unknown): Required<DadosDocumento> {
  const o = (b ?? {}) as Record<string, unknown>;
  const titulo = typeof o.titulo === "string" ? o.titulo.trim() : "";
  if (!titulo || titulo.length > DOC_TITULO_MAX) throw erroHttp(422, `titulo é obrigatório, até ${DOC_TITULO_MAX} caracteres`);
  if (typeof o.conteudoMd !== "string" || !o.conteudoMd) throw erroHttp(422, "conteudoMd é obrigatório");
  if (Buffer.byteLength(o.conteudoMd, "utf8") > DOC_MAX_BYTES) throw erroHttp(422, `documento acima de ${DOC_MAX_BYTES / 1024} KB`);
  const ordem = o.ordem === undefined ? 0 : o.ordem;
  if (!Number.isInteger(ordem) || (ordem as number) < 0 || (ordem as number) > 999) throw erroHttp(422, "ordem deve ser um inteiro de 0 a 999");
  return { titulo, conteudoMd: o.conteudoMd, ordem: ordem as number };
}

// Soma dos outros documentos + este; trava a conta para dois envios simultâneos não passarem do teto juntos.
async function conferirTeto(c: pg.PoolClient, contaId: string, bytesNovo: number, excetoId: string | null): Promise<void> {
  const r = await c.query<{ soma: string }>(
    "SELECT COALESCE(SUM(octet_length(conteudo_md)), 0) AS soma FROM conta_documento WHERE conta_id = $1 AND id IS DISTINCT FROM $2",
    [contaId, excetoId]);
  if (Number(r.rows[0]!.soma) + bytesNovo > DOCS_TOTAL_MAX_BYTES) throw erroHttp(409, `documentos da conta passariam de ${DOCS_TOTAL_MAX_BYTES / 1024} KB somados`);
}

export async function criarDocumento(contaId: string, d: DadosDocumento): Promise<{ id: string }> {
  const v = lerDadosDocumento(d);
  return comTransacao(async (c) => {
    await conferirConta(c, contaId, true);
    await conferirTeto(c, contaId, Buffer.byteLength(v.conteudoMd, "utf8"), null);
    try {
      const r = await c.query<{ id: string }>(
        "INSERT INTO conta_documento (conta_id, titulo, conteudo_md, ordem) VALUES ($1, $2, $3, $4) RETURNING id",
        [contaId, v.titulo, v.conteudoMd, v.ordem]);
      return { id: r.rows[0]!.id };
    } catch (e) {
      if (ehViolacaoUnica(e)) throw erroHttp(409, "já existe um documento com esse título");
      throw e;
    }
  });
}

export async function editarDocumento(contaId: string, id: string, d: DadosDocumento): Promise<void> {
  const v = lerDadosDocumento(d);
  await comTransacao(async (c) => {
    await conferirConta(c, contaId, true);
    await conferirTeto(c, contaId, Buffer.byteLength(v.conteudoMd, "utf8"), id);
    try {
      const r = await c.query(
        "UPDATE conta_documento SET titulo = $3, conteudo_md = $4, ordem = $5, atualizado_em = now() WHERE id = $1 AND conta_id = $2",
        [id, contaId, v.titulo, v.conteudoMd, v.ordem]);
      if (!r.rowCount) throw erroHttp(404, "documento não encontrado");
    } catch (e) {
      if (ehViolacaoUnica(e)) throw erroHttp(409, "já existe um documento com esse título");
      throw e;
    }
  });
}

export async function lerDocumento(contaId: string, id: string): Promise<{ titulo: string; conteudoMd: string; ordem: number }> {
  const r = await pool.query<{ titulo: string; conteudoMd: string; ordem: number }>(
    `SELECT titulo, conteudo_md AS "conteudoMd", ordem FROM conta_documento WHERE id = $1 AND conta_id = $2`, [id, contaId]);
  if (!r.rows[0]) throw erroHttp(404, "documento não encontrado");
  return r.rows[0];
}

export async function removerDocumento(contaId: string, id: string): Promise<void> {
  const r = await pool.query("DELETE FROM conta_documento WHERE id = $1 AND conta_id = $2", [id, contaId]);
  if (!r.rowCount) throw erroHttp(404, "documento não encontrado");
}

export async function perfilParaWorker(q: Q, contaId: string): Promise<PerfilWorker> {
  const [identidade, ficha, assets] = await Promise.all([lerIdentidadeDb(q, contaId), lerFichaDb(q, contaId), lerAssetsDb(q, contaId)]);
  const d = await q.query<{ titulo: string; conteudoMd: string }>(
    `SELECT titulo, conteudo_md AS "conteudoMd" FROM conta_documento WHERE conta_id = $1 ORDER BY ordem, titulo`, [contaId]);
  return {
    identidade, ficha, documentos: d.rows,
    assets: assets.map(({ id, tipo, mime, largura, altura }) => ({ id, tipo, mime, largura, altura })),
    completo: faltandoDe(identidade, ficha, assets).length === 0,
  };
}
