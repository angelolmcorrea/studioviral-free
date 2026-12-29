import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { MODOS_DA_TELA, ROTULO_MODO } from "../lib/contas";
import { proximoIndice, rotuloCurto } from "../lib/menuModo";
import type { Conta, Modo } from "../lib/tipos";
import { Botao } from "./ui";

export function MenuModo({ conta, ocupado, aoConfirmar }: { conta: Conta; ocupado: boolean; aoConfirmar: (m: Modo) => Promise<void> }) {
  const [aberto, setAberto] = useState(false);
  const [pendente, setPendente] = useState<Modo | null>(null);
  const raiz = useRef<HTMLDivElement>(null);
  const gatilho = useRef<HTMLButtonElement>(null);
  const opcoes = useRef<(HTMLLIElement | null)[]>([]);
  const idLista = useId();
  const modos = MODOS_DA_TELA;

  const fechar = (devolverFoco: boolean) => {
    setAberto(false);
    if (devolverFoco) gatilho.current?.focus();
  };

  useEffect(() => {
    if (!aberto) return;
    opcoes.current[Math.max(0, modos.indexOf(conta.modo))]?.focus();
    const fora = (e: MouseEvent) => {
      if (!raiz.current?.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const escolher = (m: Modo) => {
    fechar(true);
    setPendente(m === conta.modo ? null : m);
  };

  const teclas = (e: KeyboardEvent<HTMLUListElement>) => {
    const atual = opcoes.current.findIndex((o) => o === document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      opcoes.current[proximoIndice(atual, modos.length, e.key)]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const m = modos[atual];
      if (m) escolher(m);
    } else if (e.key === "Escape") {
      e.preventDefault();
      fechar(true);
    } else if (e.key === "Tab") {
      setAberto(false); // não prende o foco
    }
  };

  const confirmar = async () => {
    if (!pendente) return;
    await aoConfirmar(pendente);
    setPendente(null);
  };

  return (
    <div role="group" aria-label="Modo de publicação" ref={raiz} className="flex flex-col gap-2">
      <span className="text-xs font-semibold text-suave ">Modo de publicação</span>
      <div className="relative">
        <button ref={gatilho} type="button" aria-haspopup="listbox" aria-expanded={aberto} aria-controls={aberto ? idLista : undefined}
          disabled={ocupado} onClick={() => setAberto((a) => !a)}
          onKeyDown={(e) => { if (e.key === "ArrowDown" && !aberto) { e.preventDefault(); setAberto(true); } }}
          className="flex min-h-11 w-full items-center justify-between gap-2 cursor-pointer rounded-xl border border-borda bg-cartao px-3 text-left text-sm font-semibold hover:border-suave focus-visible:ring-2 focus-visible:ring-foco focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50">
          <span>{rotuloCurto(conta.modo)}</span>
          <svg aria-hidden="true" viewBox="0 0 20 20" className={`size-4 shrink-0 transition-transform ${aberto ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 8l5 5 5-5" />
          </svg>
        </button>
        {aberto && (
          <ul id={idLista} role="listbox" aria-label="Modo de publicação" onKeyDown={teclas}
            className="absolute inset-x-0 top-full z-20 mt-1 flex flex-col gap-1 rounded-xl border border-filete bg-cartao p-1 shadow-lg">
            {modos.map((m, i) => (
              <li key={m} ref={(el) => { opcoes.current[i] = el; }} role="option" aria-selected={m === conta.modo} tabIndex={-1}
                onClick={() => escolher(m)}
                className={`flex min-h-11 cursor-pointer items-center rounded-md px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-foco focus-visible:ring-offset-1 ${m === conta.modo ? "bg-acao font-semibold text-acao-texto" : "hover:bg-filete/40"}`}>
                {ROTULO_MODO[m]}
              </li>
            ))}
          </ul>
        )}
      </div>
      {pendente && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Mudar para {rotuloCurto(pendente)}?</span>
          <Botao disabled={ocupado} onClick={() => void confirmar()}>Confirmar</Botao>
          <Botao variante="secundario" disabled={ocupado} onClick={() => setPendente(null)}>Cancelar</Botao>
        </div>
      )}
    </div>
  );
}
