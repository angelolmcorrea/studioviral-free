import { diaSP } from "../lib/datas";
import { serieDoPeriodo } from "../lib/grafico";
import { diasComAlcance, mediaPorDia, melhorDia, percNaoSeguidores, periodoDe, textoVariacao } from "../lib/inicio";
import { variacao } from "../lib/regras";
import { hrefDe } from "../lib/rotas";
import type { Conta, Dia, Resumo } from "../lib/tipos";
import { CartaoVidro, ErroCartao, Pulso, type Carga } from "./CartaoNumeros";
import { ColunasAlcance } from "./ColunasAlcance";
import { NUM } from "./Numeros";

// Resumo e diário do período: buscados UMA vez no Início e repassados aos cartões Seguidores e Alcance.
export interface DadosNumeros { resumo: Resumo; diario: Dia[] }

export function CartaoAlcance({ conta, dias, carga, className = "" }: { conta: Conta; dias: 7 | 14 | 30; carga: Carga<DadosNumeros>; className?: string }) {
  const { de, ate } = periodoDe(diaSP(new Date()), dias);
  const { dado, erro } = carga;
  const moldura = { rotulo: "Alcance", icone: "activity", abrir: { href: hrefDe({ tela: "analytics" }, conta.id), rotulo: "Abrir Analytics" }, className } as const;
  if (erro) return <CartaoVidro {...moldura}><ErroCartao>Não deu para carregar: {erro}</ErroCartao></CartaoVidro>;
  if (!dado) return <CartaoVidro {...moldura}><Pulso className="h-9 w-40" /><Pulso className="h-[190px] w-full" /></CartaoVidro>;

  const { resumo, diario } = dado;
  const total = resumo.periodo.totais.alcance;
  const v = variacao(resumo, "alcance");
  const media = mediaPorDia(diario);
  const melhor = melhorDia(diario);
  const nao = percNaoSeguidores(diario);
  const nDias = diasComAlcance(diario);
  const contexto = [
    `últimos ${dias} dias`,
    media === null ? null : `média ${NUM.format(media)} por dia${nDias < dias ? ` (${nDias} ${nDias === 1 ? "dia" : "dias"} com dado)` : ""}`,
    melhor === null ? null : `melhor dia ${NUM.format(melhor)}`,
    nao === null ? null : `${nao}% não seguidores`,
  ].filter(Boolean).join(" · ");

  return (
    <CartaoVidro {...moldura}>
      <p className="m-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <strong className="text-[30px] leading-none font-normal tracking-[-0.025em] tabular-nums">{total === null ? "—" : NUM.format(total)}</strong>
        <span className="text-xs text-suave">
          {v !== null && <><b className={`font-semibold ${v > 0 ? "text-ok" : v < 0 ? "text-erro-texto" : "text-tinta"}`}>{textoVariacao(v)} vs. anterior</b> · </>}
          {contexto}
        </span>
      </p>
      {nDias === 0 ? <p className="m-0 text-sm text-suave">Sem dados no período.</p> : <ColunasAlcance de={de} serie={serieDoPeriodo(de, ate, diario, "alcance")} dias={dias} />}
    </CartaoVidro>
  );
}
