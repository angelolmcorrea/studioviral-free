import { randomBytes } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { config } from "../config.js";
import { comTransacao, pool } from "./pool.js";
import { conferirConta, type AssetResumo } from "./perfil.js";
import { erroHttp } from "../lib/erros.js";
import { ASSET_MAX_BYTES, FUNDOS_MAX, MIME_POR_TIPO, tipoDaImagem, type TipoAsset, type TipoImagem } from "../lib/perfil-regras.js";

// Teto de pixels antes de decodificar: PNG pequeno com dimensões enormes alocaria ~1 GB.
const PIXELS_MAX = 40_000_000;
const LADO_MAX = 8000;

export const dirAssets = (contaId: string): string => path.join(config.mediaDir, "contas", contaId);
export const arquivoDoAsset = (contaId: string, id: string, ext: TipoImagem): string => path.join(dirAssets(contaId), `${id}.${ext}`);

const ORFAO_IDADE_MS = 3600_000;

// Apaga arquivos da pasta da conta sem linha em conta_asset e com mais de 1 h (a folga protege upload em curso).
export async function limparOrfaosDaConta(contaId: string): Promise<void> {
  const dir = dirAssets(contaId);
  let nomes: string[];
  try { nomes = await readdir(dir); } catch { return; }
  const ids = new Set((await pool.query<{ id: string }>("SELECT id FROM conta_asset WHERE conta_id = $1", [contaId])).rows.map((r) => r.id));
  const limite = Date.now() - ORFAO_IDADE_MS;
  for (const n of nomes) {
    if (ids.has(path.parse(n).name)) continue;
    const arq = path.join(dir, n);
    try {
      const st = await stat(arq);
      if (st.isFile() && st.mtimeMs < limite) await rm(arq, { force: true });
    } catch { /* some entre o readdir e o stat: nada a fazer */ }
  }
}

// Linha e arquivo: o arquivo é escrito antes do COMMIT (tmp + rename) e o antigo só some depois do COMMIT.
// Queda entre os dois deixa no máximo um arquivo órfão no disco, nunca uma linha sem arquivo.
export async function gravarAsset(contaId: string, tipo: TipoAsset, bytes: Buffer): Promise<AssetResumo> {
  if (bytes.length > ASSET_MAX_BYTES) throw erroHttp(413, `imagem acima de ${ASSET_MAX_BYTES / 1024 / 1024} MB`);
  const ext = tipoDaImagem(bytes);
  if (!ext) throw erroHttp(415, "envie PNG, JPEG ou WebP");
  let meta: sharp.Metadata;
  try {
    meta = await sharp(bytes, { limitInputPixels: PIXELS_MAX }).metadata();
    if ((meta.width ?? 0) > LADO_MAX || (meta.height ?? 0) > LADO_MAX) throw erroHttp(422, `imagem com lado maior que ${LADO_MAX} px`);
    await sharp(bytes, { limitInputPixels: PIXELS_MAX }).stats(); // decodifica de verdade: cabeçalho bom com corpo quebrado falha aqui
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode) throw e;
    throw erroHttp(422, "a imagem não abre");
  }
  if (!meta.width || !meta.height) throw erroHttp(422, "a imagem não tem dimensões");
  const { novo, antigos } = await comTransacao(async (c) => {
    await conferirConta(c, contaId, true);
    await mkdir(dirAssets(contaId), { recursive: true });
    let antigos: Array<{ id: string; ext: TipoImagem }> = [];
    if (tipo === "fundo") {
      const n = await c.query<{ n: string }>("SELECT count(*) n FROM conta_asset WHERE conta_id = $1 AND tipo = 'fundo'", [contaId]);
      if (Number(n.rows[0]!.n) >= FUNDOS_MAX) throw erroHttp(409, `a conta já tem ${FUNDOS_MAX} fundos`);
    } else {
      antigos = (await c.query<{ id: string; ext: TipoImagem }>(
        "DELETE FROM conta_asset WHERE conta_id = $1 AND tipo = $2 RETURNING id, ext", [contaId, tipo])).rows;
    }
    const r = await c.query<AssetResumo & { criadoEm: Date }>(
      `INSERT INTO conta_asset (conta_id, tipo, ext, mime, bytes, largura, altura) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, tipo, mime, bytes, largura, altura, criado_em AS "criadoEm"`,
      [contaId, tipo, ext, MIME_POR_TIPO[ext], bytes.length, meta.width, meta.height]);
    const novo = r.rows[0]!;
    const destino = arquivoDoAsset(contaId, novo.id, ext);
    const tmp = `${destino}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, destino);
    return { novo, antigos };
  });
  for (const a of antigos) await rm(arquivoDoAsset(contaId, a.id, a.ext), { force: true });
  await limparOrfaosDaConta(contaId).catch((e: unknown) => console.error("assets: limpeza de órfãos falhou", (e as Error).message));
  return { ...novo, criadoEm: new Date(novo.criadoEm).toISOString() };
}

export async function removerAsset(contaId: string, id: string): Promise<void> {
  const r = await pool.query<{ ext: TipoImagem }>("DELETE FROM conta_asset WHERE id = $1 AND conta_id = $2 RETURNING ext", [id, contaId]);
  if (!r.rows[0]) throw erroHttp(404, "imagem não encontrada");
  await rm(arquivoDoAsset(contaId, id, r.rows[0].ext), { force: true });
}

export async function localizarAsset(contaId: string, id: string): Promise<{ caminho: string; mime: string }> {
  const r = await pool.query<{ ext: TipoImagem; mime: string }>("SELECT ext, mime FROM conta_asset WHERE id = $1 AND conta_id = $2", [id, contaId]);
  if (!r.rows[0]) throw erroHttp(404, "imagem não encontrada");
  return { caminho: arquivoDoAsset(contaId, id, r.rows[0].ext), mime: r.rows[0].mime };
}
