import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { promisify } from "node:util";

// scrypt assíncrono (roda no pool de threads do libuv, não trava o event loop).
const scryptAsync = promisify(scrypt) as (
  senha: string,
  salt: Buffer,
  keylen: number,
  opcoes: ScryptOptions,
) => Promise<Buffer>;

const N = 16384, r = 8, p = 1, KEYLEN = 32;

export async function hashSenha(senha: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(senha, salt, KEYLEN, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verificarSenha(senha: string, armazenado: string): Promise<boolean> {
  const partes = armazenado.split("$");
  if (partes.length !== 6 || partes[0] !== "scrypt") return false;
  const [, sN, sr, sp, saltB64, hashB64] = partes;
  const salt = Buffer.from(saltB64!, "base64");
  const esperado = Buffer.from(hashB64!, "base64");
  const params = { N: Number(sN), r: Number(sr), p: Number(sp) };
  if (esperado.length < 16 || ![params.N, params.r, params.p].every((v) => Number.isInteger(v) && v > 0)) return false;
  let calc: Buffer;
  try {
    calc = await scryptAsync(senha, salt, esperado.length, params);
  } catch {
    return false;
  }
  return calc.length === esperado.length && timingSafeEqual(calc, esperado);
}

// Login de usuário inexistente paga o mesmo custo, para não revelar quais logins existem.
let ficticio: Promise<string> | null = null;
export function hashFicticio(): Promise<string> {
  ficticio ??= hashSenha(randomBytes(24).toString("base64"));
  return ficticio;
}
