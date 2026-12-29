// Uso: pnpm --filter @studioviral/api criar-usuario
// Cria o login do painel ou troca nome/senha de um existente (derruba as sessões abertas dele).
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { hashSenha } from "../src/lib/senha.js";
import { criarOuAtualizar } from "../src/db/usuarios.js";
import { pool } from "../src/db/pool.js";

const rl = createInterface({ input: stdin });
const linhas = rl[Symbol.asyncIterator]();
async function perguntar(texto: string): Promise<string> {
  stdout.write(texto);
  const { value } = await linhas.next();
  return typeof value === "string" ? value : "";
}

const login = (await perguntar("Login: ")).trim().toLowerCase();
const nome = (await perguntar("Nome: ")).trim();
const senha = await perguntar("Senha (mínimo 16 caracteres): ");
rl.close();

if (!/^[a-z0-9._-]{3,40}$/.test(login)) {
  console.error("login inválido: 3 a 40 caracteres entre a-z, 0-9, ponto, hífen e sublinhado");
  process.exit(1);
}
if (!nome || nome.length > 60) {
  console.error("nome obrigatório, até 60 caracteres");
  process.exit(1);
}
if (senha.length < 16 || senha.length > 200) {
  console.error("senha precisa ter de 16 a 200 caracteres");
  process.exit(1);
}
await criarOuAtualizar(login, nome, await hashSenha(senha));
await pool.end();
console.log(`Usuário ${login} gravado.`);
