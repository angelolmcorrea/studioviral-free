import { createHash } from "node:crypto";
import { comTransacao, pool } from "./pool.js";
import type { UsuarioAtual } from "../types.js";
import { erroHttp } from "../lib/erros.js";

// No banco fica o sha256 do token; o valor bruto só existe no cookie.
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface Usuario { id: string; login: string; nome: string; senha_hash: string; trocar_senha: boolean }

export async function buscarPorLogin(login: string): Promise<Usuario | null> {
  const r = await pool.query<Usuario>("SELECT id, login, nome, senha_hash, trocar_senha FROM usuario WHERE login = $1", [login]);
  return r.rows[0] ?? null;
}

export async function criarSessao(token: string, usuarioId: string, expiraEm: Date): Promise<void> {
  await pool.query("INSERT INTO sessao (token, usuario_id, expira_em) VALUES ($1, $2, $3)", [hashToken(token), usuarioId, expiraEm]);
}

export async function buscarUsuarioDaSessao(token: string): Promise<UsuarioAtual | null> {
  const r = await pool.query<UsuarioAtual>(
    `SELECT u.id, u.nome, u.login, u.trocar_senha AS "trocarSenha" FROM sessao s JOIN usuario u ON u.id = s.usuario_id
      WHERE s.token = $1 AND s.expira_em > now()`,
    [hashToken(token)],
  );
  return r.rows[0] ?? null;
}

export async function apagarSessao(token: string): Promise<void> {
  await pool.query("DELETE FROM sessao WHERE token = $1", [hashToken(token)]);
}

export async function removerSessoesExpiradas(): Promise<number> {
  const r = await pool.query("DELETE FROM sessao WHERE expira_em < now()");
  return r.rowCount ?? 0;
}

// Cria o usuário ou troca nome e senha; derruba as sessões abertas dele.
export async function criarOuAtualizar(login: string, nome: string, senhaHash: string): Promise<void> {
  await comTransacao(async (c) => {
    await c.query(
      `INSERT INTO usuario (login, nome, senha_hash, trocar_senha) VALUES ($1, $2, $3, false)
       ON CONFLICT (login) DO UPDATE
         SET nome = EXCLUDED.nome, senha_hash = EXCLUDED.senha_hash, trocar_senha = false`,
      [login, nome, senhaHash],
    );
    await c.query("DELETE FROM sessao WHERE usuario_id = (SELECT id FROM usuario WHERE login = $1)", [login]);
  });
}

export async function buscarSenhaHash(usuarioId: string): Promise<string | null> {
  const r = await pool.query<{ senha_hash: string }>("SELECT senha_hash FROM usuario WHERE id = $1", [usuarioId]);
  return r.rows[0]?.senha_hash ?? null;
}

// Grava a senha nova, zera a troca obrigatória e apaga as OUTRAS sessões do usuário (a atual continua).
// hashLido é o hash que a rota conferiu: se a senha mudou no meio do caminho, recusa em vez de sobrescrever.
export async function trocarSenha(usuarioId: string, novoHash: string, tokenSessaoAtual: string, hashLido: string): Promise<void> {
  await comTransacao(async (c) => {
    const r = await c.query("UPDATE usuario SET senha_hash = $2, trocar_senha = false WHERE id = $1 AND senha_hash = $3", [usuarioId, novoHash, hashLido]);
    if (r.rowCount === 0) throw erroHttp(409, "a senha mudou enquanto você a trocava; entre de novo");
    await c.query("DELETE FROM sessao WHERE usuario_id = $1 AND token <> $2", [usuarioId, hashToken(tokenSessaoAtual)]);
  });
}

export interface UsuarioDaLista { id: string; login: string; nome: string; criadoEm: Date; trocarSenha: boolean }

export async function listarUsuarios(): Promise<UsuarioDaLista[]> {
  const r = await pool.query<UsuarioDaLista>(
    `SELECT id, login, nome, criado_em AS "criadoEm", trocar_senha AS "trocarSenha" FROM usuario ORDER BY criado_em, login`,
  );
  return r.rows;
}

// Usuário novo com senha provisória (troca obrigatória no primeiro acesso). Login repetido = 409.
export async function criarUsuarioProvisorio(login: string, nome: string, senhaHash: string): Promise<string> {
  try {
    const r = await pool.query<{ id: string }>(
      "INSERT INTO usuario (login, nome, senha_hash, trocar_senha) VALUES ($1, $2, $3, true) RETURNING id",
      [login, nome, senhaHash],
    );
    return r.rows[0]!.id;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw erroHttp(409, "esse login já existe");
    throw e;
  }
}

// Nova senha provisória para outro usuário: troca obrigatória e sessões dele derrubadas. Devolve o login ou null.
export async function redefinirSenha(id: string, senhaHash: string): Promise<string | null> {
  return comTransacao(async (c) => {
    const r = await c.query<{ login: string }>(
      "UPDATE usuario SET senha_hash = $2, trocar_senha = true WHERE id = $1 RETURNING login",
      [id, senhaHash],
    );
    if (!r.rows[0]) return null;
    await c.query("DELETE FROM sessao WHERE usuario_id = $1", [id]);
    return r.rows[0].login;
  });
}

// Recusa remover a si mesmo e o último usuário. As sessões saem por ON DELETE CASCADE. Devolve o login removido.
export async function removerUsuario(id: string, quemId: string): Promise<string> {
  return comTransacao(async (c) => {
    const todos = await c.query<{ id: string; login: string }>("SELECT id, login FROM usuario FOR UPDATE");
    const alvo = todos.rows.find((u) => u.id === id);
    if (!alvo) throw erroHttp(404, "usuário não encontrado");
    if (id === quemId) throw erroHttp(409, "você não pode remover o próprio usuário");
    if (todos.rows.length <= 1) throw erroHttp(409, "não dá para remover o último usuário");
    await c.query("DELETE FROM usuario WHERE id = $1", [id]);
    return alvo.login;
  });
}
