import type pg from "pg";
import { comTransacao, pool } from "./pool.js";
import { erroHttp } from "../lib/erros.js";
import type { Formato } from "./contas.js";

export type Motor = "carrossel";
export type CoresDesign = "conta" | "design" | "so_destaque";
export type FontesDesign = "conta" | "design";
export type ExigenciaDesign = "avatar" | "logo" | "fundos";
const EXIGENCIAS: readonly ExigenciaDesign[] = ["avatar", "logo", "fundos"];
export const MD_MAX_BYTES = 32 * 1024;

export interface DadosDesign {
  nome: string; descricao: string; motor: Motor; formato: Formato; instrucoesMd: string;
  contasPermitidas: string[] | null;
  cores: CoresDesign; fontes: FontesDesign; exige: ExigenciaDesign[];
}
export interface Design extends DadosDesign {
  id: string; miniaturaEstado: "pendente" | "gerando" | "pronta" | "falhou"; miniaturaMotivo: string | null;
  arquivado: boolean; atualizadoEm: string;
}

const CONTA_ID = /^[a-z0-9-]{2,30}$/;

export function lerDadosDesign(b: unknown): DadosDesign {
  const o = (b ?? {}) as Record<string, unknown>;
  const nome = typeof o.nome === "string" ? o.nome.trim() : "";
  if (!nome || nome.length > 60) throw erroHttp(422, "nome deve ter de 1 a 60 caracteres");
  const descricao = typeof o.descricao === "string" ? o.descricao.trim() : "";
  if (descricao.length > 300) throw erroHttp(422, "a descrição passa de 300 caracteres");
  if (o.motor !== "carrossel") throw erroHttp(422, "motor deve ser carrossel");
  if (o.formato !== "carrossel") throw erroHttp(422, "esta versão só gera carrossel; para Reel, use Importar vídeo");
  const md = typeof o.instrucoesMd === "string" ? o.instrucoesMd : "";
  if (Buffer.byteLength(md, "utf8") > MD_MAX_BYTES) throw erroHttp(422, "as instruções passam de 32 KB");
  if (md.includes("\u0000")) throw erroHttp(422, "as instruções têm caractere inválido");
  const cores = o.cores === undefined ? "design" : o.cores;
  if (cores !== "conta" && cores !== "design" && cores !== "so_destaque") throw erroHttp(422, "cores deve ser conta, design ou so_destaque");
  const fontes = o.fontes === undefined ? "design" : o.fontes;
  if (fontes !== "conta" && fontes !== "design") throw erroHttp(422, "fontes deve ser conta ou design");
  const exige = o.exige === undefined ? [] : o.exige;
  if (!Array.isArray(exige) || !exige.every((e) => (EXIGENCIAS as readonly unknown[]).includes(e)) || new Set(exige).size !== exige.length) {
    throw erroHttp(422, "exige deve ser uma lista sem repetição de avatar, logo ou fundos");
  }
  let contas: string[] | null = null;
  if (o.contasPermitidas !== undefined && o.contasPermitidas !== null) {
    if (!Array.isArray(o.contasPermitidas) || !o.contasPermitidas.length || !o.contasPermitidas.every((c) => typeof c === "string" && CONTA_ID.test(c))) {
      throw erroHttp(422, "contasPermitidas deve ser uma lista de contas, ou nulo para todas");
    }
    contas = [...new Set(o.contasPermitidas as string[])];
  }
  return { nome, descricao, motor: o.motor, formato: o.formato, instrucoesMd: md, contasPermitidas: contas, cores, fontes, exige: exige as ExigenciaDesign[] };
}

const COLS = `id, nome, descricao, motor, formato, instrucoes_md AS "instrucoesMd",
  contas_permitidas AS "contasPermitidas", miniatura_estado AS "miniaturaEstado", miniatura_motivo AS "miniaturaMotivo",
  cores, fontes, exige,
  arquivado, atualizado_em AS "atualizadoEm"`;

export async function listarDesigns(f: { conta?: string; formato?: string; incluirArquivados?: boolean }): Promise<Design[]> {
  const r = await pool.query<Design>(
    `SELECT ${COLS} FROM design
      WHERE ($1::boolean OR NOT arquivado)
        AND ($2::text IS NULL OR contas_permitidas IS NULL OR $2 = ANY(contas_permitidas))
        AND ($3::text IS NULL OR formato = $3)
      ORDER BY criado_em, nome`,
    [f.incluirArquivados ?? false, f.conta ?? null, f.formato ?? null],
  );
  return r.rows;
}

export async function lerDesign(id: string, c: pg.Pool | pg.PoolClient = pool): Promise<Design | null> {
  return (await c.query<Design>(`SELECT ${COLS} FROM design WHERE id = $1`, [id])).rows[0] ?? null;
}

export async function criarDesign(d: DadosDesign): Promise<Design> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO design (nome, descricao, motor, formato, instrucoes_md, contas_permitidas, cores, fontes, exige)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [d.nome, d.descricao, d.motor, d.formato, d.instrucoesMd, d.contasPermitidas, d.cores, d.fontes, d.exige],
  );
  return (await lerDesign(r.rows[0]!.id))!;
}

// Editar invalida a miniatura: volta a "pendente" para o worker refazer.
export async function editarDesign(id: string, d: DadosDesign): Promise<Design> {
  const r = await pool.query(
    `UPDATE design SET nome = $2, descricao = $3, motor = $4, formato = $5, instrucoes_md = $6, contas_permitidas = $7,
            cores = $8, fontes = $9, exige = $10, atualizado_em = now(),
            miniatura_estado = 'pendente', miniatura_motivo = NULL, miniatura_pedida_em = now()
      WHERE id = $1 AND NOT arquivado`,
    [id, d.nome, d.descricao, d.motor, d.formato, d.instrucoesMd, d.contasPermitidas, d.cores, d.fontes, d.exige],
  );
  if (!r.rowCount) throw erroHttp(404, "design não encontrado");
  return (await lerDesign(id))!;
}

export async function arquivarDesign(id: string): Promise<void> {
  await comTransacao(async (c) => {
    if ((await c.query("SELECT 1 FROM conta_design_padrao WHERE design_id = $1 LIMIT 1", [id])).rowCount) {
      throw erroHttp(409, "este design é o padrão de uma conta: troque o padrão antes de arquivar");
    }
    const r = await c.query("UPDATE design SET arquivado = true, atualizado_em = now() WHERE id = $1 AND NOT arquivado", [id]);
    if (!r.rowCount) throw erroHttp(404, "design não encontrado");
  });
}


export function designServeConta(d: Pick<Design, "contasPermitidas">, contaId: string): boolean {
  return d.contasPermitidas === null || d.contasPermitidas.includes(contaId);
}

// Confere existência, arquivamento, formato e conta. 422 com o motivo.
export async function conferirDesignParaSlot(c: pg.Pool | pg.PoolClient, designId: string, contaId: string, formato: Formato): Promise<Design> {
  const d = await lerDesign(designId, c);
  if (!d) throw erroHttp(422, "design não encontrado ou arquivado");
  if (d.arquivado) throw erroHttp(422, "design não encontrado ou arquivado");
  if (d.formato !== formato) throw erroHttp(422, `o design é de ${d.formato}, a peça é de ${formato}`);
  if (!designServeConta(d, contaId)) throw erroHttp(422, "este design não vale para esta conta");
  await conferirExigencias(c, contaId, d);
  return d;
}

// Lança 422 com o que falta. Lê só conta_asset (logo/avatar/fundo).
export async function conferirExigencias(c: pg.Pool | pg.PoolClient, contaId: string, design: Pick<Design, "nome" | "exige">): Promise<void> {
  if (!design.exige.length) return;
  const r = await c.query<{ tipo: string }>("SELECT DISTINCT tipo FROM conta_asset WHERE conta_id = $1", [contaId]);
  const tem = new Set(r.rows.map((x) => (x.tipo === "fundo" ? "fundos" : x.tipo)));
  const falta = design.exige.filter((e) => !tem.has(e));
  if (falta.length) throw erroHttp(422, `o design ${design.nome} exige ${falta.join(" e ")}: envie em Contas > Perfil`);
}

export async function definirPadrao(contaId: string, formato: Formato, designId: string): Promise<void> {
  await comTransacao(async (c) => {
    if (!(await c.query("SELECT 1 FROM conta WHERE id = $1", [contaId])).rowCount) throw erroHttp(404, "conta não encontrada");
    await conferirDesignParaSlot(c, designId, contaId, formato);
    await c.query(
      `INSERT INTO conta_design_padrao (conta_id, formato, design_id) VALUES ($1, $2, $3)
       ON CONFLICT (conta_id, formato) DO UPDATE SET design_id = EXCLUDED.design_id`,
      [contaId, formato, designId],
    );
  });
}

// Conta nova (ou seed) sem padrão: por formato, um design que roda em qualquer conta sem exigir nada do perfil
// (o Carrossel editorial, se estiver ativo). Reel não tem design nesta versão. Idempotente.
export async function garantirPadroes(c: pg.Pool | pg.PoolClient, contaId: string): Promise<void> {
  await c.query(
    `INSERT INTO conta_design_padrao (conta_id, formato, design_id)
     SELECT DISTINCT ON (d.formato) $1, d.formato, d.id FROM design d
      WHERE NOT d.arquivado AND d.contas_permitidas IS NULL AND d.exige = '{}'
      ORDER BY d.formato, (d.nome = 'Carrossel editorial') DESC, d.criado_em, d.nome
     ON CONFLICT (conta_id, formato) DO NOTHING`,
    [contaId],
  );
}

export async function resolverDesignDaConta(c: pg.Pool | pg.PoolClient, contaId: string, formato: Formato): Promise<Design | null> {
  const r = await c.query<{ design_id: string }>("SELECT design_id FROM conta_design_padrao WHERE conta_id = $1 AND formato = $2", [contaId, formato]);
  return r.rows[0] ? lerDesign(r.rows[0].design_id, c) : null;
}

export interface DesignResolvido { design: Design; aviso: string | null }

// ocorrência > slot > padrão da conta e formato. Escolha inválida (arquivada, outra conta, outro formato) cai no padrão.
export async function resolverDesign(c: pg.Pool | pg.PoolClient, ocorrenciaId: string): Promise<DesignResolvido> {
  const r = await c.query<{ conta_id: string; formato: Formato; d_oc: string | null; d_slot: string | null; d_padrao: string }>(
    `SELECT s.conta_id, s.formato, o.design_id AS d_oc, s.design_id AS d_slot, p.design_id AS d_padrao
       FROM ocorrencia o JOIN slot s ON s.id = o.slot_id
       JOIN conta_design_padrao p ON p.conta_id = s.conta_id AND p.formato = s.formato
      WHERE o.id = $1`,
    [ocorrenciaId],
  );
  const l = r.rows[0];
  if (!l) throw erroHttp(404, "ocorrência sem padrão de design para o formato");
  const padrao = (await lerDesign(l.d_padrao, c))!;
  let aviso: string | null = null;
  for (const [origem, id] of [["da peça", l.d_oc], ["do slot", l.d_slot]] as const) {
    if (!id) continue;
    const d = await lerDesign(id, c);
    if (!d) { aviso = `o design ${origem} não existe mais`; continue; }
    if (d.arquivado) { aviso = `o design ${origem} (${d.nome}) está arquivado`; continue; }
    if (d.formato !== l.formato) { aviso = `o design ${origem} (${d.nome}) é de ${d.formato}, o slot é de ${l.formato}`; continue; }
    if (!designServeConta(d, l.conta_id)) { aviso = `o design ${origem} (${d.nome}) não vale para esta conta`; continue; }
    return { design: d, aviso: null };
  }
  return { design: padrao, aviso: aviso ? `${aviso}; usado o padrão (${padrao.nome})` : null };
}

// Design que é padrão de alguma conta não pode sair do formato nem deixar de servir a conta: a invariante do padrão quebraria.
export async function conferirEdicaoDePadrao(id: string, d: DadosDesign, c: pg.Pool | pg.PoolClient = pool): Promise<void> {
  const r = await c.query<{ conta_id: string; formato: Formato }>("SELECT conta_id, formato FROM conta_design_padrao WHERE design_id = $1", [id]);
  for (const p of r.rows) {
    if (d.formato !== p.formato) throw erroHttp(409, `este design é o padrão de ${p.formato} da conta ${p.conta_id}: troque o padrão antes de mudar o formato`);
    if (!designServeConta(d, p.conta_id)) throw erroHttp(409, `este design é o padrão da conta ${p.conta_id}: troque o padrão antes de tirá-la de contasPermitidas`);
  }
}

const PNG_ASSINATURA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MINIATURA_MAX_BYTES = 2 * 1024 * 1024;

export interface PedidoMiniatura { id: string; nome: string; motor: Motor; formato: Formato; instrucoesMd: string }

// 'gerando' há mais de 10 min é worker que caiu: volta para a fila. SKIP LOCKED: dois workers nunca pegam o mesmo.
export async function pegarMiniatura(): Promise<PedidoMiniatura | null> {
  const r = await pool.query<PedidoMiniatura>(
    `UPDATE design SET miniatura_estado = 'gerando', miniatura_pedida_em = now()
      WHERE id = (
        SELECT id FROM design
         WHERE NOT arquivado AND (miniatura_estado = 'pendente' OR (miniatura_estado = 'gerando' AND miniatura_pedida_em < now() - interval '10 minutes'))
         ORDER BY miniatura_pedida_em LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, nome, motor, formato, instrucoes_md AS "instrucoesMd"`,
  );
  return r.rows[0] ?? null;
}

// "descartada": o design mudou (ou foi arquivado) desde que o worker o pegou; o resultado antigo não vale.
export async function gravarMiniatura(id: string, png: Buffer): Promise<"ok" | "descartada"> {
  if (png.length > MINIATURA_MAX_BYTES) throw erroHttp(413, "miniatura acima de 2 MB");
  if (png.length < 8 || !png.subarray(0, 8).equals(PNG_ASSINATURA)) throw erroHttp(422, "o corpo não é um PNG");
  const r = await pool.query(
    "UPDATE design SET miniatura_png = $2, miniatura_estado = 'pronta', miniatura_motivo = NULL, atualizado_em = now() WHERE id = $1 AND miniatura_estado = 'gerando' AND NOT arquivado",
    [id, png],
  );
  if (r.rowCount) return "ok";
  return (await existeDesign(id)) ? "descartada" : naoEncontrado();
}

export async function falharMiniatura(id: string, erro: string): Promise<"ok" | "descartada"> {
  const r = await pool.query("UPDATE design SET miniatura_estado = 'falhou', miniatura_motivo = left($2, 500) WHERE id = $1 AND miniatura_estado = 'gerando' AND NOT arquivado", [id, erro]);
  if (r.rowCount) return "ok";
  return (await existeDesign(id)) ? "descartada" : naoEncontrado();
}

async function existeDesign(id: string): Promise<boolean> {
  return (await pool.query("SELECT 1 FROM design WHERE id = $1", [id])).rowCount === 1;
}
function naoEncontrado(): never {
  throw erroHttp(404, "design não encontrado");
}

// Só dá para gerar um formato que tenha design padrão na conta. Reel não tem (nenhum design desta versão gera vídeo):
// vídeo pronto entra por Importar vídeo.
export async function exigirFormatoGeravel(c: pg.Pool | pg.PoolClient, contaId: string, formato: Formato): Promise<void> {
  if (await resolverDesignDaConta(c, contaId, formato)) return;
  throw erroHttp(422, formato === "reel" ? "esta versão não gera Reel: use Importar vídeo para publicar um vídeo pronto" : "a conta não tem design padrão de carrossel: escolha um em Contas");
}
