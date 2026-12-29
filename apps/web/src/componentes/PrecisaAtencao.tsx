import { itensDeAtencao, type AlvoAtencao } from "../lib/inicio";
import { Link } from "../lib/navegacao";
import { hrefDe } from "../lib/rotas";
import type { Conta, ItemCronograma, Sistema } from "../lib/tipos";
import { CartaoVidro, ErroCartao, Pulso, type Carga } from "./CartaoNumeros";

function hrefAlvo(a: AlvoAtencao, conta: string | null): string {
  if (a.tipo === "peca") return hrefDe({ tela: "peca", id: a.id }, conta);
  if (a.tipo === "cronograma") return hrefDe({ tela: "cronograma", mes: a.dia.slice(0, 7) }, conta);
  return hrefDe({ tela: a.tipo }, conta);
}

export function PrecisaAtencao({ conta, contaAtual, sistema, carga }: { conta: string | null; contaAtual: Conta; sistema: Sistema | null; carga: Carga<ItemCronograma[]> }) {
  const agora = new Date();
  const { dado, erro } = carga;
  const itens = dado ? itensDeAtencao(dado, contaAtual, sistema, agora) : [];
  return (
    <CartaoVidro rotulo="Precisa de atenção" icone="alert-triangle" className="shadow-menu">
      {erro ? (
        <ErroCartao>Não deu para carregar: {erro}</ErroCartao>
      ) : !dado ? (
        <div className="flex flex-col gap-3"><Pulso className="h-10" /><Pulso className="h-10" /></div>
      ) : itens.length === 0 ? (
        <p className="m-0 text-sm text-suave">Nada precisa de atenção agora.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {itens.map((x) => {
            const corpo = (
              <>
                <span aria-hidden="true" className={`mt-1.5 h-2 w-2 flex-none rounded-full ${x.nivel === "erro" ? "bg-coral" : "bg-alerta"}`} />
                <p className="m-0 line-clamp-3 min-w-0 text-[13px] leading-[1.45] text-apoio [overflow-wrap:anywhere]">
                  <strong className="font-semibold text-tinta">{x.titulo}</strong> {x.texto}
                </p>
              </>
            );
            return (
              <li key={x.id}>
                {x.alvo ? (
                  <Link href={hrefAlvo(x.alvo, conta)} className="flex items-start gap-3 rounded-2xl px-2.5 py-2 text-inherit no-underline hover:bg-vidro-forte">{corpo}</Link>
                ) : (
                  <div className="flex items-start gap-3 px-2.5 py-2">{corpo}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </CartaoVidro>
  );
}
