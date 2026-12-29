import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { dataCurta, diaSP, horaSP, instanteSP } from "../lib/datas";
import { Link, navegar } from "../lib/navegacao";
import { acoesDaPeca, gerarPedeHorario, lerFontes, type Acao } from "../lib/regras";
import { arredondar, horarioSugerido } from "../lib/horario";
import { hrefDe } from "../lib/rotas";
import type { Conta, Peca } from "../lib/tipos";
import { Botao, CAMPO, Carregando, Cartao, Erro, ChipEstado, mensagemDe } from "../componentes/ui";
import { FormHorario } from "../componentes/FormHorario";
import { useConfirmacao } from "../componentes/useConfirmacao";

function Previa({ peca }: { peca: Peca }) {
  const [i, setI] = useState(0);
  const midias = peca.midias;
  if (midias.length === 0) return <p className="text-sm text-suave">Sem mídia.</p>;
  const idx = Math.min(i, midias.length - 1);
  const m = midias[idx]!;
  if (m.tipo === "mp4") {
    return <video controls preload="metadata" src={api.urlMidia(peca.id, m.ordem)} className="max-h-[70vh] w-full rounded-xl bg-black" />;
  }
  return (
    <div className="flex flex-col gap-3">
      <img src={api.urlMidia(peca.id, m.ordem)} alt={`Slide ${m.ordem} de ${midias.length}`} className="w-full rounded-xl border border-filete" />
      {midias.length > 1 && (
        <div className="flex items-center justify-between">
          <Botao variante="secundario" className="min-w-11" onClick={() => setI(Math.max(0, idx - 1))} disabled={idx === 0} aria-label="Slide anterior">‹</Botao>
          <span className="text-sm text-apoio">{idx + 1} / {midias.length}</span>
          <Botao variante="secundario" className="min-w-11" onClick={() => setI(Math.min(midias.length - 1, idx + 1))} disabled={idx >= midias.length - 1} aria-label="Próximo slide">›</Botao>
        </div>
      )}
    </div>
  );
}

const ROTULO: Record<Acao, string> = {
  vetar: "Vetar", publicarAgora: "Publicar agora", reprogramar: "Reprogramar", gerarDeNovo: "Gerar de novo", conferido: "Conferido",
};
// Ações que pedem confirmação no próprio botão (sem diálogo do navegador).
const CONFIRMA: Partial<Record<Acao, string>> = {
  vetar: "Confirmar: vetar esta peça?",
  publicarAgora: "Confirmar: publicar agora?",
  gerarDeNovo: "Confirmar: descartar esta peça e gerar outra?",
};

const PREFIXO_IG = "https://www.instagram.com/";

function Acoes({ peca, conta, contaUrl, aoMudar }: { peca: Peca; conta: Conta; contaUrl: string | null; aoMudar: () => void }) {
  const acoes = acoesDaPeca(peca, conta);
  const conf = useConfirmacao<Acao>();
  const [aberta, setAberta] = useState<"reprogramar" | "gerarNovoHorario" | "conferido" | null>(null);
  // Peça reprogramada: o horário vigente é publicarEm; senão, o da ocorrência.
  const referencia = peca.publicarEm ?? peca.ocorrencia.horario;
  const horarioAtual = new Date(referencia);
  const [dia, setDia] = useState(diaSP(horarioAtual));
  const [hora, setHora] = useState(horaSP(horarioAtual));
  const [permalink, setPermalink] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const rodar = async (f: () => Promise<unknown>, depois: () => void = aoMudar) => {
    setOcupado(true);
    setErro(null);
    try {
      await f();
      conf.desarmar();
      setAberta(null);
      depois();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  const executar = (a: Acao) => {
    if (a === "reprogramar") {
      conf.desarmar();
      if (aberta !== a) {
        const agora = Date.now();
        // Referência já vencida (ou a menos de 1 min): abre com agora + 5 min, não com um horário que a API recusa.
        const inicial = horarioAtual.getTime() < agora + 60_000 ? arredondar(agora + 5 * 60_000) : horarioAtual;
        setDia(diaSP(inicial));
        setHora(horaSP(inicial));
      }
      return setAberta(aberta === a ? null : a);
    }
    if (a === "conferido") {
      conf.desarmar();
      setErroLink(null);
      return setAberta(aberta === a ? null : a);
    }
    // Sem folga até o horário de referência, gerar de novo exige um horário novo (a API recusa com 422 sem ele).
    // O formulário abre com um horário que dá folga, nunca com o que já não serve.
    if (a === "gerarDeNovo" && gerarPedeHorario(referencia, conta, new Date())) {
      conf.desarmar();
      if (aberta !== "gerarNovoHorario") {
        const sugerido = horarioSugerido(conta, new Date());
        setDia(diaSP(sugerido));
        setHora(horaSP(sugerido));
      }
      return setAberta(aberta === "gerarNovoHorario" ? null : "gerarNovoHorario");
    }
    // 1º clique arma; clique duplo logo após armar é ignorado; o seguinte executa.
    if (!conf.clicar(a)) return;
    if (a === "vetar") return rodar(() => api.vetar(peca.id));
    if (a === "publicarAgora") return rodar(() => api.publicarAgora(peca.id));
    if (a === "gerarDeNovo") return rodar(() => api.gerarDeNovo(peca.ocorrencia.id, peca.publicarEm ?? undefined), irParaCronograma);
  };

  // Gerar de novo apaga esta peça: recarregá-la daria 404, então volta ao Cronograma.
  const irParaCronograma = () => navegar(hrefDe({ tela: "cronograma", mes: null }, contaUrl));

  const [erroLink, setErroLink] = useState<string | null>(null);
  const confirmarSaiu = () => {
    const link = permalink.trim();
    if (link && (link.length > 300 || !link.startsWith(PREFIXO_IG))) {
      return setErroLink(`O link precisa começar com ${PREFIXO_IG} e ter até 300 caracteres.`);
    }
    setErroLink(null);
    void rodar(() => api.conferido(peca.id, true, link || undefined));
  };

  if (acoes.length === 0) return <p className="text-sm text-suave">Nenhuma ação disponível neste estado.</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {acoes.map((a) => (
          <Botao key={a} variante={a === "vetar" || a === "gerarDeNovo" ? "perigo" : a === "publicarAgora" ? "primario" : "secundario"} disabled={ocupado} onClick={() => executar(a)}>
            {conf.armada === a ? CONFIRMA[a] : ROTULO[a]}
          </Botao>
        ))}
      </div>
      {aberta === "reprogramar" && (
        <FormHorario
          rotulo="Salvar horário"
          dia={dia} diaMin={diaSP(new Date())} hora={hora} setDia={setDia} setHora={setHora} ocupado={ocupado}
          aoEnviar={() => void rodar(() => api.reprogramar(peca.id, instanteSP(dia, hora).toISOString()))}
        />
      )}
      {aberta === "gerarNovoHorario" && (
        <FormHorario
          aviso="O horário marcado já não dá tempo de gerar. Escolha um novo. A peça atual será descartada."
          rotulo="Gerar neste horário"
          dia={dia} diaMin={diaSP(new Date())} hora={hora} setDia={setDia} setHora={setHora} ocupado={ocupado}
          aoEnviar={() => void rodar(() => api.gerarDeNovo(peca.ocorrencia.id, instanteSP(dia, hora).toISOString()), irParaCronograma)}
        />
      )}
      {aberta === "conferido" && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-apoio">Olhe o Instagram e diga se o post saiu.</p>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Link do post (opcional)
            <input type="url" maxLength={300} value={permalink} onChange={(e) => setPermalink(e.target.value)} placeholder="https://www.instagram.com/p/…" className={CAMPO} />
          </label>
          {erroLink && <Erro>{erroLink}</Erro>}
          <div className="flex gap-2">
            <Botao disabled={ocupado} onClick={confirmarSaiu}>Saiu</Botao>
            <Botao variante="secundario" disabled={ocupado} onClick={() => void rodar(() => api.conferido(peca.id, false))}>Não saiu</Botao>
          </div>
        </div>
      )}
      {erro && <Erro>{erro}</Erro>}
    </div>
  );
}

export function TelaPeca({ id, contas, conta }: { id: string; contas: Conta[]; conta: string | null }) {
  const [peca, setPeca] = useState<Peca | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [avisoRecarga, setAvisoRecarga] = useState<string | null>(null);
  const temPeca = useRef(false);

  const carregar = useCallback(() => {
    api.peca(id).then(
      (p) => {
        temPeca.current = true;
        setPeca(p);
        setErroCarga(null);
        setAvisoRecarga(null);
      },
      (e: unknown) => {
        // Já há peça na tela: a falha vira aviso e a última peça continua visível.
        if (temPeca.current) setAvisoRecarga(mensagemDe(e));
        else setErroCarga(mensagemDe(e));
      },
    );
  }, [id]);
  useEffect(carregar, [carregar]);

  if (!peca) {
    return erroCarga ? (
      <div className="flex flex-col items-start gap-3">
        <Erro>{erroCarga}</Erro>
        <Botao onClick={carregar}>Tentar de novo</Botao>
      </div>
    ) : (
      <Carregando />
    );
  }
  const dona = contas.find((c) => c.id === peca.conta.id);
  const fontes = lerFontes(peca.post);
  const horario = peca.publicarEm ?? peca.ocorrencia.horario;

  return (
    <div className="flex min-w-0 flex-col gap-7">
      <header>
        <Link href={hrefDe({ tela: "cronograma", mes: null }, conta)} className="inline-flex min-h-11 items-center text-sm font-semibold text-apoio hover:text-tinta">← Cronograma</Link>
        <p className="mt-1 text-xs leading-[1.2] font-semibold text-suave ">
          {peca.conta.nome} · {peca.slot.formato} · {peca.slot.pilar}
        </p>
        <h1 className="mt-2.5 text-[clamp(30px,4.5vw,44px)] leading-[1.08] font-normal tracking-[-0.035em] [overflow-wrap:anywhere]">{peca.titulo ?? "Sem título"}</h1>
        {peca.ocorrencia.briefing && (
          <p className="mt-2 text-sm whitespace-pre-wrap text-apoio [overflow-wrap:anywhere]">Tema pedido: {peca.ocorrencia.briefing}</p>
        )}
        {peca.design && <p className="mt-2 text-sm text-apoio [overflow-wrap:anywhere]">Design: {peca.design.nome}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-apoio">
          <ChipEstado ponto estado={peca.estado} />
          <span>{dataCurta(horario)}</span>
          {peca.permalink?.startsWith(PREFIXO_IG) && <a href={peca.permalink} target="_blank" rel="noreferrer" className="underline">Ver no Instagram</a>}
        </div>
      </header>

      {avisoRecarga && (
        <div className="flex flex-wrap items-center gap-3">
          <Erro>Não deu para atualizar a peça: {avisoRecarga}</Erro>
          <Botao variante="secundario" onClick={carregar}>Tentar de novo</Botao>
        </div>
      )}
      {peca.erro && <Erro>{peca.erro}</Erro>}
      {peca.conferirAMao && (
        <p className="rounded-xl border border-alerta/40 bg-alerta-claro px-4 py-3.5 text-sm text-alerta-texto">
          Não deu para saber se esta peça saiu. Confira no Instagram e marque em "Conferido".
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_1fr] lg:items-start">
        <Cartao titulo="Prévia"><Previa peca={peca} /></Cartao>
        <div className="flex min-w-0 flex-col gap-4">
          <Cartao titulo="Ações">{dona ? <Acoes peca={peca} conta={dona} contaUrl={conta} aoMudar={carregar} /> : <p className="text-sm text-suave">Conta não encontrada.</p>}</Cartao>
          <Cartao titulo="Legenda">
            <pre className="font-sans text-sm whitespace-pre-wrap">{peca.legenda ?? "Sem legenda."}</pre>
          </Cartao>
          <Cartao titulo="Fontes">
            {fontes.length === 0 ? (
              <p className="text-sm text-suave">Sem fontes registradas.</p>
            ) : (
              <ul className="flex flex-col gap-3 text-sm">
                {fontes.map((f) => (
                  <li key={f.url + f.afirmacao}>
                    <p>{f.afirmacao}</p>
                    <a href={f.url} target="_blank" rel="noreferrer" className="break-all text-apoio underline">{f.veiculo ?? f.url}</a>
                    {f.data && <span className="text-suave"> · {f.data}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Cartao>
        </div>
      </div>
    </div>
  );
}
