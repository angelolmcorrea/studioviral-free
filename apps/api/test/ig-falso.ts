import type { FastifyInstance } from "fastify";
import { pecaDeReel, pecaPronta, vencer } from "./helpers.js";
import { reivindicarPublicacoes } from "../src/publicacao/reivindicar.js";
import { copyFile } from "node:fs/promises";
import {
  ErroIg, type ClienteIg, type MidiaRecente, type StatusContainer,
  type AlcancePorTipo, type NumerosContaIg, type NumerosPostIg, type PostIg,
} from "../src/instagram/cliente.js";
import { diaSP } from "../src/lib/datas.js";
import { lerToken } from "../src/instagram/tokens.js";
import type { DepsPublicacao } from "../src/publicacao/deps.js";
import { definirToken } from "../src/publicacao/token.js";

// Data no formato do Instagram ("2026-11-09T02:00:00+0000"), para exercitar a leitura de verdade.
export const tsIg = (d: Date = new Date()): string => `${d.toISOString().slice(0, 19)}+0000`;

// Post publicado há `idadeHoras` em relação a `agora`, no formato que a Meta devolve.
export function postFalso(id: string, idadeHoras: number, agora: Date = new Date(), tipo = "REELS"): PostIg {
  return {
    id, tipo, timestamp: tsIg(new Date(agora.getTime() - idadeHoras * 3_600_000)),
    permalink: `https://www.instagram.com/reel/${id}/`, legenda: `Legenda de ${id}`,
  };
}

// Simula a Meta: contêiner só pode ser publicado uma vez; status PUBLISHED depois de publicar.
export class IgFalso implements ClienteIg {
  chamadas: string[] = [];
  urls: string[] = [];
  legendas: string[] = [];
  // Sequência de status por contêiner; a fila anda a cada consulta e o último valor fica. Padrão: FINISHED.
  status = new Map<string, StatusContainer[]>();
  publicados = new Map<string, string>(); // contêiner -> media
  recentes: MidiaRecente[] = [];
  // Próxima publicação executa na Meta, mas a resposta se perde (queda depois de publicar).
  perderRespostaDaPublicacao = false;
  novoToken = "token-renovado";
  expiraEmSeg = 5_184_000;

  // Métricas: números por dia de São Paulo (chave = diaSP(desde)); dia sem entrada devolve zeros.
  seguidoresAgora: number | null = 64;
  contaPorDia = new Map<string, NumerosContaIg>();
  tipoPorDia = new Map<string, AlcancePorTipo>();
  diasPedidos: string[] = [];
  posts: PostIg[] = [];
  numerosPost = new Map<string, NumerosPostIg>();
  postsConsultados: string[] = [];
  private falhas = new Map<string, Error[]>();
  private legendaDe = new Map<string, string>(); // contêiner -> legenda (vira o caption do post)
  private seq = 0;

  // A próxima chamada de `metodo` lança `erro` antes de fazer qualquer coisa.
  falhar(metodo: keyof ClienteIg, erro: Error, vezes = 1): void {
    const f = this.falhas.get(metodo) ?? [];
    for (let i = 0; i < vezes; i++) f.push(erro);
    this.falhas.set(metodo, f);
  }
  vezes(metodo: keyof ClienteIg): number {
    return this.chamadas.filter((c) => c === metodo).length;
  }
  private registrar(metodo: keyof ClienteIg): void {
    this.chamadas.push(metodo);
    const f = this.falhas.get(metodo);
    if (f?.length) throw f.shift()!;
  }

  euResposta = { userId: "17840000000000004", username: "outraconta_1" };
  euErro: Error | null = null;
  async eu(_t: string) {
    this.registrar("eu");
    if (this.euErro) throw this.euErro;
    return this.euResposta;
  }
  async criarImagemCarrossel(_t: string, _ig: string, url: string) {
    this.registrar("criarImagemCarrossel");
    this.urls.push(url);
    return `filho-${++this.seq}`;
  }
  async criarCarrossel(_t: string, _ig: string, _filhos: string[], legenda: string) {
    this.registrar("criarCarrossel");
    this.legendas.push(legenda);
    const c = `carrossel-${++this.seq}`;
    this.legendaDe.set(c, legenda);
    return c;
  }
  async criarReel(_t: string, _ig: string, url: string, legenda: string) {
    this.registrar("criarReel");
    this.urls.push(url);
    this.legendas.push(legenda);
    const c = `reel-${++this.seq}`;
    this.legendaDe.set(c, legenda);
    return c;
  }
  async statusContainer(_t: string, id: string) {
    this.registrar("statusContainer");
    if (this.publicados.has(id)) return { status: "PUBLISHED" as StatusContainer, detalhe: "" };
    const fila = this.status.get(id);
    const s: StatusContainer = fila && fila.length > 1 ? fila.shift()! : (fila?.[0] ?? "FINISHED");
    return { status: s, detalhe: s === "ERROR" ? "formato de vídeo não suportado" : "" };
  }
  async publicar(_t: string, _ig: string, containerId: string) {
    this.registrar("publicar");
    if (this.publicados.has(containerId)) throw new ErroIg("Instagram API [media_publish]: já publicado (código 9007)", 9007, 400);
    const media = `media-${++this.seq}`;
    this.publicados.set(containerId, media);
    this.recentes.unshift({
      id: media, caption: this.legendaDe.get(containerId) ?? null, permalink: `https://www.instagram.com/p/${media}/`, timestamp: tsIg(),
    });
    if (this.perderRespostaDaPublicacao) {
      this.perderRespostaDaPublicacao = false;
      throw new ErroIg("Instagram API [media_publish]: sem resposta (timeout)", null, null);
    }
    return media;
  }
  async permalink(_t: string, mediaId: string) {
    this.registrar("permalink");
    return `https://www.instagram.com/p/${mediaId}/`;
  }
  async midiasRecentes(_t: string, _ig: string) {
    this.registrar("midiasRecentes");
    return this.recentes;
  }
  async seguidores(_t: string, _ig: string) {
    this.registrar("seguidores");
    return this.seguidoresAgora;
  }
  async insightsConta(_t: string, _ig: string, desde: Date, _ate: Date) {
    this.registrar("insightsConta");
    const dia = diaSP(desde);
    this.diasPedidos.push(dia);
    return this.contaPorDia.get(dia) ?? { alcance: 0, views: 0, visitasPerfil: 0, contasEngajadas: 0 };
  }
  async alcancePorTipo(_t: string, _ig: string, desde: Date, _ate: Date) {
    this.registrar("alcancePorTipo");
    return this.tipoPorDia.get(diaSP(desde)) ?? { seguidores: 0, naoSeguidores: 0 };
  }
  async listarPosts(_t: string, _ig: string, _desde: Date) {
    this.registrar("listarPosts");
    return this.posts;
  }
  async insightsPost(_t: string, mediaId: string) {
    this.registrar("insightsPost");
    this.postsConsultados.push(mediaId);
    return this.numerosPost.get(mediaId) ?? { alcance: 1, curtidas: 0, comentarios: 0, salvos: 0, compartilhamentos: 0, views: 1 };
  }
  async renovarToken(_t: string) {
    this.registrar("renovarToken");
    return { accessToken: this.novoToken, expiraEmSeg: this.expiraEmSeg };
  }
}

// Sem espera de verdade (os laços contam voltas, não relógio) e conversor que só copia (o PNG dos testes é falso).
export function depsTeste(ig: IgFalso): DepsPublicacao {
  return { ig, lerToken, converter: (o, d) => copyFile(o, d), esperar: async () => {}, agora: () => new Date() };
}

export async function prepararToken(contaId = "outraconta"): Promise<void> {
  await definirToken(contaId, `token-de-teste-${contaId}`, new Date(Date.now() + 60 * 86_400_000));
}

// Peça do Outra Conta já reivindicada (estado 'publicando'), com token pronto.
export async function publicando(app: FastifyInstance, formato: "carrossel" | "reel" = "carrossel"): Promise<string> {
  const { pecaId } = formato === "carrossel" ? await pecaPronta(app) : await pecaDeReel(app);
  await prepararToken("outraconta");
  await vencer(pecaId);
  const ids = await reivindicarPublicacoes(new Date());
  if (!ids.includes(pecaId)) throw new Error("publicando: a peça não foi reivindicada");
  return pecaId;
}
