// Resultado da conexão do TikTok: o callback da API volta para /contas?tiktok=<resultado>.
export type AvisoTikTok = { tom: "ok" | "erro"; texto: string };

const TEXTOS: Record<string, AvisoTikTok> = {
  ok: { tom: "ok", texto: "TikTok conectado." },
  recusado: { tom: "erro", texto: "A conexão com o TikTok foi recusada na tela do TikTok. Tente de novo e autorize o acesso." },
  erro: { tom: "erro", texto: "O TikTok não aceitou a autorização. Tente conectar de novo." },
  expirado: { tom: "erro", texto: "Essa autorização do TikTok venceu ou já foi usada. Clique em conectar de novo." },
};

export function avisoTikTok(search: string): AvisoTikTok | null {
  const v = new URLSearchParams(search).get("tiktok");
  return v !== null && Object.hasOwn(TEXTOS, v) ? TEXTOS[v]! : null;
}

// Endereço sem o parâmetro, para recarregar a página não repetir o aviso.
export function semAvisoTikTok(pathname: string, search: string): string {
  const q = new URLSearchParams(search);
  q.delete("tiktok");
  const s = q.toString();
  return s ? `${pathname}?${s}` : pathname;
}
