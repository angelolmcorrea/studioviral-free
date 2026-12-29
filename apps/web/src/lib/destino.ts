// Navegar para o endereço em que já se está só empilharia uma entrada duplicada no histórico.
export function mesmoDestino(href: string, atual: { pathname: string; search: string }): boolean {
  return href === atual.pathname + atual.search;
}
