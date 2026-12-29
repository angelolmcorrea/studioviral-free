import { useState } from "react";
import { api } from "../lib/api";
import { DIAS_CURTOS, diaDaSemana, diaSP } from "../lib/datas";
import { ROTULO_FORMATO, ultimasPecas } from "../lib/inicio";
import { Link } from "../lib/navegacao";
import { rotuloDoItem } from "../lib/regras";
import { hrefDe } from "../lib/rotas";
import type { Conta, ItemCronograma } from "../lib/tipos";
import { CartaoVidro, ErroCartao, Pulso, type Carga } from "./CartaoNumeros";
import { EstadoTag } from "./ui";

const SELO = "rounded-full bg-white/90 px-2 py-1 text-[11px] font-semibold";

// Reel mostra a capa de texto: a API não serve Range, então um <video> de miniatura baixaria o MP4 inteiro (e falha no iOS).
// Carrossel mostra a primeira lâmina. O número de lâminas não vem no cronograma, então o selo diz só "Carrossel".
function Capa({ i }: { i: ItemCronograma }) {
  const [falhou, setFalhou] = useState(false);
  const reel = i.slot.formato === "reel";
  const url = i.pecaId && !reel ? api.urlMidia(i.pecaId, 1) : null;
  const imagem = url !== null && !falhou;
  const formato = ROTULO_FORMATO[i.slot.formato];
  const titulo = rotuloDoItem(i);
  return (
    <div aria-hidden="true" className="relative flex aspect-[4/5] flex-col justify-between overflow-hidden rounded-[20px] border border-vidro-borda bg-[#fafafa] p-[18px] text-[#111318]">
      {imagem && <img src={url} alt="" onError={() => setFalhou(true)} className="absolute inset-0 h-full w-full object-cover" />}
      <div className={`relative flex min-w-0 items-center gap-[5px] text-xs font-semibold ${imagem ? `${SELO} self-start` : ""}`}>
        <span className="h-3 w-3 flex-none rounded-full border-[2.5px] border-current border-r-transparent" />
        <span className="truncate">{i.conta.nome}</span>
      </div>
      {!imagem && <div className="relative my-auto text-[23px] leading-[1.08] font-bold tracking-[-0.02em] [overflow-wrap:anywhere]">{titulo}</div>}
      <div className="relative flex items-center justify-between gap-2">
        <span className="rounded-full bg-[#111318] px-2 py-1 text-[11px] font-semibold text-white">{reel ? "Assista" : "Arrasta →"}</span>
        <span className={imagem ? SELO : "text-[11px] text-[#5f6572]"}>{formato}</span>
      </div>
    </div>
  );
}

function Cartao({ i, conta }: { i: ItemCronograma; conta: string | null }) {
  const dia = diaSP(new Date(i.horario));
  const data = `${DIAS_CURTOS[diaDaSemana(dia)]!.replace(/^./, (c) => c.toUpperCase())} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  return (
    <li className="min-w-0">
      <Link href={hrefDe({ tela: "peca", id: i.pecaId! }, conta)} className="flex min-w-0 flex-col gap-2.5 text-inherit no-underline">
        <Capa i={i} />
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-[13px] text-apoio">{data} · {rotuloDoItem(i)}</span>
          <span className="flex-none"><EstadoTag estado={i.estado} /></span>
        </div>
      </Link>
    </li>
  );
}

export function UltimasPecas({ conta, contaAtual, carga }: { conta: string | null; contaAtual: Conta; carga: Carga<ItemCronograma[]> }) {
  const hoje = diaSP(new Date());
  const { dado, erro } = carga;
  const lista = dado ? ultimasPecas(dado, hoje) : [];
  return (
    <CartaoVidro rotulo="Últimas peças geradas" icone="image-plus" acao={contaAtual.modo === "ensaio" && <span className="text-xs text-suave">em ensaio, não publicadas</span>}>
      {erro ? (
        <ErroCartao>Não deu para carregar: {erro}</ErroCartao>
      ) : !dado ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((n) => <Pulso key={n} className="aspect-[4/5] min-w-0" />)}</div>
      ) : lista.length === 0 ? (
        <p className="m-0 text-sm text-suave">Nenhuma peça gerada nos últimos 14 dias.</p>
      ) : (
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">{lista.map((i) => <Cartao key={i.id} i={i} conta={conta} />)}</ul>
      )}
    </CartaoVidro>
  );
}
