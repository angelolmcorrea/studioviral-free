import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, rmdir, stat } from "node:fs/promises";
import { Socket } from "node:net";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { config } from "../config.js";
import { comTransacao, ehViolacaoUnica, pool } from "../db/pool.js";
import { registrarEvento } from "../db/eventos.js";
import type { Formato } from "../db/contas.js";
import { erroHttp } from "../lib/erros.js";

export type TipoMidia = "png" | "jpeg" | "mp4";
export const TIPO_POR_CONTENT_TYPE: Record<string, TipoMidia> = {
  "image/png": "png", "image/jpeg": "jpeg", "video/mp4": "mp4",
};
export const CONTENT_TYPE_POR_TIPO: Record<TipoMidia, string> = {
  png: "image/png", jpeg: "image/jpeg", mp4: "video/mp4",
};
export const LIMITE_BYTES: Record<TipoMidia, number> = {
  png: 30 * 1024 * 1024, jpeg: 30 * 1024 * 1024, mp4: 300 * 1024 * 1024,
};
export const LEGENDA_MAX = 2200;
const TIPOS: readonly TipoMidia[] = ["png", "jpeg", "mp4"];
const MSG_TENTATIVA = "pedido não está em execução nesta tentativa";

// Cada tentativa tem a sua pasta: sobra de uma tentativa anterior nunca contamina a seguinte.
const dirPedido = (pedidoId: string): string => path.join(config.mediaDir, "staging", pedidoId);
const dirStaging = (pedidoId: string, tentativa: number): string => path.join(dirPedido(pedidoId), String(tentativa));

// Apaga todo o staging do pedido (best effort: sobra aqui só ocupa disco, não quebra nada).
export async function limparStaging(pedidoId: string): Promise<void> {
  try {
    await rm(dirPedido(pedidoId), { recursive: true, force: true });
  } catch {
    /* ignora */
  }
}
// Apaga só a pasta de uma tentativa (a tentativa seguinte pode já estar enviando).
export async function limparStagingTentativa(pedidoId: string, tentativa: number): Promise<void> {
  try {
    await rm(dirStaging(pedidoId, tentativa), { recursive: true, force: true });
    await rmdir(dirPedido(pedidoId)).catch(() => undefined); // só some se ficou vazia
  } catch {
    /* ignora */
  }
}
// Só derruba a requisição em conexão real; no inject dos testes destruir o stream deixa a resposta pendurada.
const ehSocketReal = (corpo: Readable): boolean => (corpo as { socket?: unknown }).socket instanceof Socket;
// Folga acima do limite a partir da qual a conexão é derrubada (corpo chunked sem content-length).
const FOLGA_BYTES = 1024 * 1024;
export const dirPeca = (pecaId: string): string => path.join(config.mediaDir, "pecas", pecaId);

function confereAssinatura(tipo: TipoMidia, b: Buffer): boolean {
  if (tipo === "png") return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (tipo === "jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  return b.subarray(4, 8).toString("latin1") === "ftyp";
}

// 404 só se o pedido não existe; 409 se não está em execução nesta tentativa (fencing).
async function exigirEmExecucao(pedidoId: string, tentativa: number): Promise<void> {
  const r = await pool.query<{ estado: string; tentativas: number }>(
    "SELECT estado, tentativas FROM pedido WHERE id = $1", [pedidoId],
  );
  if (!r.rows[0]) throw erroHttp(404, "pedido não encontrado");
  if (r.rows[0].estado !== "em_execucao" || r.rows[0].tentativas !== tentativa) throw erroHttp(409, MSG_TENTATIVA);
}

// Grava em MEDIA_DIR/staging/<pedido>/<ordem>.<tipo>, conferindo tamanho e assinatura.
export async function salvarMidia(
  pedidoId: string, tentativa: number, ordem: number, tipo: TipoMidia, corpo: Readable,
): Promise<number> {
  await exigirEmExecucao(pedidoId, tentativa);
  const dir = dirStaging(pedidoId, tentativa);
  await mkdir(dir, { recursive: true });
  const final = path.join(dir, `${ordem}.${tipo}`);
  const tmp = `${final}.${randomUUID()}.tmp`;
  const limite = LIMITE_BYTES[tipo];
  let bytes = 0;
  let estourou = false;
  const msg413 = `arquivo acima de ${Math.round(limite / 1024 / 1024)} MB`;
  // A rota já recusa pelo content-length; aqui é a rede de segurança para corpo chunked. Passou do
  // limite: descarta o resto sem gravar (destruir a requisição na hora deixava a resposta pendurada);
  // passou do limite + folga: derruba a requisição.
  const contador = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > limite + FOLGA_BYTES && ehSocketReal(corpo)) {
        estourou = true;
        corpo.destroy();
        cb(erroHttp(413, msg413));
      } else if (bytes > limite) {
        estourou = true;
        cb();
      } else cb(null, chunk);
    },
  });
  try {
    await pipeline(corpo, contador, createWriteStream(tmp));
    if (estourou) throw erroHttp(413, msg413);
    // Reconfere depois da escrita: a tentativa pode ter perdido o lease durante o upload.
    await exigirEmExecucao(pedidoId, tentativa);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  const cabeca = Buffer.alloc(12);
  const fh = await open(tmp, "r");
  try {
    await fh.read(cabeca, 0, 12, 0);
  } finally {
    await fh.close();
  }
  if (!confereAssinatura(tipo, cabeca)) {
    await rm(tmp, { force: true });
    throw erroHttp(415, `o conteúdo não é ${tipo}`);
  }
  for (const outro of TIPOS) if (outro !== tipo) await rm(path.join(dir, `${ordem}.${outro}`), { force: true });
  await rename(tmp, final);
  return bytes;
}

export interface VideoImportado { dir: string; caminho: string; bytes: number; sha256: string }

// Importação de vídeo pronto: não há pedido nem tentativa. Grava em MEDIA_DIR/staging/importar/<uuid>/1.mp4,
// conferindo limite (300 MB) e assinatura `ftyp`, e calcula o sha256. A transação só abre depois disto.
// O contador repete o de `salvarMidia` de propósito (aquele está amarrado ao fencing do pedido).
export async function salvarVideoImportado(corpo: Readable): Promise<VideoImportado> {
  const dir = path.join(config.mediaDir, "staging", "importar", randomUUID());
  await mkdir(dir, { recursive: true });
  const final = path.join(dir, "1.mp4");
  const tmp = `${final}.tmp`;
  const limite = LIMITE_BYTES.mp4;
  const msg413 = `arquivo acima de ${Math.round(limite / 1024 / 1024)} MB`;
  let bytes = 0;
  let estourou = false;
  const contador = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > limite + FOLGA_BYTES && ehSocketReal(corpo)) {
        estourou = true;
        corpo.destroy();
        cb(erroHttp(413, msg413));
      } else if (bytes > limite) {
        estourou = true;
        cb();
      } else cb(null, chunk);
    },
  });
  try {
    await pipeline(corpo, contador, createWriteStream(tmp));
    if (estourou) throw erroHttp(413, msg413);
    const cabeca = Buffer.alloc(12);
    const fh = await open(tmp, "r");
    try {
      await fh.read(cabeca, 0, 12, 0);
    } finally {
      await fh.close();
    }
    if (!confereAssinatura("mp4", cabeca)) throw erroHttp(415, "o conteúdo não é mp4");
    await rename(tmp, final);
    return { dir, caminho: final, bytes, sha256: await sha256DoArquivo(final) };
  } catch (e) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
}

async function sha256DoArquivo(arq: string): Promise<string> {
  const h = createHash("sha256");
  for await (const parte of createReadStream(arq)) h.update(parte as Buffer);
  return h.digest("hex");
}

export interface DadosConclusao { titulo: string; legenda: string; post: Record<string, unknown>; midias: number }

type Resultado = { pecaId: string; estado: "ensaio" | "programada" };

// Peça já criada pela conclusão desta tentativa (pedido concluído nesta tentativa), se houver.
async function pecaJaConcluida(pedidoId: string, tentativa: number): Promise<Resultado | null> {
  const r = await pool.query<{ id: string; estado: "ensaio" | "programada" }>(
    `SELECT pc.id, pc.estado FROM pedido p JOIN peca pc ON pc.ocorrencia_id = p.ocorrencia_id
      WHERE p.id = $1 AND p.estado = 'concluido' AND p.tentativas = $2`,
    [pedidoId, tentativa],
  );
  return r.rows[0] ? { pecaId: r.rows[0].id, estado: r.rows[0].estado } : null;
}

// Rede de segurança do caminho idempotente: se a pasta da peça sumiu mas a da tentativa ainda está
// no staging (rollback indevido após COMMIT incerto), põe a mídia no lugar. Depois limpa o staging.
async function garantirMidiaNoLugar(pedidoId: string, tentativa: number, pecaId: string): Promise<void> {
  try {
    const dir = dirStaging(pedidoId, tentativa);
    if (!existsSync(dirPeca(pecaId)) && existsSync(dir)) {
      for (const n of await readdir(dir)) if (n.endsWith(".tmp")) await rm(path.join(dir, n), { force: true });
      await mkdir(path.join(config.mediaDir, "pecas"), { recursive: true });
      await rename(dir, dirPeca(pecaId));
    }
  } catch {
    /* melhor esforço */
  }
  await limparStaging(pedidoId);
}

async function jaConcluida(pedidoId: string, tentativa: number): Promise<Resultado | null> {
  const ja = await pecaJaConcluida(pedidoId, tentativa);
  if (ja) await garantirMidiaNoLugar(pedidoId, tentativa, ja.pecaId);
  return ja;
}

export async function concluirPedido(pedidoId: string, tentativa: number, d: DadosConclusao): Promise<Resultado> {
  const info = await pool.query<{
    estado: string; tentativas: number; formato: Formato; modo: string; conta_id: string; ocorrencia_id: string; chave: string;
  }>(
    `SELECT p.estado, p.tentativas, s.formato, c.modo, c.id AS conta_id, o.id AS ocorrencia_id, s.chave
       FROM pedido p JOIN ocorrencia o ON o.id = p.ocorrencia_id
       JOIN slot s ON s.id = o.slot_id JOIN conta c ON c.id = s.conta_id
      WHERE p.id = $1`,
    [pedidoId],
  );
  const i = info.rows[0];
  if (!i) throw erroHttp(404, "pedido não encontrado");
  // Repetição da mesma conclusão (ex.: resposta perdida): devolve a peça já criada.
  const repetida = await jaConcluida(pedidoId, tentativa);
  if (repetida) return repetida;
  if (i.estado !== "em_execucao" || i.tentativas !== tentativa) throw erroHttp(409, MSG_TENTATIVA);

  const dir = dirStaging(pedidoId, tentativa);
  let meta: { ordem: number; tipo: TipoMidia; bytes: number; sha256: string }[];
  try {
    const nomes = (await readdir(dir).catch(() => [] as string[])).filter((n) => !n.endsWith(".tmp"));
    const arquivos: { ordem: number; tipo: TipoMidia; caminho: string }[] = [];
    for (let ordem = 1; ordem <= d.midias; ordem++) {
      const nome = nomes.find((n) => n.startsWith(`${ordem}.`));
      if (!nome) throw erroHttp(422, `mídia ${ordem} não foi enviada`);
      arquivos.push({ ordem, tipo: nome.slice(nome.indexOf(".") + 1) as TipoMidia, caminho: path.join(dir, nome) });
    }
    if (nomes.length > d.midias) throw erroHttp(422, `há mídia além das ${d.midias} declaradas`);
    if (i.formato === "reel" && !(arquivos.length === 1 && arquivos[0]!.tipo === "mp4")) {
      throw erroHttp(422, "reel precisa de exatamente 1 mp4");
    }
    if (i.formato === "carrossel" && (arquivos.length < 2 || arquivos.length > 10 || arquivos.some((a) => a.tipo === "mp4"))) {
      throw erroHttp(422, "carrossel precisa de 2 a 10 imagens");
    }
    meta = [];
    for (const a of arquivos) {
      meta.push({ ordem: a.ordem, tipo: a.tipo, bytes: (await stat(a.caminho)).size, sha256: await sha256DoArquivo(a.caminho) });
    }
  } catch (e) {
    // Uma conclusão concorrente pode ter movido a pasta no meio da leitura: se o pedido já foi
    // concluído nesta tentativa, a resposta certa é a peça existente.
    const concorrente = await jaConcluida(pedidoId, tentativa);
    if (concorrente) return concorrente;
    throw e;
  }
  const estadoPeca: "ensaio" | "programada" = i.modo === "ensaio" ? "ensaio" : "programada";

  let movidaPara: { pecaId: string; destino: string } | null = null; // se a pasta já foi para pecas/
  let resultado: Resultado & { existente?: boolean };
  try {
    resultado = await comTransacao(async (c): Promise<Resultado & { existente?: boolean }> => {
      const trava = await c.query<{ estado: string; tentativas: number; pulada: boolean }>(
        `SELECT p.estado, p.tentativas, o.pulada FROM pedido p JOIN ocorrencia o ON o.id = p.ocorrencia_id
          WHERE p.id = $1 FOR UPDATE OF p`, [pedidoId],
      );
      const t = trava.rows[0];
      if (t?.estado === "concluido" && t.tentativas === tentativa) {
        // Conclusão duplicada concorrente: a outra já criou a peça.
        const p = await c.query<{ id: string; estado: "ensaio" | "programada" }>(
          "SELECT id, estado FROM peca WHERE ocorrencia_id = $1", [i.ocorrencia_id],
        );
        if (p.rows[0]) return { pecaId: p.rows[0].id, estado: p.rows[0].estado, existente: true };
      }
      if (t?.estado !== "em_execucao" || t.tentativas !== tentativa) throw erroHttp(409, MSG_TENTATIVA);
      if (t.pulada) throw erroHttp(409, "a ocorrência foi pulada");
      let pecaId: string;
      try {
        const r = await c.query<{ id: string }>(
          "INSERT INTO peca (ocorrencia_id, estado, titulo, legenda, post, formato, design_id) VALUES ($1, $2, $3, $4, $5, $6, (SELECT design_id FROM pedido WHERE id = $7)) RETURNING id",
          [i.ocorrencia_id, estadoPeca, d.titulo, d.legenda, JSON.stringify(d.post), i.formato, pedidoId],
        );
        pecaId = r.rows[0]!.id;
      } catch (e) {
        if (ehViolacaoUnica(e)) throw erroHttp(409, "a ocorrência já tem peça");
        throw e;
      }
      for (const m of meta) {
        await c.query("INSERT INTO midia (peca_id, ordem, tipo, bytes, sha256) VALUES ($1, $2, $3, $4, $5)", [
          pecaId, m.ordem, m.tipo, m.bytes, m.sha256,
        ]);
      }
      await c.query("UPDATE pedido SET estado = 'concluido', lease_ate = NULL, erro = NULL, atualizado_em = now() WHERE id = $1", [pedidoId]);
      await registrarEvento(
        { nivel: "info", tipo: "peca_gerada", contaId: i.conta_id, pedidoId, pecaId, mensagem: `Peça de ${i.chave} gerada (${estadoPeca}): ${d.titulo}` },
        c,
      );
      // Último passo antes do COMMIT: se o rename falha, a transação desfaz tudo e a mídia fica no staging.
      for (const n of await readdir(dir)) if (n.endsWith(".tmp")) await rm(path.join(dir, n), { force: true });
      await mkdir(path.join(config.mediaDir, "pecas"), { recursive: true });
      await rename(dir, dirPeca(pecaId));
      movidaPara = { pecaId, destino: dirPeca(pecaId) };
      return { pecaId, estado: estadoPeca };
    });
  } catch (e) {
    // Erro depois de mover a pasta. Se foi o COMMIT, ele pode ter sido aplicado (a conexão caiu depois):
    // só devolve a mídia ao staging se a peça NÃO existe no banco; na dúvida, deixa onde está.
    const m = movidaPara as { pecaId: string; destino: string } | null;
    if (m) {
      const existe = await pool.query("SELECT 1 FROM peca WHERE id = $1", [m.pecaId]).then((r) => (r.rowCount ?? 0) > 0, () => true);
      if (!existe) await rename(m.destino, dir).catch(() => undefined);
    }
    throw e;
  }
  if (resultado.existente) await garantirMidiaNoLugar(pedidoId, tentativa, resultado.pecaId);
  else await limparStaging(pedidoId);
  return { pecaId: resultado.pecaId, estado: resultado.estado };
}
