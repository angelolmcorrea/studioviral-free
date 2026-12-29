// Tempos do relógio.
export const GERAR_ANTES_MIN = 180; // pedido de geração nasce em T-3h
export const GERAR_ANTES_ENSAIO_MIN = 120; // ensaio gera em T-2h
export const PRAZO_ANTES_MIN = 150; // pedido não pego até T-2h30 falha (no ensaio, o limite é T)
export const LEASE_MIN = 15; // prazo do worker com o pedido, renovado enquanto trabalha
export const JANELA_OCORRENCIAS_DIAS = 35; // ocorrências materializadas de hoje até hoje + 35
export const PRIORIDADE_NORMAL = 10;
export const PRIORIDADE_ENSAIO = 0; // ensaio nunca passa na frente de quem publica
export const WORKER_OFFLINE_APOS_MS = 2 * 60 * 1000;
export const RELOGIO_PARADO_APOS_MS = 3 * 60 * 1000;

// Publicação.
export const ATRASO_MAX_MIN = 60; // mais de 60 min depois do horário: não publica e avisa
export const LEASE_PUBLICACAO_MIN = 20; // maior que a espera do reel (10 min) + filhos do carrossel
export const ESPERA_FILHO_MS = 120_000;
export const ESPERA_CARROSSEL_MS = 180_000;
export const ESPERA_REEL_MS = 600_000;
export const INTERVALO_STATUS_MS = 4_000;
export const ESPERA_ANTES_DE_CONFERIR_MS = 10_000; // media_publish sem resposta: dá tempo à Meta antes de perguntar
export const PUBLICAR_MAX_TENTATIVAS = 2; // chamadas de media_publish por contêiner
export const LINK_MIDIA_MIN = 120; // link público da mídia expira em 2 h (ou ao publicar)
// Token do Instagram.
export const RENOVAR_TOKEN_DIAS = 7;
export const AVISO_TOKEN_DIAS = 14;
export const TOKEN_RETENTAR_MIN = 60;
// Avisos.
export const PEDIDO_PARADO_MIN = 10;
export const PERDIDA_AVISO_HORAS = 24; // prazo vencido há mais que isso não gera aviso (pausa/religar)
// Gerar de novo (ação do painel): folga mínima até o horário e prazo do pedido.
export const GERAR_DE_NOVO_MIN = 45;
export const GERAR_DE_NOVO_MIN_ENSAIO = 30;
export const GERAR_DE_NOVO_FOLGA_MIN = 15; // o pedido precisa terminar até T-15
// Métricas.
export const METRICAS_INTERVALO_MIN = 60; // posts recentes a cada hora; coleta que falhou retenta na hora seguinte
export const METRICAS_CONTA_HORA_SP = 6; // coleta diária da conta a partir das 06:00 de São Paulo
export const METRICAS_CONTA_DIAS = 2; // regrava ontem e anteontem: o dia anterior pode chegar incompleto às 06:00
// Os insights da conta alcançam ~30 dias para trás: na primeira coleta e após paradas, recupera-se até 28 dias.
export const METRICAS_CONTA_MAX_DIAS = 28;
export const METRICAS_POSTS_HORA_DIAS = 7; // posts com até 7 dias: a cada hora
export const METRICAS_POSTS_DIA_DIAS = 30; // de 7 a 30 dias: uma vez por dia, na coleta da conta
export const METRICAS_AVISO_HORAS = 24; // no máximo um aviso de coleta falha por conta a cada 24 h
export const METRICAS_PARADA_NUNCA_HORAS = 48; // coleta diária que nunca deu certo e falha há mais que isso vai ao celular
