import { DIAS_CURTOS, diaDaSemana, diaSP, horaSP } from "../lib/datas";
import { contaGera, geraAs, proximosPosts, ROTULO_FORMATO } from "../lib/inicio";
import { Link } from "../lib/navegacao";
import { rotuloDoItem } from "../lib/regras";
import { hrefDe } from "../lib/rotas";
import type { Conta, ItemCronograma } from "../lib/tipos";
import { CartaoVidro, ErroCartao, Pulso, type Carga } from "./CartaoNumeros";
import { ChipEstado } from "./ui";

function Linha({ i, conta, contaAtual, agora }: { i: ItemCronograma; conta: string | null; contaAtual: Pick<Conta, "modo" | "ativa">; agora: Date }) {
  const dia = diaSP(new Date(i.horario));
  const meta = [horaSP(new Date(i.horario)), ROTULO_FORMATO[i.slot.formato]];
  // "gera às" só para vaga de conta que gera e cujo pedido ainda não nasceu.
  const gera = geraAs(i.horario, contaAtual);
  if (i.estado === "vaga" && contaGera(contaAtual) && gera.getTime() > agora.getTime()) meta.push(`gera às ${horaSP(gera)}`);
  const href = i.pecaId ? hrefDe({ tela: "peca", id: i.pecaId }, conta) : hrefDe({ tela: "cronograma", mes: dia.slice(0, 7) }, conta);
  const titulo = rotuloDoItem(i);
  return (
    <li>
      <Link href={href} className="flex min-h-11 items-center gap-3 rounded-2xl px-2 py-2 text-inherit no-underline hover:bg-vidro-forte">
        <div aria-hidden="true" className="w-10 flex-none text-center">
          <div className="text-xs text-suave capitalize">{DIAS_CURTOS[diaDaSemana(dia)]}</div>
          <div className="text-xl leading-[1.1] font-normal tabular-nums">{dia.slice(8, 10)}</div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-semibold">
            <span className="sr-only">{dia.slice(8, 10)}/{dia.slice(5, 7)}: </span>
            {titulo}
          </div>
          <div className="truncate text-xs text-suave">{meta.join(" · ")}</div>
        </div>
        <ChipEstado estado={i.estado} />
      </Link>
    </li>
  );
}

export function ProximosPosts({ conta, contaAtual, carga, className = "" }: { conta: string | null; contaAtual: Conta; carga: Carga<ItemCronograma[]>; className?: string }) {
  const agora = new Date();
  const { dado, erro } = carga;
  const lista = dado ? proximosPosts(dado, agora) : [];
  return (
    <CartaoVidro rotulo="Próximos posts" icone="calendar-days" abrir={{ href: hrefDe({ tela: "cronograma", mes: null }, conta), rotulo: "Abrir cronograma" }} className={className}>
      {erro ? (
        <ErroCartao>Não deu para carregar: {erro}</ErroCartao>
      ) : !dado ? (
        <div className="mt-2 flex flex-col gap-3"><Pulso className="h-14" /><Pulso className="h-14" /><Pulso className="h-14" /></div>
      ) : lista.length === 0 ? (
        <p className="m-0 mt-2 text-sm text-suave">Nada programado nos próximos 14 dias.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">{lista.map((i) => <Linha key={i.id} i={i} conta={conta} contaAtual={contaAtual} agora={agora} />)}</ul>
      )}
    </CartaoVidro>
  );
}
