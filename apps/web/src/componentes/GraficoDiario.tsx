import { useEffect, useRef, useState } from "react";
import { caminhoArea, caminhoSuave, maximoArredondado, pontos, serieDoPeriodo, trechos } from "../lib/grafico";
import type { Dia } from "../lib/tipos";
import { NUM } from "./Numeros";

const A = 240, M = { esq: 48, dir: 12, topo: 12, base: 28 };
const AI = A - M.topo - M.base;
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

// Alcance: curva em tinta com área que esmaece (exceção da v4 aprovada em 07/11). Visualizações: tracejada.
export function GraficoDiario({ de, ate, dias }: { de: string; ate: string; dias: Dia[] }) {
  const alcance = serieDoPeriodo(de, ate, dias, "alcance");
  const views = serieDoPeriodo(de, ate, dias, "views");
  const temDado = [...alcance, ...views].some((v) => v !== null);
  // Desenha na largura real do cartão: 1 unidade = 1 px, e o texto não cresce nem encolhe com a tela.
  const figura = useRef<HTMLElement>(null);
  const [L, setL] = useState(640);
  useEffect(() => {
    if (!figura.current) return;
    const obs = new ResizeObserver(([e]) => { if (e && e.contentRect.width > 0) setL(Math.round(e.contentRect.width)); });
    obs.observe(figura.current);
    return () => obs.disconnect();
  }, [temDado]);
  const LI = Math.max(1, L - M.esq - M.dir);
  if (!temDado) return <p className="text-sm text-suave">Sem dados diários neste período.</p>;
  const max = maximoArredondado([...alcance, ...views]);
  const tA = trechos(pontos(alcance, LI, AI, max));
  const tV = trechos(pontos(views, LI, AI, max));
  const n = alcance.length;
  const xDe = (i: number) => (n === 1 ? LI / 2 : (i * LI) / (n - 1));
  const rotulosX = [0, Math.floor((n - 1) / 2), n - 1].filter((i, k, arr) => arr.indexOf(i) === k);
  const diasLista: string[] = [];
  for (let i = 0; i < n; i++) diasLista.push(new Date(Date.parse(`${de}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  const totalA = alcance.reduce<number>((s, v) => s + (v ?? 0), 0);

  return (
    <figure ref={figura} className="flex flex-col gap-3">
      <svg viewBox={`0 0 ${L} ${A}`} width={L} height={A} className="block max-w-full" role="img"
        aria-label={`Alcance e visualizações por dia de ${ddmm(de)} a ${ddmm(ate)}; alcance somado ${NUM.format(totalA)}.`}>
        <defs>
          <linearGradient id="sombra-alcance" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-tinta)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--color-tinta)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g transform={`translate(${M.esq},${M.topo})`}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={0} x2={LI} y1={AI - f * AI} y2={AI - f * AI} stroke="var(--color-filete)" />
              <text x={-8} y={AI - f * AI + 4} textAnchor="end" fontSize="12" fill="var(--color-suave)">{NUM.format(max * f)}</text>
            </g>
          ))}
          {tA.map((t, i) => <path key={`a${i}`} d={caminhoArea(t, AI)} fill="url(#sombra-alcance)" />)}
          {tA.map((t, i) => <path key={`l${i}`} d={caminhoSuave(t)} fill="none" stroke="var(--color-tinta)" strokeWidth={2} />)}
          {tV.map((t, i) => <path key={`v${i}`} d={caminhoSuave(t)} fill="none" stroke="var(--color-apoio)" strokeWidth={1.5} strokeDasharray="5 4" />)}
          {rotulosX.map((i) => (
            <text key={i} x={xDe(i)} y={AI + 18} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize="12" fill="var(--color-suave)">{ddmm(diasLista[i]!)}</text>
          ))}
        </g>
      </svg>
      <figcaption className="flex flex-wrap gap-4 text-xs text-apoio">
        <span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-5 bg-tinta" />Alcance</span>
        <span className="flex items-center gap-2"><span aria-hidden="true" className="w-5 border-t border-dashed border-apoio" />Visualizações</span>
      </figcaption>
      <table className="sr-only">
        <caption>Valores diários</caption>
        <thead><tr><th>Dia</th><th>Alcance</th><th>Visualizações</th></tr></thead>
        <tbody>{diasLista.map((d, i) => <tr key={d}><td>{ddmm(d)}</td><td>{alcance[i] ?? "sem dado"}</td><td>{views[i] ?? "sem dado"}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
