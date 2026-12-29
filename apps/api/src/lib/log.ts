// O token do link público de mídia é a credencial da Meta para buscar o arquivo: não pode ir para o log.
const PREFIXO_MIDIA = "/api/publico/midia/";

// O callback OAuth (YouTube e TikTok) traz code e state na query: ambos são credenciais de uso único.
const PARAM_OAUTH = /([?&](?:code|state)=)[^&#]*/g;

export function redigirUrl(url: string): string {
  url = url.replace(PARAM_OAUTH, "$1[oculto]");
  const i = url.indexOf(PREFIXO_MIDIA);
  if (i < 0) return url;
  const ini = i + PREFIXO_MIDIA.length;
  const fim = url.slice(ini).search(/[?#]/);
  return url.slice(0, ini) + "[link]" + (fim < 0 ? "" : url.slice(ini + fim));
}
