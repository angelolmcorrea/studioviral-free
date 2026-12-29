// Prazos do motor, em minutos.
export const FOLGA_PUBLICAR_MIN = 15; // peça que publica fica pronta até T-15 (mesma folga do "gerar de novo")
export const TRABALHO_MIN_MIN = 20; // menos que isso até o limite: nem começa
export const RESERVA_RENDER_MIN = 12; // a etapa 1 para a tempo de sobrar render e conferência
export const CONTEUDO_MAX_MIN = 75; // timeout da etapa 1
export const REVISAO_MAX_MIN = 25; // timeout da revisão visual
export const REVISAO_MIN_MIN = 12; // menos que isso (além do render da 2ª rodada) até o limite: entrega sem revisão
export const RENDER_MIN = 3; // o que uma rodada de render precisa; a 2ª rodada só roda se couber
export const MODELOS = {
  conteudo: { modelo: "opus", effort: "high" },
  revisao: { modelo: "opus", effort: "high" },
} as const;
// carrossel.json recusado pelo schema ganha 1 rodada de correção, se couber.
export const CORRECAO_MAX_MIN = 10;
export const CORRECAO_MIN_MIN = 5;
