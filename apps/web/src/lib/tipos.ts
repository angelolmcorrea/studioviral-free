// Espelho das respostas da API (apps/api/src/db/painel.ts, contas.ts, metricas/leitura.ts). Datas chegam como string ISO.
export type Modo = "ensaio" | "direto" | "veto" | "aprovar" | "desligado";
export type Formato = "carrossel" | "reel";
export type EstadoOcorrencia =
  | "vaga" | "gerando" | "ensaio" | "programada" | "publicando" | "publicada"
  | "falhou" | "vetada" | "pulada" | "perdida";

export interface Eu { id: string; nome: string; login: string; trocarSenha: boolean }
export interface UsuarioPainel { id: string; login: string; nome: string; criadoEm: string; trocarSenha: boolean }

export interface Conta {
  id: string; nome: string; handle: string; cor: string; modo: Modo; ativa: boolean;
  tokenEstado: "ausente" | "ok" | "invalido"; tokenExpiraEm: string | null;
  plataforma?: "instagram" | "tiktok"; tiktokEstado?: "ausente" | "ok" | "invalido"; tiktokRefreshExpiraEm?: string | null;
  youtubeEstado?: "ausente" | "ok" | "invalido"; youtubeCanalNome?: string | null;
}

export interface ItemCronograma {
  id: string;
  conta: { id: string; nome: string; cor: string };
  slot: { chave: string; formato: Formato; pilar: string; hora: string };
  dataOriginal: string;
  horario: string;
  estado: EstadoOcorrencia;
  pecaId: string | null;
  titulo: string | null;
  erro: string | null;
  conferirAMao: boolean;
  avulsa?: boolean;
  briefing?: string | null;
  permalink?: string | null;
  designId?: string | null; // escolha da própria ocorrência
  designSlotId?: string | null; // escolha do slot
}

export interface Peca {
  id: string; estado: EstadoOcorrencia; titulo: string | null; legenda: string | null; post: unknown;
  erro: string | null; permalink: string | null; publicadaEm: string | null;
  publicarEm: string | null; conferirAMao: boolean;
  ocorrencia: { id: string; horario: string; briefing?: string | null };
  slot: { chave: string; formato: Formato; pilar: string };
  conta: { id: string; nome: string; cor: string };
  midias: { ordem: number; tipo: "png" | "jpeg" | "mp4"; bytes: number }[];
  design?: { id: string; nome: string } | null;
}

export interface Sistema {
  worker: { vistoEm: string | null; versao: string | null; online: boolean; desativado?: boolean };
  relogio: { ultimaVolta: string | null; online: boolean; falhando: boolean; ultimoErro: string | null };
  pedidos: {
    id: string; estado: string; tentativas: number; erro: string | null; disponivelEm: string; prazoLimite: string;
    atualizadoEm: string; chave: string; contaId: string; horario: string;
  }[];
  eventos: Evento[];
}

export type Metrica = "alcance" | "views" | "visitasPerfil" | "contasEngajadas";
export interface Totais {
  alcance: number | null; views: number | null; visitasPerfil: number | null; contasEngajadas: number | null;
  diasComDado: Record<Metrica, number>;
}
export interface Resumo {
  conta: string; dias: number;
  periodo: { de: string; ate: string; totais: Totais };
  anterior: { de: string; ate: string; totais: Totais };
  seguidores: { atual: number | null; antes: number | null };
}

export interface Slot {
  id: string; contaId: string; chave: string; diaSemana: number; hora: string; formato: Formato; pilar: string; ativo: boolean; designId: string | null;
}
export interface DadosSlot { diaSemana: number; hora: string; formato: Formato; pilar: string; ativo: boolean }

export type Motor = "carrossel";
export type CoresDesign = "conta" | "design" | "so_destaque";
export type FontesDesign = "conta" | "design";
export type ExigenciaDesign = "avatar" | "logo" | "fundos";
export type EstadoMiniatura = "pendente" | "gerando" | "pronta" | "falhou";
export interface Design {
  id: string; nome: string; descricao: string; motor: Motor; formato: Formato; instrucoesMd: string;
  contasPermitidas: string[] | null;
  cores: CoresDesign; fontes: FontesDesign; exige: ExigenciaDesign[];
  miniaturaEstado: EstadoMiniatura; miniaturaMotivo: string | null; arquivado: boolean; atualizadoEm: string;
}
export interface PadraoDesign { contaId: string; formato: Formato; designId: string }
export interface DadosDesign {
  nome: string; descricao: string; motor: Motor; formato: Formato; instrucoesMd: string;
  contasPermitidas: string[] | null;
  cores: CoresDesign; fontes: FontesDesign; exige: ExigenciaDesign[];
}

export interface Dia {
  dia: string; seguidores: number | null; alcance: number | null; alcanceSeguidores: number | null;
  alcanceNaoSeguidores: number | null; views: number | null; visitasPerfil: number | null; contasEngajadas: number | null;
}
export interface VideoYoutube {
  pecaId: string; videoId: string; privacidade: string | null; publicadoEm: string; legenda: string | null;
  views: number | null; curtidas: number | null; comentarios: number | null; coletadoEm: string | null;
}

export interface PostComNumeros {
  mediaId: string; tipo: string; publicadoEm: string; permalink: string | null; legenda: string | null; pecaId: string | null;
  alcance: number | null; curtidas: number | null; comentarios: number | null; salvos: number | null;
  compartilhamentos: number | null; views: number | null; coletadoEm: string | null;
}
export interface Evento {
  id: string; em: string; nivel: "info" | "aviso" | "erro"; tipo: string; contaId: string | null;
  pedidoId: string | null; pecaId: string | null; mensagem: string;
}

export type TurnoEstado = "pendente" | "em_execucao" | "respondido" | "falhou";

export interface PedidoPronto {
  formato: Formato;
  dia: string;
  hora: string;
  tema: string;
  horario: string;
}

export interface MensagemChat {
  id: number;
  papel: "usuario" | "agente";
  texto: string;
  turno: TurnoEstado | null;
  pedidoPronto: PedidoPronto | null;
  criadaEm: string;
}

export interface ConversaChat {
  id: string;
  contaId: string;
  mensagens: MensagemChat[];
}

export interface IdentidadeConta { corFundo: string; corTexto: string; corDestaque: string; corDestaque2: string; corNeutro: string; fonteTitulo: string; fonteCorpo: string }
export interface FichaConta { publico: string; tom: string; proibido: string; cta: string; idioma: string; assinatura?: string }
export interface DocumentoConta { id: string; titulo: string; ordem: number; bytes: number; atualizadoEm: string }
export interface AssetConta { id: string; tipo: "logo" | "avatar" | "fundo"; mime: string; bytes: number; largura: number; altura: number; criadoEm: string }
export interface PerfilConta {
  identidade: IdentidadeConta | null; ficha: FichaConta | null;
  documentos: DocumentoConta[]; assets: AssetConta[];
  completo: boolean; faltando: Array<"ficha" | "identidade" | "logo">;
}
