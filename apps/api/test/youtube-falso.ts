import {
  ErroYoutube, type CanalYoutube, type EstatisticasYoutube, type ClienteYoutube, type ParteEnvioYt, type PedidoVideoYt, type ProgressoSessao, type TokensYoutube,
} from "../src/youtube/cliente.js";
import { definirTokenYoutube } from "../src/youtube/token.js";
import { lerTokensYoutube } from "../src/youtube/tokens.js";
import type { DepsYoutube } from "../src/youtube/publicar.js";

export const TOKENS: TokensYoutube & { refreshToken: string } = { accessToken: "yt-acesso", refreshToken: "yt-refresh", accessExpiraEmSeg: 3600 };
export const CANAL: CanalYoutube = { id: "UC-teste", nome: "Canal de Teste" };

// Simula o YouTube: o vídeo só "existe" quando os bytes todos chegam; falhas e fila de respostas por método.
export class YoutubeFalso implements ClienteYoutube {
  chamadas: string[] = [];
  sessoes: PedidoVideoYt[] = [];
  partes: Array<{ inicio: number; fim: number; total: number }> = [];
  recebidos = 0; // bytes que o "servidor" já tem da sessão
  privacidadeFinal = "private"; // o que o Google devolve (sem auditoria ele força private)
  renovados: string[] = [];
  estatisticasPorVideo = new Map<string, EstatisticasYoutube>(); // o que o "YouTube" responde por vídeo
  lotes: string[][] = []; // ids de cada chamada de estatisticas
  revogados: string[] = [];
  escopoFaltando = false; // simula o usuário desmarcando youtube.upload na tela do Google
  novoAcesso: TokensYoutube = { accessToken: "yt-acesso-2", refreshToken: null, accessExpiraEmSeg: 3600 };
  private falhas = new Map<string, Error[]>();

  falhar(metodo: keyof ClienteYoutube, erro: Error, vezes = 1): void {
    const f = this.falhas.get(metodo) ?? [];
    for (let i = 0; i < vezes; i++) f.push(erro);
    this.falhas.set(metodo, f);
  }
  vezes(metodo: keyof ClienteYoutube): number {
    return this.chamadas.filter((c) => c === metodo).length;
  }
  private registrar(metodo: keyof ClienteYoutube): void {
    this.chamadas.push(metodo);
    const e = this.falhas.get(metodo)?.shift();
    if (e) throw e;
  }

  autorizarUrl(state: string): string {
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`;
  }
  async trocarCodigo(code: string): Promise<TokensYoutube & { refreshToken: string }> {
    this.registrar("trocarCodigo");
    if (code === "recusado") throw new ErroYoutube("código recusado", "invalid_grant", 400);
    if (this.escopoFaltando) throw new ErroYoutube("permissão de upload não concedida", "escopo_insuficiente", 200);
    return TOKENS;
  }
  async renovar(refreshToken: string): Promise<TokensYoutube> {
    this.registrar("renovar");
    this.renovados.push(refreshToken);
    return this.novoAcesso;
  }
  async canal(): Promise<CanalYoutube> {
    this.registrar("canal");
    return CANAL;
  }
  async estatisticas(_t: string, ids: string[]): Promise<Map<string, EstatisticasYoutube>> {
    this.registrar("estatisticas");
    this.lotes.push(ids);
    const m = new Map<string, EstatisticasYoutube>();
    for (const id of ids) {
      const s = this.estatisticasPorVideo.get(id);
      if (s) m.set(id, s);
    }
    return m;
  }
  async revogar(token: string): Promise<void> {
    this.registrar("revogar");
    this.revogados.push(token);
  }
  async abrirSessao(_t: string, p: PedidoVideoYt): Promise<string> {
    this.registrar("abrirSessao");
    this.sessoes.push(p);
    this.recebidos = 0;
    return `https://upload.youtube.teste/sessao-${this.sessoes.length}`;
  }
  modoParte: "normal" | "sem_progresso" | "excesso" = "normal";
  private progresso(total: number): ProgressoSessao {
    return this.recebidos >= total
      ? { completo: true, videoId: "VID-1", privacidade: this.privacidadeFinal }
      : { completo: false, recebidos: this.recebidos };
  }
  async consultarSessao(_u: string, tamanho: number): Promise<ProgressoSessao> {
    this.registrar("consultarSessao");
    return this.progresso(tamanho);
  }
  async enviarParte(_u: string, p: ParteEnvioYt): Promise<ProgressoSessao> {
    this.registrar("enviarParte");
    this.partes.push({ inicio: p.inicio, fim: p.fim, total: p.total });
    if (this.modoParte === "sem_progresso") return { completo: false, recebidos: this.recebidos };
    if (this.modoParte === "excesso") return { completo: false, recebidos: p.total };
    this.recebidos = p.fim + 1;
    return this.progresso(p.total);
  }
}

export function depsYoutubeTeste(youtube: YoutubeFalso, agora: () => Date = () => new Date()): DepsYoutube {
  return { youtube, agora };
}

export async function prepararYoutube(contaId = "outraconta", agora = new Date()): Promise<void> {
  await definirTokenYoutube(contaId, TOKENS, CANAL, agora);
}

export const lerAcesso = async (id: string): Promise<string | null> => (await lerTokensYoutube(id))?.accessToken ?? null;
