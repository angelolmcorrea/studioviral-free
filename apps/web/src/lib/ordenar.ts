import type { PostComNumeros } from "./tipos.js";

export type ColunaPost = "publicadoEm" | "alcance" | "curtidas" | "comentarios" | "salvos" | "compartilhamentos" | "views";

// Cópia ordenada; nulos sempre no fim; empate pelo post mais novo.
export function ordenarPosts(posts: PostComNumeros[], coluna: ColunaPost, desc: boolean): PostComNumeros[] {
  const valor = (p: PostComNumeros): number | null => (coluna === "publicadoEm" ? Date.parse(p.publicadoEm) : p[coluna]);
  return [...posts].sort((a, b) => {
    const va = valor(a), vb = valor(b);
    if (va === null && vb === null) return Date.parse(b.publicadoEm) - Date.parse(a.publicadoEm);
    if (va === null) return 1;
    if (vb === null) return -1;
    if (va !== vb) return desc ? vb - va : va - vb;
    return Date.parse(b.publicadoEm) - Date.parse(a.publicadoEm);
  });
}
