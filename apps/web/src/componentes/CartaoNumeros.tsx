import { useEffect, useState, type ReactNode } from "react";
import { Link } from "../lib/navegacao";
import { Icone, IconeRedondo, type NomeIcone } from "./Icone";
import { mensagemDe } from "./ui";

export interface Carga<T> { dado: T | null; erro: string | null }

// Carga de um cartão: cada cartão busca o que precisa e falha sozinho. `chave` muda → busca de novo.
export function useCarga<T>(buscar: () => Promise<T>, chave: string): { dado: T | null; erro: string | null } {
  const [estado, setEstado] = useState<{ chave: string; dado: T | null; erro: string | null }>({ chave: "", dado: null, erro: null });
  useEffect(() => {
    let vivo = true;
    buscar().then(
      (dado) => vivo && setEstado({ chave, dado, erro: null }),
      (e: unknown) => vivo && setEstado({ chave, dado: null, erro: mensagemDe(e) }),
    );
    return () => {
      vivo = false;
    };
    // `buscar` é recriada a cada render; só a chave diz quando buscar de novo.
  }, [chave]);
  // Enquanto a chave nova não respondeu, o cartão mostra o esqueleto (não o dado velho).
  return estado.chave === chave ? { dado: estado.dado, erro: estado.erro } : { dado: null, erro: null };
}

// Cartão de vidro do Início: ícone no círculo, título leve e a seta que abre a tela relacionada.
export function CartaoVidro({ rotulo, icone, abrir, acao, className = "", children }: {
  rotulo: string; icone: NomeIcone; abrir?: { href: string; rotulo: string }; acao?: ReactNode; className?: string; children: ReactNode;
}) {
  return (
    <section aria-label={rotulo} className={`box-border flex min-w-0 flex-col gap-3 rounded-[26px] border border-vidro-borda bg-vidro p-[18px] ${className}`}>
      <div className="flex items-center gap-2.5">
        <IconeRedondo nome={icone} />
        <h2 className="m-0 min-w-0 flex-1 text-[14.5px] font-medium">{rotulo}</h2>
        {acao}
        {abrir && (
          <Link href={abrir.href} aria-label={abrir.rotulo} title={abrir.rotulo} className="-my-1 grid h-9 w-9 place-items-center rounded-full text-apoio hover:bg-vidro-forte hover:text-tinta max-md:h-11 max-md:w-11">
            <Icone nome="arrow-up-right" tamanho={15} />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

export function Pulso({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl bg-trilho ${className}`} />;
}

export function ErroCartao({ children }: { children: ReactNode }) {
  return <p role="alert" className="m-0 text-sm text-erro-texto [overflow-wrap:anywhere]">{children}</p>;
}
