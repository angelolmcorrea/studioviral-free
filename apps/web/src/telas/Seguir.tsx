import { useState } from "react";
import { Botao } from "../componentes/ui";
import { abertasSalvas, liberado, marcarAberta, REDES, salvarAbertas, type Rede } from "../lib/seguir";

// Primeira tela de quem instala: pede para seguir nas duas redes. Aparece uma vez por navegador.
export function Seguir({ aoContinuar }: { aoContinuar: () => void }) {
  const [abertas, setAbertas] = useState<Rede[]>(abertasSalvas);
  const pronto = liberado(abertas);
  const abrir = (id: Rede) => {
    const novas = marcarAberta(abertas, id);
    setAbertas(novas);
    salvarAbertas(novas);
  };
  return (
    <main className="mx-auto mt-12 max-w-md px-4 pb-10 sm:mt-20">
      <h1 className="m-0 mb-4 text-[clamp(34px,9vw,52px)] leading-[1.05] font-normal tracking-[-0.035em]">StudioViral</h1>
      <p className="m-0 mb-7 text-[15px] leading-normal text-apoio">
        O sistema é grátis para uso não comercial. Em troca, siga quem fez nas duas redes para liberar o acesso.
      </p>
      <div className="flex flex-col gap-3 rounded-[24px] border border-filete bg-cartao p-[22px] shadow-cartao">
        {REDES.map((r) => {
          const feito = abertas.includes(r.id);
          return (
            <a key={r.id} href={r.url} target="_blank" rel="noopener noreferrer"
              onClick={() => abrir(r.id)} onAuxClick={(e) => { if (e.button === 1) abrir(r.id); }}
              className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-borda px-4 py-2 text-tinta no-underline hover:border-suave">
              <span className="min-w-0">
                <span className="block text-sm font-semibold">Seguir no {r.nome}</span>
                <span className="block text-sm text-suave [overflow-wrap:anywhere]">{r.perfil}</span>
              </span>
              <span className={`flex-none text-xs font-semibold ${feito ? "text-chip-ok" : "text-suave"}`}>{feito ? "Aberto" : "Abrir perfil"}</span>
            </a>
          );
        })}
        <Botao disabled={!pronto} onClick={aoContinuar} className="mt-1">Entrar no StudioViral</Botao>
        <p className="m-0 text-xs leading-normal text-suave">
          O botão libera depois que você abrir os dois perfis. O sistema não confere se você seguiu: vale a sua palavra.
        </p>
      </div>
    </main>
  );
}
