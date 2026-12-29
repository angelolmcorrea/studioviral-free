import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";

import { mesmoDestino } from "./destino";

const EVENTO = "sv:navegou";

export function navegar(href: string, substituir = false): void {
  if (mesmoDestino(href, location)) return; // mesmo endereço: sem entrada duplicada no histórico
  if (substituir) history.replaceState(null, "", href);
  else history.pushState(null, "", href);
  window.dispatchEvent(new Event(EVENTO));
  window.scrollTo(0, 0);
}

export function useLocalizacao(): { pathname: string; search: string } {
  const ler = () => ({ pathname: location.pathname, search: location.search });
  const [loc, setLoc] = useState(ler);
  useEffect(() => {
    const atualizar = () => setLoc(ler());
    window.addEventListener("popstate", atualizar);
    window.addEventListener(EVENTO, atualizar);
    return () => {
      window.removeEventListener("popstate", atualizar);
      window.removeEventListener(EVENTO, atualizar);
    };
  }, []);
  return loc;
}

// <a> de verdade (abre em nova aba com Ctrl/meio); clique simples navega sem recarregar.
export function Link({ href, onClick, target, download, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const aoClicar = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if ((target && target !== "_self") || download !== undefined) return;
    e.preventDefault();
    navegar(href);
  };
  return <a href={href} onClick={aoClicar} target={target} download={download} {...resto} />;
}
