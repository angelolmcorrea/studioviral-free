import { variacao } from "../lib/regras";
import type { Metrica, Resumo } from "../lib/tipos";

export const NUM = new Intl.NumberFormat("pt-BR");
export const PCT = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" });
export const DIAS = [7, 14, 30] as const;

export function Numero({ rotulo, valor, r, metrica }: { rotulo: string; valor: number | null; r: Resumo; metrica?: Metrica }) {
  const v = metrica ? variacao(r, metrica) : null;
  const pct = v === null ? null : Math.round(v * 100) / 100;
  const cor = pct === null ? "" : pct > 0 ? "bg-chip-ok-fundo text-chip-ok" : pct < 0 ? "bg-erro-claro text-erro-texto" : "bg-feriado text-apoio";
  return (
    <article aria-label={rotulo} className="box-border flex min-w-0 flex-col gap-3 rounded-[24px] border border-filete bg-cartao shadow-cartao p-[22px]">
      <h2 className="m-0 text-[15px] font-semibold">{rotulo}</h2>
      <span className="text-[36px] leading-none font-normal tracking-[-0.03em] tabular-nums">{valor === null ? "—" : NUM.format(valor)}</span>
      {v !== null && pct !== null && <span className={`self-start rounded-md px-[7px] py-[3px] text-xs font-semibold ${cor}`}>{PCT.format(pct)} vs. anterior</span>}
    </article>
  );
}

// Seletor de período (7/14/30 dias) do Início e do Analytics.
export function SeletorPeriodo({ dias, aoMudar }: { dias: (typeof DIAS)[number]; aoMudar: (d: (typeof DIAS)[number]) => void }) {
  return (
    <div role="group" aria-label="Período" className="flex gap-0.5 rounded-full border border-filete bg-feriado p-1">
      {DIAS.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={d === dias}
          onClick={() => aoMudar(d)}
          className={`min-h-10 cursor-pointer rounded-full border-0 px-3.5 text-[13px] font-medium ${d === dias ? "bg-cartao text-tinta shadow-[0_1px_2px_rgba(15,17,21,0.12)]" : "bg-transparent text-apoio"}`}
        >
          {d} dias
        </button>
      ))}
    </div>
  );
}
