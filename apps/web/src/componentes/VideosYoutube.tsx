import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { dataCurta } from "../lib/datas";
import { Link } from "../lib/navegacao";
import { hrefDe } from "../lib/rotas";
import type { VideoYoutube } from "../lib/tipos";
import { rotuloPrivacidade, urlVideoYoutube } from "../lib/youtube";
import { Botao, CABECALHO_TABELA, Carregando, Cartao, Erro, mensagemDe } from "./ui";
import { NUM } from "./Numeros";

export function VideosYoutube({ contaId, dias }: { contaId: string; dias: number }) {
  const [videos, setVideos] = useState<VideoYoutube[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let vivo = true;
    setVideos(null);
    setErro(null);
    api.videosYoutube(contaId, dias).then((v) => vivo && setVideos(v)).catch((e: unknown) => vivo && setErro(mensagemDe(e)));
    return () => {
      vivo = false;
    };
  }, [contaId, dias, tentativa]);
  const n = (v: number | null): string => (v === null ? "—" : NUM.format(v));
  return (
    <Cartao titulo={`YouTube: vídeos dos últimos ${dias} dias`}>
      {erro ? (
        <div className="flex flex-col items-start gap-3"><Erro>{erro}</Erro><Botao onClick={() => setTentativa((t) => t + 1)}>Tentar de novo</Botao></div>
      ) : !videos ? <Carregando /> : videos.length === 0 ? (
        <p className="text-sm text-suave">Nenhum vídeo publicado no período.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className={CABECALHO_TABELA}>
              <tr>
                <th className="py-2 pr-3 font-semibold">Vídeo</th>
                <th className="pr-3 font-semibold ">Publicado</th>
                <th className="pr-3 font-semibold ">Privacidade</th>
                <th className="pr-3 font-semibold ">Visualizações</th>
                <th className="pr-3 font-semibold ">Curtidas</th>
                <th className="pr-3 font-semibold ">Coment.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-filete border-t border-filete">
              {videos.map((v) => (
                <tr key={v.pecaId}>
                  <td className="max-w-56 py-3 pr-3">
                    <span className="block truncate" title={v.legenda ?? ""}>{v.legenda?.split("\n")[0] ?? "Sem legenda"}</span>
                    <span className="flex gap-3 text-xs text-apoio">
                      <a href={urlVideoYoutube(v.videoId)} target="_blank" rel="noreferrer" className="underline">YouTube</a>
                      <Link href={hrefDe({ tela: "peca", id: v.pecaId }, contaId)} className="underline">Peça</Link>
                    </span>
                  </td>
                  <td className="pr-3 whitespace-nowrap">{dataCurta(v.publicadoEm).slice(0, 9)}</td>
                  <td className="pr-3 whitespace-nowrap">{rotuloPrivacidade(v.privacidade)}</td>
                  <td className="pr-3 tabular-nums">{n(v.views)}</td>
                  <td className="pr-3 tabular-nums">{n(v.curtidas)}</td>
                  <td className="pr-3 tabular-nums">{n(v.comentarios)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Cartao>
  );
}
