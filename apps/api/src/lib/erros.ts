// Erro com status HTTP: o error handler do app.ts devolve a mensagem quando status < 500.
export function erroHttp(status: number, mensagem: string): Error & { statusCode: number } {
  return Object.assign(new Error(mensagem), { statusCode: status });
}
