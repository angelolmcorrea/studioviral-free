import {
  ErroTikTok, type ClienteTikTok, type ParteEnvio, type PedidoVideo, type StatusTikTok, type TokensTikTok,
} from "../src/tiktok/cliente.js";
import { definirTokenTikTok } from "../src/tiktok/token.js";
import { lerTokensTikTok } from "../src/tiktok/tokens.js";
import type { DepsTikTok } from "../src/tiktok/publicar.js";

export const TOKENS: TokensTikTok = { accessToken: "tt-acesso", refreshToken: "tt-refresh", openId: "open-1", accessExpiraEmSeg: 86_400, refreshExpiraEmSeg: 31_536_000 };

// Simula o TikTok: o post só "existe" depois da última parte; status anda numa fila (o último valor fica).
export class TikTokFalso implements ClienteTikTok {
  chamadas: string[] = [];
  privacidadesPermitidas = ["SELF_ONLY"];
  inits: PedidoVideo[] = [];
  partes: Array<{ inicio: number; fim: number; total: number }> = [];
  filaStatus: Array<{ status: StatusTikTok; motivo?: string }> = [{ status: "PUBLISH_COMPLETE" }];
  renovados: string[] = [];
  novoToken: TokensTikTok = { ...TOKENS, accessToken: "tt-acesso-2", refreshToken: "tt-refresh-2" };
  private falhas = new Map<string, Error[]>();
  private seq = 0;

  falhar(metodo: keyof ClienteTikTok, erro: Error, vezes = 1): void {
    const f = this.falhas.get(metodo) ?? [];
    for (let i = 0; i < vezes; i++) f.push(erro);
    this.falhas.set(metodo, f);
  }
  vezes(metodo: keyof ClienteTikTok): number {
    return this.chamadas.filter((c) => c === metodo).length;
  }
  private registrar(metodo: keyof ClienteTikTok): void {
    this.chamadas.push(metodo);
    const e = this.falhas.get(metodo)?.shift();
    if (e) throw e;
  }

  autorizarUrl(state: string): string {
    return `https://www.tiktok.com/v2/auth/authorize/?state=${state}`;
  }
  async trocarCodigo(code: string): Promise<TokensTikTok> {
    this.registrar("trocarCodigo");
    if (code === "recusado") throw new ErroTikTok("código recusado", "invalid_grant", 400);
    return TOKENS;
  }
  async renovar(refreshToken: string): Promise<TokensTikTok> {
    this.registrar("renovar");
    this.renovados.push(refreshToken);
    return this.novoToken;
  }
  async creatorInfo(): Promise<{ privacidades: string[] }> {
    this.registrar("creatorInfo");
    return { privacidades: this.privacidadesPermitidas };
  }
  async iniciarVideo(_t: string, p: PedidoVideo): Promise<{ publishId: string; uploadUrl: string }> {
    this.registrar("iniciarVideo");
    this.inits.push(p);
    return { publishId: `pub-${++this.seq}`, uploadUrl: "https://upload.tiktok.teste/x" };
  }
  async iniciarRascunho(): Promise<{ publishId: string; uploadUrl: string }> {
    this.registrar("iniciarRascunho");
    return { publishId: `rasc-${++this.seq}`, uploadUrl: "https://upload.tiktok.teste/x" };
  }
  async enviarParte(_u: string, p: ParteEnvio): Promise<void> {
    this.registrar("enviarParte");
    this.partes.push({ inicio: p.inicio, fim: p.fim, total: p.total });
  }
  async status(): Promise<{ status: StatusTikTok; motivo: string }> {
    this.registrar("status");
    const s = this.filaStatus.length > 1 ? this.filaStatus.shift()! : this.filaStatus[0]!;
    return { status: s.status, motivo: s.motivo ?? "" };
  }
}

export function depsTikTokTeste(tiktok: TikTokFalso): DepsTikTok {
  return { tiktok, lerToken: async (id) => (await lerTokensTikTok(id))?.accessToken ?? null, esperar: async () => {}, agora: () => new Date() };
}

export async function prepararTikTok(contaId = "outraconta", agora = new Date()): Promise<void> {
  await definirTokenTikTok(contaId, TOKENS, agora);
}
