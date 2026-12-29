import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { partesSP } from "../lib/datas.js";

// Fundos já usados por conta: o carrossel evita repetir um fundo em 7 dias enquanto houver outro livre.
export interface UsoFundo { fundo: string; data: string; pedido: string }
export interface EstadoFundos { usos: UsoFundo[] }
export const JANELA_DIAS = 7;
const GUARDA_DIAS = 60;
const CONTA_OK = /^[A-Za-z0-9._-]{1,60}$/;

const dia = (d: Date) => partesSP(d).data; // AAAA-MM-DD em São Paulo
const diasAtras = (agora: Date, n: number) => dia(new Date(agora.getTime() - n * 86_400_000));

// Usados na janela, do uso mais antigo para o mais novo, sem repetir nome.
export function fundosRecentes(e: EstadoFundos, agora: Date, janela = JANELA_DIAS): string[] {
  const corte = diasAtras(agora, janela);
  const ordem = e.usos.filter((u) => u.data > corte).sort((a, b) => a.data.localeCompare(b.data));
  const vistos: string[] = [];
  for (const u of ordem) {
    const i = vistos.indexOf(u.fundo);
    if (i >= 0) vistos.splice(i, 1);
    vistos.push(u.fundo);
  }
  return vistos;
}

export function registrarFundos(e: EstadoFundos, fundos: string[], agora: Date, pedido: string): EstadoFundos {
  const corte = diasAtras(agora, GUARDA_DIAS);
  const usos = e.usos.filter((u) => u.data > corte && u.pedido !== pedido);
  for (const fundo of fundos) usos.push({ fundo, data: dia(agora), pedido });
  return { usos };
}

const arquivo = (saidaDir: string, conta: string) => path.join(saidaDir, "fundos", `${conta}.json`);

export async function lerEstadoFundos(saidaDir: string, conta: string): Promise<EstadoFundos> {
  if (!CONTA_OK.test(conta)) return { usos: [] };
  try {
    const j = JSON.parse(await readFile(arquivo(saidaDir, conta), "utf8")) as Partial<EstadoFundos>;
    const usos = Array.isArray(j.usos) ? j.usos.filter((u): u is UsoFundo => !!u && typeof u.fundo === "string" && typeof u.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(u.data) && typeof u.pedido === "string") : [];
    return { usos };
  } catch {
    return { usos: [] };
  }
}

export async function gravarEstadoFundos(saidaDir: string, conta: string, e: EstadoFundos): Promise<void> {
  if (!CONTA_OK.test(conta)) return;
  const f = arquivo(saidaDir, conta);
  await mkdir(path.dirname(f), { recursive: true });
  await writeFile(`${f}.tmp`, JSON.stringify(e, null, 1), "utf8");
  await rename(`${f}.tmp`, f);
}
