import { useId } from "react";
import { designEfetivo, opcoesDoSeletor } from "../lib/designs";
import type { Design, Formato, PadraoDesign } from "../lib/tipos";
import { MiniaturaDesign } from "./MiniaturaDesign";

// `valor`: id escolhido ou null (= padrão da conta). Escolher o padrão devolve null: a peça segue o padrão se ele mudar.
export function SeletorDesign({ designs, padroes, conta, formato, valor, aoMudar, desabilitado = false, legenda = "Design" }: {
  designs: Design[]; padroes: PadraoDesign[]; conta: string; formato: Formato; valor: string | null;
  aoMudar: (id: string | null) => void; desabilitado?: boolean; legenda?: string;
}) {
  const nome = useId();
  const opcoes = opcoesDoSeletor(designs, padroes, conta, formato);
  const efetivo = designEfetivo(designs, padroes, conta, formato, valor);
  if (!opcoes.length) return <p className="m-0 text-sm text-apoio">Nenhum design disponível para este formato.</p>;
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" disabled={desabilitado}>
      <legend className="mb-1 p-0 text-sm font-semibold">{legenda}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">
        {opcoes.map(({ design, padrao }) => {
          const marcado = efetivo?.id === design.id;
          return (
            <label key={design.id} className={`flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-xl border p-2 focus-within:ring-2 focus-within:ring-tinta focus-within:ring-offset-2 ${marcado ? "border-tinta bg-cartao" : "border-borda bg-cartao hover:border-suave"} ${desabilitado ? "cursor-not-allowed opacity-60" : ""}`}>
              <input type="radio" name={nome} value={design.id} checked={marcado} onChange={() => aoMudar(padrao ? null : design.id)} className="sr-only" />
              <div className="w-full max-w-[120px]"><MiniaturaDesign design={design} /></div>
              <span className="text-sm font-semibold [overflow-wrap:anywhere]">{design.nome}</span>
              {padrao && <span className="text-xs text-suave">Padrão da conta</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
