export type Papel = "publico" | "painel" | "worker";

export interface UsuarioAtual {
  id: string;
  nome: string;
  login: string;
  trocarSenha: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    usuario?: UsuarioAtual;
  }
  // Papel exigido pela rota; declarado em cada rota de /api e conferido por lib/gate.ts.
  interface FastifyContextConfig {
    papel?: Papel;
  }
}
