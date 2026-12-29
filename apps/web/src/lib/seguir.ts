// Pedido para seguir quem fez o StudioViral. É um pedido, não uma trava: nada aqui confere se a pessoa seguiu mesmo.
export type Rede = "x" | "instagram";
export const REDES: ReadonlyArray<{ id: Rede; nome: string; perfil: string; url: string }> = [
  { id: "x", nome: "X", perfil: "@playerdev420", url: "https://x.com/playerdev420" },
  { id: "instagram", nome: "Instagram", perfil: "@correainfo", url: "https://www.instagram.com/correainfo/" },
];
const CHAVE = "sv:seguir";

export const lerAbertas = (v: string | null): Rede[] => REDES.map((r) => r.id).filter((id) => (v ?? "").split(",").includes(id));
export const marcarAberta = (abertas: Rede[], id: Rede): Rede[] => lerAbertas([...abertas, id].join(","));
export const liberado = (abertas: Rede[]): boolean => REDES.every((r) => abertas.includes(r.id));

// O armazenamento pode faltar ou recusar (navegação privada): sem ele, a tela volta na próxima visita.
export function abertasSalvas(): Rede[] {
  try { return lerAbertas(localStorage.getItem(CHAVE)); } catch { return []; }
}
export function salvarAbertas(abertas: Rede[]): void {
  try { localStorage.setItem(CHAVE, abertas.join(",")); } catch { /* só não lembra */ }
}
