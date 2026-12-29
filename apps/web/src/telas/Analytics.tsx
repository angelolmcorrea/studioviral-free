import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { dataCurta } from "../lib/datas";
import { Link } from "../lib/navegacao";
import { ordenarPosts, type ColunaPost } from "../lib/ordenar";
import { hrefDe } from "../lib/rotas";
import type { Conta, Dia, PostComNumeros, Resumo } from "../lib/tipos";
import { Botao, CABECALHO_TABELA, Carregando, Cartao, Erro, Titulo, mensagemDe } from "../componentes/ui";
import { DIAS, NUM, Numero, SeletorPeriodo } from "../componentes/Numeros";
import { VideosYoutube } from "../componentes/VideosYoutube";
import { GraficoDiario } from "../componentes/GraficoDiario";

const PREFIXO_IG = "https://www.instagram.com/";
const COLUNAS: { id: ColunaPost; rotulo: string }[] = [
  { id: "publicadoEm", rotulo: "Publicado" }, { id: "alcance", rotulo: "Alcance" }, { id: "views", rotulo: "Visualizações" },
  { id: "curtidas", rotulo: "Curtidas" }, { id: "comentarios", rotulo: "Coment." }, { id: "salvos", rotulo: "Salvos" },
  { id: "compartilhamentos", rotulo: "Compart." },
];

interface Dados { r: Resumo; dias: Dia[]; posts: PostComNumeros[] }

export function Analytics({ conta, contas }: { conta: string | null; contas: Conta[] }) {
  const atual = contas.find((c) => c.id === conta);
  const [periodo, setPeriodo] = useState<(typeof DIAS)[number]>(30);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [ordem, setOrdem] = useState<{ coluna: ColunaPost; desc: boolean }>({ coluna: "publicadoEm", desc: true });

  useEffect(() => {
    if (!atual) return;
    let vivo = true;
    setDados(null);
    setErro(null);
    (async () => {
      const r = await api.resumo(atual.id, periodo);
      const [dias, posts] = await Promise.all([api.diario(atual.id, r.periodo.de, r.periodo.ate), api.posts(atual.id, periodo)]);
      if (vivo) setDados({ r, dias, posts });
    })().catch((e: unknown) => vivo && setErro(mensagemDe(e)));
    return () => {
      vivo = false;
    };
  }, [atual, periodo, tentativa]);

  const posts = useMemo(() => (dados ? ordenarPosts(dados.posts, ordem.coluna, ordem.desc) : []), [dados, ordem]);

  if (!atual) {
    return (
      <div className="flex flex-col gap-7">
        <Titulo className="mb-0" sobre="Desempenho" texto="Os números são de uma conta por vez.">Analytics</Titulo>
        <ul className="flex flex-wrap gap-3">
          {contas.map((c) => (
            <li key={c.id}><Link href={hrefDe({ tela: "analytics" }, c.id)} className="flex min-h-11 items-center rounded-full border border-borda bg-cartao px-4 font-semibold" style={{ color: c.cor }}>{c.nome}</Link></li>
          ))}
        </ul>
      </div>
    );
  }

  const ordenarPor = (c: ColunaPost) => setOrdem((o) => ({ coluna: c, desc: o.coluna === c ? !o.desc : true }));

  return (
    <div className="flex min-w-0 flex-col gap-7">
      <Titulo sobre={`${atual.nome} · Desempenho`} texto="Números da conta contra o período anterior de mesmo tamanho." className="mb-0" acao={<SeletorPeriodo dias={periodo} aoMudar={setPeriodo} />}>Analytics</Titulo>
      {erro ? (
        <div className="flex flex-col items-start gap-3"><Erro>{erro}</Erro><Botao onClick={() => setTentativa((t) => t + 1)}>Tentar de novo</Botao></div>
      ) : !dados ? <Carregando /> : (
        <>
          <section aria-label="Números do período">
            <div className="grid grid-cols-1 gap-4 min-[520px]:grid-cols-2 lg:grid-cols-4">
              <Numero rotulo="Alcance" valor={dados.r.periodo.totais.alcance} r={dados.r} metrica="alcance" />
              <Numero rotulo="Visualizações" valor={dados.r.periodo.totais.views} r={dados.r} metrica="views" />
              <Numero rotulo="Visitas ao perfil" valor={dados.r.periodo.totais.visitasPerfil} r={dados.r} metrica="visitasPerfil" />
              <Numero rotulo="Contas engajadas" valor={dados.r.periodo.totais.contasEngajadas} r={dados.r} metrica="contasEngajadas" />
            </div>
          </section>
          <Cartao titulo="Por dia"><GraficoDiario de={dados.r.periodo.de} ate={dados.r.periodo.ate} dias={dados.dias} /></Cartao>
          <Cartao titulo={`Posts dos últimos ${periodo} dias`}>
            {posts.length === 0 ? <p className="text-sm text-suave">Nenhum post no período.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className={CABECALHO_TABELA}>
                    <tr>
                      <th className="py-2 pr-3 font-semibold">Post</th>
                      {COLUNAS.map((c) => (
                        <th key={c.id} aria-sort={ordem.coluna === c.id ? (ordem.desc ? "descending" : "ascending") : "none"} className="pr-3">
                          <button type="button" onClick={() => ordenarPor(c.id)} className="min-h-11 font-semibold ">
                            {c.rotulo}{ordem.coluna === c.id ? (ordem.desc ? " ↓" : " ↑") : ""}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-filete border-t border-filete">
                    {posts.map((p) => (
                      <tr key={p.mediaId}>
                        <td className="max-w-56 py-3 pr-3">
                          <span className="block truncate" title={p.legenda ?? ""}>{p.legenda?.split("\n")[0] ?? p.tipo}</span>
                          <span className="flex gap-3 text-xs text-apoio">
                            {p.permalink?.startsWith(PREFIXO_IG) && <a href={p.permalink} target="_blank" rel="noreferrer" className="underline">Instagram</a>}
                            {p.pecaId && <Link href={hrefDe({ tela: "peca", id: p.pecaId }, atual.id)} className="underline">Peça</Link>}
                          </span>
                        </td>
                        <td className="pr-3 whitespace-nowrap">{dataCurta(p.publicadoEm).slice(0, 9)}</td>
                        {(["alcance", "views", "curtidas", "comentarios", "salvos", "compartilhamentos"] as const).map((k) => (
                          <td key={k} className="pr-3 tabular-nums">{p[k] === null ? "—" : NUM.format(p[k]!)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Cartao>
          {(atual.youtubeEstado ?? "ausente") !== "ausente" && <VideosYoutube contaId={atual.id} dias={periodo} />}
        </>
      )}
    </div>
  );
}
