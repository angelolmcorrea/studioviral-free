export interface EntradaConfig {
  prod: boolean;
  publicBaseUrl: string;
  healthcheckUrl: string;
}

// Validação que só depende dos valores (sem ler o ambiente), para ser testável. Devolve a mensagem de erro ou null.
export function erroDeConfig(c: EntradaConfig): string | null {
  if (c.prod && !c.publicBaseUrl) {
    return "PUBLIC_BASE_URL não definido em produção: a Meta não teria de onde buscar a mídia";
  }
  // A URL é segredo (quem a conhece derruba o alerta): a mensagem nunca a repete.
  if (c.healthcheckUrl && !/^https:\/\/[^/\s]+(\/\S*)?$/.test(c.healthcheckUrl)) {
    return "HEALTHCHECK_URL inválido (esperado https://...)";
  }
  return null;
}
