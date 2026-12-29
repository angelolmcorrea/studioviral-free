import { somarDias, DIAS_CURTOS, diaDaSemana } from "../lib/datas";
import { NUM } from "./Numeros";

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const VAO = { 7: "gap-1.5 sm:gap-2.5", 14: "gap-[3px] sm:gap-[7px]", 30: "gap-0.5 sm:gap-1" } as const;
const RAIO = { 7: "rounded-xl", 14: "rounded-[9px]", 30: "rounded-[5px]" } as const;

// Alcance por dia em colunas largas: a do melhor dia em coral, as demais em cinza. Dia sem dado fica só com o trilho.
export function ColunasAlcance({ de, serie, dias }: { de: string; serie: (number | null)[]; dias: 7 | 14 | 30 }) {
  const max = Math.max(0, ...serie.filter((v): v is number => v !== null));
  const pico = max > 0 ? serie.indexOf(max) : -1;
  const dia = (i: number) => somarDias(de, i);
  const resumo = serie.map((v, i) => `${ddmm(dia(i))}: ${v === null ? "sem dado" : NUM.format(v)}`).join("; ");
  // 30 dias: uma data a cada 5 colunas, alinhada à última do grupo; 14 no celular: uma sim, uma não.
  const eixo = serie.map((_, i) => i).filter((i) => dias !== 30 || i % 5 === 4);
  return (
    <div role="img" aria-label={`Alcance por dia, do mais antigo ao mais recente. ${resumo}.`} className="mt-auto flex flex-col gap-1.5">
      <div className={`flex h-[170px] ${VAO[dias]}`}>
        {serie.map((v, i) => (
          <div key={i} title={`${ddmm(dia(i))}: ${v === null ? "sem dado" : NUM.format(v)}`} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            {dias !== 30 && (
              <span className={`text-xs tabular-nums ${dias === 14 ? "max-xl:hidden" : ""} ${i === pico ? "font-bold text-tinta" : "text-apoio"}`}>{v === null ? "—" : NUM.format(v)}</span>
            )}
            <span className={`relative w-full flex-1 overflow-hidden bg-trilho ${RAIO[dias]}`}>
              {v !== null && v > 0 && (
                <span
                  className={`absolute inset-x-0 bottom-0 ${RAIO[dias]} ${i === pico ? "bg-linear-to-b from-coral to-coral-claro" : "bg-coluna"}`}
                  style={{ height: `${Math.max(3, (v / max) * 100)}%` }}
                />
              )}
            </span>
          </div>
        ))}
      </div>
      <div className={`flex text-[11px] text-suave ${VAO[dias]}`}>
        {eixo.map((i) => (
          <span key={i} className={`min-w-0 flex-1 ${dias === 30 ? "text-right" : "text-center"} ${dias === 14 && i % 2 ? "max-xl:hidden" : ""}`}>
            {dias === 7 ? <><span className="capitalize max-sm:block">{DIAS_CURTOS[diaDaSemana(dia(i))]}</span> {dia(i).slice(8, 10)}</> : ddmm(dia(i))}
          </span>
        ))}
      </div>
    </div>
  );
}
