export const SENHA_MIN = 16;
export const SENHA_MAX = 200;

export function validarSenhaNova(nova: string, atual: string, repetida: string): string | null {
  if (nova.length < SENHA_MIN || nova.length > SENHA_MAX) return `A nova senha precisa ter de ${SENHA_MIN} a ${SENHA_MAX} caracteres.`;
  if (nova === atual) return "A nova senha precisa ser diferente da atual.";
  if (nova !== repetida) return "As senhas novas não conferem.";
  return null;
}

export function validarLogin(login: string): string | null {
  return /^[a-z0-9._-]{3,40}$/.test(login) ? null : "Login: 3 a 40 caracteres entre a-z minúsculos, 0-9, ponto, hífen e sublinhado (sem @).";
}

export function validarSenhaProvisoria(s: string): string | null {
  return s.length >= SENHA_MIN && s.length <= SENHA_MAX ? null : `A senha provisória precisa ter de ${SENHA_MIN} a ${SENHA_MAX} caracteres.`;
}

// Token colado e validade restante em dias (vazio = 60, o de um token recém-gerado).
export function validarTokenForm(tokenBruto: string, diasBrutos: string): { erro: string | null; token: string; dias: number } {
  const token = tokenBruto.trim();
  const dias = diasBrutos.trim() === "" ? 60 : Number(diasBrutos.replace(",", "."));
  if (!/^[A-Za-z0-9_.|=-]{20,512}$/.test(token)) {
    return { erro: "O token parece inválido (20 a 512 caracteres, sem espaços).", token, dias };
  }
  if (!Number.isInteger(dias) || dias < 1 || dias > 60) return { erro: "Dias para vencer: número inteiro de 1 a 60.", token, dias };
  return { erro: null, token, dias };
}

export function validarContaNova(id: string, nome: string, cor: string): string | null {
  if (!/^[a-z0-9-]{2,30}$/.test(id)) return "Id: 2 a 30 caracteres entre a-z minúsculos, 0-9 e hífen.";
  if (!nome.trim() || nome.trim().length > 60) return "Nome obrigatório, até 60 caracteres.";
  if (!/^#[0-9A-Fa-f]{6}$/.test(cor)) return "Cor no formato #RRGGBB.";
  return null;
}

const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"; // sem 0 O 1 l I

// Senha aleatória para a provisória. Descarta bytes acima do maior múltiplo de 56 para não enviesar o sorteio.
export function gerarSenha(
  bytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
  tamanho = 24,
): string {
  const limite = 256 - (256 % ALFABETO.length);
  let saida = "";
  while (saida.length < tamanho) {
    for (const b of bytes(tamanho * 2)) {
      if (b < limite && saida.length < tamanho) saida += ALFABETO[b % ALFABETO.length];
    }
  }
  return saida;
}
