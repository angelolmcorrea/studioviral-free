export type Tema = "light" | "dark";
const CHAVE = "sv:tema";
const COR_BARRA: Record<Tema, string> = { light: "#EEF0F3", dark: "#0F1014" };

export const lerTema = (v: string | null): Tema => (v === "dark" ? "dark" : "light");

// O armazenamento pode faltar ou recusar (navegação privada): sem ele, vale o claro.
export function temaSalvo(): Tema {
  try { return lerTema(localStorage.getItem(CHAVE)); } catch { return "light"; }
}

export function aplicarTema(t: Tema): void {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", COR_BARRA[t]);
  try { localStorage.setItem(CHAVE, t); } catch { /* só não lembra */ }
}
