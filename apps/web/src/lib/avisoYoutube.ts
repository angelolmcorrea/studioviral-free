// Resultado da conexão do YouTube: o callback da API volta para /contas?youtube=<resultado>.
export type AvisoYoutube = { tom: "ok" | "erro"; texto: string };

const TEXTOS: Record<string, AvisoYoutube> = {
  ok: { tom: "ok", texto: "YouTube conectado." },
  recusado: { tom: "erro", texto: "A conexão com o YouTube foi recusada na tela do Google. Tente de novo e autorize o acesso." },
  erro: { tom: "erro", texto: "O Google não aceitou a autorização, ou a conta não tem canal do YouTube. Tente conectar de novo." },
  expirado: { tom: "erro", texto: "Essa autorização do YouTube venceu ou já foi usada. Clique em conectar de novo." },
};

export function avisoYoutube(search: string): AvisoYoutube | null {
  const v = new URLSearchParams(search).get("youtube");
  return v !== null && Object.hasOwn(TEXTOS, v) ? TEXTOS[v]! : null;
}

// Endereço sem o parâmetro, para recarregar a página não repetir o aviso.
export function semAvisoYoutube(pathname: string, search: string): string {
  const q = new URLSearchParams(search);
  q.delete("youtube");
  const s = q.toString();
  return s ? `${pathname}?${s}` : pathname;
}
