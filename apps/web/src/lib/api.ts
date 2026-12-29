import type { AssetConta, FichaConta, IdentidadeConta, PerfilConta, Conta, Design, PadraoDesign, DadosDesign, Formato, ConversaChat, MensagemChat, DadosSlot, Dia, Eu, ItemCronograma, Modo, Peca, PostComNumeros, Resumo, Slot, Sistema, UsuarioPainel, VideoYoutube } from "./tipos";

export class ApiError extends Error {
  constructor(public readonly status: number, mensagem: string) {
    super(mensagem);
    this.name = "ApiError";
  }
}

const TIMEOUT_MS = 20_000;

// Qualquer 401 (menos o do próprio login) avisa o App: a sessão caiu e a tela volta ao login.
const ouvintes = new Set<() => void>();
export function aoNaoAutenticado(cb: () => void): () => void {
  ouvintes.add(cb);
  return () => {
    ouvintes.delete(cb);
  };
}

async function req<T>(metodo: string, url: string, corpo?: unknown): Promise<T> {
  const init: RequestInit = { method: metodo, credentials: "same-origin", signal: AbortSignal.timeout(TIMEOUT_MS) };
  if (corpo !== undefined) {
    init.body = JSON.stringify(corpo);
    init.headers = { "content-type": "application/json" };
  }
  const r = await fetch(url, init);
  if (!r.ok) {
    if (r.status === 401 && url !== "/api/login") ouvintes.forEach((cb) => cb());
    let msg = r.statusText;
    try {
      msg = ((await r.json()) as { error?: string }).error ?? msg;
    } catch {
      // corpo não-JSON: fica o statusText
    }
    throw new ApiError(r.status, msg || `HTTP ${r.status}`);
  }
  if (r.status === 204) return undefined as T;
  return (await r.json()) as T;
}

const enc = encodeURIComponent;

export const api = {
  login: (login: string, senha: string) => req<{ ok: true }>("POST", "/api/login", { login, senha }),
  logout: () => req<void>("POST", "/api/logout"),
  me: () => req<Eu>("GET", "/api/me"),

  contas: () => req<{ contas: Conta[] }>("GET", "/api/contas").then((r) => r.contas),
  perfil: (contaId: string) => req<PerfilConta>("GET", `/api/contas/${enc(contaId)}/perfil`),
  salvarPerfil: (contaId: string, identidade: IdentidadeConta, ficha: FichaConta) =>
    req<PerfilConta>("PUT", `/api/contas/${enc(contaId)}/perfil`, { identidade, ficha }),
  criarDocumento: (contaId: string, titulo: string, conteudoMd: string, ordem: number) =>
    req<{ id: string }>("POST", `/api/contas/${enc(contaId)}/documentos`, { titulo, conteudoMd, ordem }),
  editarDocumento: (contaId: string, id: string, titulo: string, conteudoMd: string, ordem: number) =>
    req<{ ok: true }>("PUT", `/api/contas/${enc(contaId)}/documentos/${enc(id)}`, { titulo, conteudoMd, ordem }),
  lerDocumento: (contaId: string, id: string) =>
    req<{ titulo: string; conteudoMd: string; ordem: number }>("GET", `/api/contas/${enc(contaId)}/documentos/${enc(id)}`),
  removerDocumento: (contaId: string, id: string) => req<{ ok: true }>("DELETE", `/api/contas/${enc(contaId)}/documentos/${enc(id)}`),
  removerAsset: (contaId: string, id: string) => req<{ ok: true }>("DELETE", `/api/contas/${enc(contaId)}/assets/${enc(id)}`),
  // Corpo binário: o req() só manda JSON.
  enviarAsset: async (contaId: string, tipo: "logo" | "avatar" | "fundo", arquivo: File) => {
    const r = await fetch(`/api/contas/${enc(contaId)}/assets?tipo=${tipo}`, {
      method: "POST", credentials: "same-origin", body: arquivo, headers: { "content-type": arquivo.type || "application/octet-stream" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) {
      if (r.status === 401) ouvintes.forEach((cb) => cb());
      let msg = r.statusText;
      try { msg = ((await r.json()) as { error?: string }).error ?? msg; } catch { /* corpo não-JSON */ }
      throw new ApiError(r.status, msg || `HTTP ${r.status}`);
    }
    return ((await r.json()) as { asset: AssetConta }).asset;
  },
  urlAsset: (contaId: string, id: string) => `/api/contas/${enc(contaId)}/assets/${enc(id)}`,
  conectarTikTok: (contaId: string) => req<{ url: string }>("POST", `/api/contas/${enc(contaId)}/tiktok/conectar`),
  conectarYoutube: (contaId: string) => req<{ url: string }>("POST", `/api/contas/${enc(contaId)}/youtube/conectar`),
  desconectarYoutube: (contaId: string) => req<{ ok: true }>("POST", `/api/contas/${enc(contaId)}/youtube/desconectar`),
  videosYoutube: (conta: string, dias: number) =>
    req<{ videos: VideoYoutube[] }>("GET", `/api/metricas/youtube?conta=${enc(conta)}&dias=${dias}`).then((r) => r.videos),
  // XHR em vez de fetch: só ele dá o progresso do envio. Arquivo grande, então sem o TIMEOUT_MS de 20 s.
  importarVideo: (contaId: string, arquivo: File, cabecalhos: Record<string, string>, aoProgredir: (frac: number) => void) =>
    new Promise<{ pecaId: string; ocorrenciaId: string; repetido: boolean }>((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open("POST", `/api/contas/${enc(contaId)}/importar-video`);
      x.withCredentials = true;
      for (const [k, v] of Object.entries(cabecalhos)) x.setRequestHeader(k, v);
      x.upload.onprogress = (ev) => {
        if (ev.lengthComputable) aoProgredir(ev.loaded / ev.total);
      };
      x.onerror = () => reject(new ApiError(0, "falha de rede no envio"));
      x.onload = () => {
        if (x.status === 401) ouvintes.forEach((cb) => cb());
        let corpo: { error?: string; pecaId?: string; ocorrenciaId?: string; repetido?: boolean } = {};
        try {
          corpo = JSON.parse(x.responseText);
        } catch {
          // corpo não-JSON
        }
        if (x.status >= 200 && x.status < 300) resolve(corpo as { pecaId: string; ocorrenciaId: string; repetido: boolean });
        else reject(new ApiError(x.status, corpo.error ?? (x.statusText || `HTTP ${x.status}`)));
      };
      x.send(arquivo);
    }),
  sistema: () => req<Sistema>("GET", "/api/sistema"),
  cronograma: (de: string, ate: string, conta: string | null) =>
    req<{ itens: ItemCronograma[] }>("GET", `/api/cronograma?de=${de}&ate=${ate}${conta ? `&conta=${enc(conta)}` : ""}`).then((r) => r.itens),
  resumo: (conta: string, dias: 7 | 14 | 30) => req<Resumo>("GET", `/api/metricas/resumo?conta=${enc(conta)}&dias=${dias}`),

  peca: (id: string) => req<{ peca: Peca }>("GET", `/api/pecas/${enc(id)}`).then((r) => r.peca),
  urlMidia: (id: string, ordem: number) => `/api/pecas/${enc(id)}/midia/${ordem}`,

  moverOcorrencia: (id: string, horario: string) => req<{ ok: true }>("PATCH", `/api/ocorrencias/${enc(id)}`, { horario }),
  // Edita o pedido da vaga sem peça: `briefing` (null remove o tema da vaga da grade), `formato` (só avulsa) e/ou `horario`.
  editarOcorrencia: (id: string, m: { briefing?: string | null; formato?: "carrossel" | "reel"; horario?: string }) =>
    req<{ ok: true }>("PATCH", `/api/ocorrencias/${enc(id)}`, m),
  // Apaga a peça ainda não publicada (se houver) e tira a ocorrência do cronograma.
  descartar: (ocorrenciaId: string) => req<{ ok: true }>("POST", `/api/ocorrencias/${enc(ocorrenciaId)}/descartar`),
  // `horario` (ISO) só quando o original já não dá tempo de gerar; a API aceita e move a ocorrência.
  gerarDeNovo: (ocorrenciaId: string, horario?: string) =>
    req<{ ok: true }>("POST", `/api/ocorrencias/${enc(ocorrenciaId)}/gerar-de-novo`, horario ? { horario } : undefined),
  // Peça avulsa (fora da grade). `chave` é a chave de idempotência: a mesma chave devolve a mesma peça.
  criarAvulso: (d: { contaId: string; formato: "carrossel" | "reel"; horario: string; briefing: string; chave: string; designId?: string | null }) =>
    req<{ ocorrenciaId: string; repetido: boolean }>("POST", "/api/pedidos-avulsos", d),
  vetar: (id: string) => req<{ ok: true }>("POST", `/api/pecas/${enc(id)}/vetar`),
  publicarAgora: (id: string) => req<{ ok: true }>("POST", `/api/pecas/${enc(id)}/publicar-agora`),
  reprogramar: (id: string, horario: string) => req<{ ok: true }>("POST", `/api/pecas/${enc(id)}/reprogramar`, { horario }),
  conferido: (id: string, saiu: boolean, permalink?: string) =>
    req<{ ok: true }>("POST", `/api/pecas/${enc(id)}/conferido`, permalink ? { saiu, permalink } : { saiu }),

  alterarModo: (id: string, modo: Modo) => req<{ ok: true; cancelados: number }>("PATCH", `/api/contas/${enc(id)}`, { modo }),
  slots: (conta: string) => req<{ slots: Slot[] }>("GET", `/api/contas/${enc(conta)}/slots`).then((r) => r.slots),
  criarSlot: (conta: string, d: DadosSlot) => req<{ slot: Slot }>("POST", `/api/contas/${enc(conta)}/slots`, d).then((r) => r.slot),
  editarSlot: (id: string, d: Partial<DadosSlot>) => req<{ slot: Slot }>("PATCH", `/api/slots/${enc(id)}`, d).then((r) => r.slot),
  designs: (f?: { conta?: string; formato?: Formato }) => {
    const q = new URLSearchParams();
    if (f?.conta) q.set("conta", f.conta);
    if (f?.formato) q.set("formato", f.formato);
    return req<{ designs: Design[]; padroes: PadraoDesign[] }>("GET", `/api/designs${q.toString() ? `?${q.toString()}` : ""}`);
  },
  criarDesign: (d: DadosDesign) => req<{ design: Design }>("POST", "/api/designs", d).then((r) => r.design),
  editarDesign: (id: string, d: DadosDesign) => req<{ design: Design }>("PUT", `/api/designs/${enc(id)}`, d).then((r) => r.design),
  arquivarDesign: (id: string) => req<{ ok: true }>("DELETE", `/api/designs/${enc(id)}`),
  regerarMiniatura: (id: string) => req<{ ok: true }>("POST", `/api/designs/${enc(id)}/miniatura`),
  padraoDaConta: (conta: string, formato: Formato, designId: string) =>
    req<{ ok: true }>("PUT", `/api/contas/${enc(conta)}/design-padrao`, { formato, designId }),
  designDoSlot: (slotId: string, designId: string | null) => req<{ ok: true }>("PUT", `/api/slots/${enc(slotId)}/design`, { designId }),
  designDaOcorrencia: (id: string, designId: string | null) => req<{ ok: true }>("PUT", `/api/ocorrencias/${enc(id)}/design`, { designId }),
  diario: (conta: string, de: string, ate: string) =>
    req<{ dias: Dia[] }>("GET", `/api/metricas/diario?conta=${enc(conta)}&de=${de}&ate=${ate}`).then((r) => r.dias),
  posts: (conta: string, dias: number) =>
    req<{ posts: PostComNumeros[] }>("GET", `/api/metricas/posts?conta=${enc(conta)}&dias=${dias}`).then((r) => r.posts),

  trocarSenha: (atual: string, nova: string) => req<{ ok: true }>("POST", "/api/senha", { atual, nova }),
  usuarios: () => req<{ usuarios: UsuarioPainel[] }>("GET", "/api/usuarios").then((r) => r.usuarios),
  // senhaAtual: a senha de quem age (a API exige nas três; erro 422 "a sua senha está incorreta").
  criarUsuario: (login: string, nome: string, senha: string, senhaAtual: string) =>
    req<{ usuario: { id: string; login: string; nome: string } }>("POST", "/api/usuarios", { login, nome, senha, senhaAtual }).then((r) => r.usuario),
  redefinirSenhaDe: (id: string, senha: string, senhaAtual: string) => req<{ ok: true }>("POST", `/api/usuarios/${enc(id)}/senha`, { senha, senhaAtual }),
  // O DELETE leva corpo JSON ({ senhaAtual }): o `req` envia corpo em qualquer método.
  removerUsuario: (id: string, senhaAtual: string) => req<void>("DELETE", `/api/usuarios/${enc(id)}`, { senhaAtual }),
  importarToken: (conta: string, token: string, dias: number) =>
    req<{ ok: true; expiraEm: string }>("POST", `/api/contas/${enc(conta)}/token`, { token, dias }),
  criarContaTikTok: (d: { id: string; nome: string; cor: string }) =>
    req<{ conta: { id: string; handle: string } }>("POST", "/api/contas/tiktok", d).then((r) => r.conta),
  criarConta: (d: { token: string; dias: number; id: string; nome: string; cor: string }) =>
    req<{ conta: { id: string; nome: string; handle: string; cor: string; modo: string } }>("POST", "/api/contas", d).then((r) => r.conta),
  conversaAtual: (conta: string) => req<{ conversa: ConversaChat | null }>("GET", `/api/conversas/atual?conta=${enc(conta)}`).then((r) => r.conversa),
  abrirConversa: (contaId: string) => req<{ conversa: ConversaChat }>("POST", "/api/conversas", { contaId }).then((r) => r.conversa),
  conversa: (id: string) => req<{ conversa: ConversaChat }>("GET", `/api/conversas/${enc(id)}`).then((r) => r.conversa),
  enviarMensagem: (id: string, texto: string) => req<{ mensagem: MensagemChat }>("POST", `/api/conversas/${enc(id)}/mensagens`, { texto }).then((r) => r.mensagem),
  encerrarConversa: (id: string) => req<{ ok: true }>("POST", `/api/conversas/${enc(id)}/encerrar`),
};
