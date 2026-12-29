import { diaSP } from "../lib/datas";
import { pecasDaSemana, seguidoresDoPeriodo } from "../lib/inicio";
import { hrefDe } from "../lib/rotas";
import type { Conta, ItemCronograma } from "../lib/tipos";
import type { DadosNumeros } from "./CartaoAlcance";
import { CartaoVidro, ErroCartao, Pulso, type Carga } from "./CartaoNumeros";
import { NUM } from "./Numeros";

// Medidor em pílula: quantas postagens desta semana (domingo a sábado) já têm peça pronta.
function PecasDaSemana({ prontas, total }: { prontas: number; total: number }) {
  return (
    <div role="img" aria-label={`Peças da semana: ${prontas} de ${total} prontas.`} className="relative mx-auto my-auto w-full max-w-[340px] py-2">
      <svg viewBox="0 0 260 96" preserveAspectRatio="none" aria-hidden="true" className="block h-[108px] w-full">
        <defs><linearGradient id="arco-semana"><stop stopColor="var(--color-coral)" /><stop offset="1" stopColor="var(--color-coral-claro)" /></linearGradient></defs>
        <rect x="7" y="7" width="246" height="82" rx="41" fill="none" stroke="var(--color-trilho)" strokeWidth="12" />
        {prontas > 0 && <rect x="7" y="7" width="246" height="82" rx="41" fill="none" stroke="url(#arco-semana)" strokeWidth="12" strokeLinecap="round" pathLength={100} strokeDasharray={`${(prontas / total) * 100} 100`} />}
      </svg>
      <div className="absolute inset-0 grid place-content-center justify-items-center gap-0.5">
        <small className="text-xs text-suave">Peças da semana</small>
        <strong className="text-[22px] font-medium tabular-nums">{prontas} de {total}</strong>
      </div>
    </div>
  );
}

export function CartaoSeguidores({ conta, dias, carga, cronograma }: { conta: Conta; dias: 7 | 14 | 30; carga: Carga<DadosNumeros>; cronograma: Carga<ItemCronograma[]> }) {
  const { dado, erro } = carga;
  const seg = dado ? seguidoresDoPeriodo(dado.diario, dado.resumo.seguidores.antes) : null;
  const delta = seg?.delta ?? null;
  const semana = cronograma.dado ? pecasDaSemana(cronograma.dado, diaSP(new Date())) : null;
  return (
    <CartaoVidro rotulo="Seguidores" icone="users" abrir={{ href: hrefDe({ tela: "analytics" }, conta.id), rotulo: "Abrir Analytics" }}>
      {erro ? <ErroCartao>Não deu para carregar: {erro}</ErroCartao> : !dado ? <Pulso className="h-9 w-32" /> : (
        <p className="m-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <strong className="text-[30px] leading-none font-normal tracking-[-0.025em] tabular-nums">{seg?.atual == null ? "—" : NUM.format(seg.atual)}</strong>
          <span className="text-xs text-suave">
            {delta !== null && <><b className={`font-semibold ${delta > 0 ? "text-ok" : delta < 0 ? "text-erro-texto" : "text-tinta"}`}>{delta > 0 ? "+" : delta < 0 ? "−" : ""}{NUM.format(Math.abs(delta))}</b> em {dias} dias</>}
            {seg && `${delta !== null ? " · " : ""}total em ${seg.dia.slice(8, 10)}/${seg.dia.slice(5, 7)}`}
          </span>
        </p>
      )}
      {semana ? (semana.total > 0 ? <PecasDaSemana {...semana} /> : <p className="m-0 my-auto text-sm text-suave">Nenhuma postagem nesta semana.</p>) : !cronograma.erro && <Pulso className="my-auto h-[108px] w-full" />}
    </CartaoVidro>
  );
}
