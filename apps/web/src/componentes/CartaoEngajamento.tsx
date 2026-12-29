import { useState } from "react";
import { api } from "../lib/api";
import { diaSP } from "../lib/datas";
import { legendaSemFormato, periodoDe, resumoEngajamento, ultimoPost } from "../lib/inicio";
import { hrefDe } from "../lib/rotas";
import type { Conta, PostComNumeros } from "../lib/tipos";
import { CartaoVidro, ErroCartao, Pulso, useCarga } from "./CartaoNumeros";
import { NUM } from "./Numeros";

// Janela de busca dos posts: o período do cartão pode ser curto, mas o "último post" olha mais para trás.
const JANELA_POSTS = 120;

const ROTULO_NUM = "mt-1 text-xs text-suave";

function Grande({ valor, rotulo }: { valor: number | null; rotulo: string }) {
  return (
    <div>
      <div className="text-[28px] leading-none font-normal tracking-[-0.025em] tabular-nums">{valor === null ? "—" : NUM.format(valor)}</div>
      <div className={ROTULO_NUM}>{rotulo}</div>
    </div>
  );
}

const ehVideo = (tipo: string): boolean => /reel|video/i.test(tipo);

function formatoDoPost(tipo: string): string {
  if (ehVideo(tipo)) return "Reel";
  if (/carousel|album/i.test(tipo)) return "Carrossel";
  if (/image|foto/i.test(tipo)) return "Imagem";
  return "Post";
}

// Miniatura: a primeira mídia da peça (se o post nasceu aqui) ou um quadrado neutro com a inicial.
function Miniatura({ post }: { post: PostComNumeros }) {
  const [falhou, setFalhou] = useState(false);
  const inicial = (post.legenda?.trim()[0] ?? formatoDoPost(post.tipo)[0] ?? "?").toUpperCase();
  const caixa = "h-[65px] w-[52px] flex-none overflow-hidden rounded-md border border-filete bg-cartao";
  // Reel não vira <video> de miniatura: a API não serve Range, o MP4 inteiro seria baixado (e falha no iOS).
  if (!post.pecaId || falhou || ehVideo(post.tipo)) {
    return <div aria-hidden="true" className={`${caixa} flex items-center justify-center bg-feriado text-xl font-bold text-suave`}>{inicial}</div>;
  }
  const url = api.urlMidia(post.pecaId, 1);
  return (
    <div aria-hidden="true" className={caixa}>
      <img src={url} alt="" onError={() => setFalhou(true)} className="h-full w-full object-cover" />
    </div>
  );
}

function UltimoPost({ post }: { post: PostComNumeros }) {
  const d = diaSP(new Date(post.publicadoEm));
  const origem = post.pecaId ? "StudioViral" : "fora do StudioViral";
  const legenda = post.legenda?.split("\n")[0]?.trim() ?? "";
  const numeros = [
    post.alcance !== null ? `${NUM.format(post.alcance)} alcance` : null,
    post.salvos !== null ? `${NUM.format(post.salvos)} ${post.salvos === 1 ? "salvo" : "salvos"}` : null,
    post.compartilhamentos !== null ? `${NUM.format(post.compartilhamentos)} ${post.compartilhamentos === 1 ? "envio" : "envios"}` : null,
  ].filter((x): x is string => x !== null);
  return (
    <div className="mt-auto flex items-center gap-3 rounded-[18px] bg-vidro-forte p-2.5">
      <Miniatura post={post} />
      <div className="min-w-0">
        <div className="text-xs text-suave ">Último post, {d.slice(8, 10)}/{d.slice(5, 7)} · {origem}</div>
        <div className="truncate text-[13px] font-semibold">{formatoDoPost(post.tipo)}{legenda ? ` · ${legendaSemFormato(legenda)}` : ""}</div>
        {numeros.length > 0 && <div className="text-xs text-apoio">{numeros.join(" · ")}</div>}
      </div>
    </div>
  );
}

export function CartaoEngajamento({ conta, dias, versao }: { conta: Conta; dias: 7 | 14 | 30; versao: number }) {
  const hoje = diaSP(new Date());
  const { de, ate } = periodoDe(hoje, dias);
  const { dado, erro } = useCarga(() => api.posts(conta.id, JANELA_POSTS), `${conta.id}|${versao}|${hoje}`);

  const moldura = { rotulo: "Engajamento", icone: "heart", abrir: { href: hrefDe({ tela: "analytics" }, conta.id), rotulo: "Abrir Analytics" }, acao: <span className="text-xs text-suave">{dias} dias</span> } as const;
  if (erro) return <CartaoVidro {...moldura}><ErroCartao>Não deu para carregar: {erro}</ErroCartao></CartaoVidro>;
  if (!dado) {
    return (
      <CartaoVidro {...moldura}>
                <Pulso className="h-8 w-40" />
        <Pulso className="mt-auto h-[85px] w-full" />
      </CartaoVidro>
    );
  }

  const eng = resumoEngajamento(dado, de, ate);
  const ultimo = ultimoPost(dado);
  return (
    <CartaoVidro {...moldura}>
            {eng ? (
        <div className="flex flex-wrap gap-x-[22px] gap-y-3">
          <Grande valor={eng.salvos} rotulo="salvos" />
          <Grande valor={eng.envios} rotulo="envios" />
          <Grande valor={eng.interacoes} rotulo="interações" />
        </div>
      ) : (
        <p className="m-0 text-sm text-suave">Nenhum post entre {de.slice(8, 10)}/{de.slice(5, 7)} e {ate.slice(8, 10)}/{ate.slice(5, 7)}.</p>
      )}
      {ultimo ? <UltimoPost post={ultimo} /> : <p className="mt-auto m-0 text-sm text-suave">Nenhum post coletado ainda.</p>}
    </CartaoVidro>
  );
}
