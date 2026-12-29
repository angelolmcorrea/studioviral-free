import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { dirPeca, type TipoMidia } from "../fila/deposito.js";
import { LINK_MIDIA_MIN } from "../relogio/regras.js";

export type Conversor = (origem: string, destino: string) => Promise<void>;

// A API do Instagram só aceita JPEG para imagem. Fundo branco onde o PNG tiver transparência.
export async function converterParaJpeg(origem: string, destino: string): Promise<void> {
  const tmp = `${destino}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await sharp(origem).flatten({ background: "#ffffff" }).jpeg({ quality: 95, mozjpeg: true }).toFile(tmp);
    await rename(tmp, destino);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

const sha256 = (t: string): string => createHash("sha256").update(t).digest("hex");

// Arquivo que a Meta recebe: o PNG vira <ordem>.ig.jpeg ao lado do original.
export function arquivoPublicado(pecaId: string, ordem: number, tipo: TipoMidia): string {
  return path.join(dirPeca(pecaId), tipo === "png" ? `${ordem}.ig.jpeg` : `${ordem}.${tipo}`);
}

export interface MidiaPublica { ordem: number; tipo: "jpeg" | "mp4"; url: string }

// Converte o que precisa e cria um link público por mídia, válido por LINK_MIDIA_MIN a partir de `agora`.
export async function prepararMidias(pecaId: string, agora: Date, converter: Conversor): Promise<MidiaPublica[]> {
  if (!config.publicBaseUrl) throw new Error("PUBLIC_BASE_URL não definido: a Meta não tem de onde buscar a mídia");
  const r = await pool.query<{ ordem: number; tipo: TipoMidia }>("SELECT ordem, tipo FROM midia WHERE peca_id = $1 ORDER BY ordem", [pecaId]);
  if (!r.rows.length) throw new Error("a peça não tem mídia");
  const saida: MidiaPublica[] = [];
  for (const m of r.rows) {
    const destino = arquivoPublicado(pecaId, m.ordem, m.tipo);
    if (m.tipo === "png" && !existsSync(destino)) await converter(path.join(dirPeca(pecaId), `${m.ordem}.png`), destino);
    if (!existsSync(destino)) throw new Error(`o arquivo da mídia ${m.ordem} não está no servidor`);
    const token = randomBytes(32).toString("base64url"); // 43 caracteres
    await pool.query(
      `INSERT INTO link_midia (token_sha256, peca_id, ordem, expira_em)
       VALUES ($1, $2, $3, $4::timestamptz + make_interval(mins => $5::int))`,
      [sha256(token), pecaId, m.ordem, agora, LINK_MIDIA_MIN],
    );
    const ext = m.tipo === "mp4" ? "mp4" : "jpg";
    saida.push({ ordem: m.ordem, tipo: m.tipo === "mp4" ? "mp4" : "jpeg", url: `${config.publicBaseUrl}/api/publico/midia/${token}.${ext}` });
  }
  return saida;
}

// Melhor esforço: o link vence em 2 h de qualquer jeito.
export async function revogarLinks(pecaId: string): Promise<void> {
  await pool.query("DELETE FROM link_midia WHERE peca_id = $1", [pecaId]).catch(() => undefined);
}

export async function limparLinksVencidos(agora: Date): Promise<void> {
  await pool.query("DELETE FROM link_midia WHERE expira_em < $1::timestamptz - interval '1 day'", [agora]);
}

export async function resolverLink(token: string, agora: Date): Promise<{ caminho: string; contentType: string } | null> {
  const r = await pool.query<{ peca_id: string; ordem: number; tipo: TipoMidia }>(
    `SELECT l.peca_id, l.ordem, m.tipo FROM link_midia l
       JOIN midia m ON m.peca_id = l.peca_id AND m.ordem = l.ordem
      WHERE l.token_sha256 = $1 AND l.expira_em > $2`,
    [sha256(token), agora],
  );
  const l = r.rows[0];
  if (!l) return null;
  return { caminho: arquivoPublicado(l.peca_id, l.ordem, l.tipo), contentType: l.tipo === "mp4" ? "video/mp4" : "image/jpeg" };
}
