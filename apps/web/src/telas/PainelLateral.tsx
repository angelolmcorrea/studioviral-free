import { Icone } from "../componentes/Icone";
import { useState } from "react";
import { api } from "../lib/api";
import { dataLonga, diaSP, horaSP, instanteSP } from "../lib/datas";
import { horarioSugerido } from "../lib/horario";
import { Link } from "../lib/navegacao";
import { acoesSemPeca, gerarPedeHorario, linkDoPost, podeDescartar, podeEditarPedido } from "../lib/regras";
import { hrefDe } from "../lib/rotas";
import type { Conta, ItemCronograma } from "../lib/tipos";
import { Botao, CAMPO, ChipEstado, Erro, mensagemDe } from "../componentes/ui";
import { FormHorario } from "../componentes/FormHorario";
import { useConfirmacao } from "../componentes/useConfirmacao";
import { SeletorDesign } from "../componentes/SeletorDesign";
import { useDesigns } from "../lib/useDesigns";
import { escolhaDaOcorrencia, opcoesDoSeletor } from "../lib/designs";

// Só a vaga sem peça mostra o seletor; o hook (uma requisição) fica aqui para as demais ocorrências não pagarem por ele.
function SeletorDaOcorrencia({ item, desabilitado, aoEscolher }: { item: ItemCronograma; desabilitado: boolean; aoEscolher: (id: string | null) => void }) {
  const dsg = useDesigns();
  if (!dsg.carregado) return null;
  const idPadrao = opcoesDoSeletor(dsg.designs, dsg.padroes, item.conta.id, item.slot.formato).find((o) => o.padrao)?.design.id;
  return (
    <SeletorDesign designs={dsg.designs} padroes={dsg.padroes} conta={item.conta.id} formato={item.slot.formato}
      valor={item.designId ?? item.designSlotId ?? null} desabilitado={desabilitado} legenda="Design desta postagem"
      aoMudar={(id) => aoEscolher(escolhaDaOcorrencia(id, item.designSlotId, idPadrao))} />
  );
}

export function PainelLateral({ item, conta, contaUrl, aoMudar, aoFechar }: {
  item: ItemCronograma; conta: Conta | undefined; contaUrl: string | null; aoMudar: () => void; aoFechar: () => void;
}) {
  const conf = useConfirmacao<"gerar" | "descartar">();
  const [pedindoHorario, setPedindoHorario] = useState(false);
  const h = new Date(item.horario);
  const [dia, setDia] = useState(diaSP(h));
  const [hora, setHora] = useState(horaSP(h));
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const acoes = conta ? acoesSemPeca(item, conta) : [];
  const editavel = conta ? podeEditarPedido(item, conta) : false;
  const [editando, setEditando] = useState(false);
  const [tema, setTema] = useState(item.briefing ?? "");

  const descartavel = podeDescartar(item);
  const linkPost = linkDoPost(item);
  const descartar = async () => {
    // 1º clique arma; o seguinte executa (apaga a peça e a mídia, sem volta).
    if (!conf.clicar("descartar")) return;
    setOcupado(true);
    setErro(null);
    try {
      await api.descartar(item.id);
      conf.desarmar();
      aoMudar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  const salvarPedido = async () => {
    const t = tema.trim();
    if (item.avulsa && t.length < 3) return setErro("Descreva o tema em pelo menos 3 caracteres.");
    if (t.length > 0 && t.length < 3) return setErro("O tema precisa de pelo menos 3 caracteres (ou deixe vazio para usar o pilar da grade).");
    const mudanca: { briefing?: string | null; horario?: string } = {};
    if (t !== (item.briefing ?? "")) mudanca.briefing = t === "" ? null : t;
    const novo = instanteSP(dia, hora);
    if (novo.getTime() !== h.getTime()) mudanca.horario = novo.toISOString();
    if (Object.keys(mudanca).length === 0) { setEditando(false); return; }
    setOcupado(true);
    setErro(null);
    try {
      await api.editarOcorrencia(item.id, mudanca);
      setEditando(false);
      aoMudar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  // Escolha da ocorrência; sem ela vale a do slot, e sem esta o padrão da conta.
  const trocarDesign = async (id: string | null) => {
    setOcupado(true);
    setErro(null);
    try {
      await api.designDaOcorrencia(item.id, id);
      aoMudar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  const enviar = async (horarioNovo?: string) => {
    setOcupado(true);
    setErro(null);
    try {
      await api.gerarDeNovo(item.id, horarioNovo);
      conf.desarmar();
      setPedindoHorario(false);
      aoMudar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  const gerar = () => {
    // Sem folga até o horário da ocorrência, pede um horário novo em vez de deixar a API recusar.
    if (conta && gerarPedeHorario(item.horario, conta, new Date())) {
      conf.desarmar();
      if (!pedindoHorario) {
        const sugerido = horarioSugerido(conta, new Date());
        setDia(diaSP(sugerido));
        setHora(horaSP(sugerido));
      }
      return setPedindoHorario((v) => !v);
    }
    // 1º clique arma; clique duplo logo após armar é ignorado; o seguinte executa.
    if (!conf.clicar("gerar")) return;
    void enviar();
  };

  // Nota cinza curta do estado (sem prometer o que a API não sabe); o erro da peça vai destacado, à parte.
  const nota =
    item.erro ? null :
    (item.estado === "vaga" ? "Ainda sem peça. A geração começa pouco antes do horário, se o worker estiver online."
      : item.estado === "ensaio" ? "Gerada em modo ensaio: não publica."
      : item.estado === "programada" ? `Peça pronta. Publica às ${horaSP(h)}.`
      : item.estado === "publicada" ? "Publicado. Os números entram no Analytics na próxima coleta."
      : null);
  const gerarVisivel = acoes.includes("gerarDeNovo");

  return (
    <aside
      aria-label="Peça selecionada"
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); aoFechar(); } }}
      className="flex min-w-0 flex-col gap-4 rounded-[24px] border border-filete bg-cartao shadow-cartao p-[22px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-apoio">
          <span aria-hidden="true" className="h-[9px] w-[9px] rounded-full" style={{ background: item.conta.cor }} />
          {item.conta.nome}
        </div>
        <button type="button" onClick={aoFechar} aria-label="Fechar" className="-my-2 -mr-2 grid h-11 w-11 place-items-center rounded-full text-apoio hover:bg-fundo hover:text-tinta"><Icone nome="x" tamanho={16} /></button>
      </div>
      <div className="flex flex-col gap-4 text-sm" data-testid="painel-lateral">
        <h2 className="m-0 text-2xl leading-[1.12] font-normal tracking-[-0.03em]">
          {item.titulo ?? item.briefing ?? (item.estado === "vaga" ? "Vaga (sem peça ainda)" : "Sem título")}
        </h2>
        <ChipEstado ponto estado={item.estado} className="self-start" />
        <dl className="m-0 grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 gap-y-2">
          <dt className="text-suave">Data</dt><dd className="m-0">{dataLonga(diaSP(h))}</dd>
          <dt className="text-suave">Horário</dt><dd className="m-0">{horaSP(h)}</dd>
          <dt className="text-suave">Formato</dt><dd className="m-0 capitalize">{item.slot.formato}</dd>
          {!item.avulsa && <><dt className="text-suave">Pilar</dt><dd className="m-0">{item.slot.pilar}</dd></>}
          {item.briefing && <><dt className="text-suave">Tema pedido</dt><dd className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{item.briefing}</dd></>}
        </dl>
        {item.erro && <Erro>{item.erro}</Erro>}
        {item.estado === "vaga" && !item.pecaId && (
          <SeletorDaOcorrencia item={item} desabilitado={ocupado} aoEscolher={(id) => void trocarDesign(id)} />
        )}
        {nota && <p className="m-0 rounded-2xl bg-fundo p-3 leading-normal text-apoio [overflow-wrap:anywhere]">{nota}</p>}
        {item.conferirAMao && <Erro>Conferir no Instagram se saiu.</Erro>}
        <div className="flex flex-wrap gap-2">
          {gerarVisivel && (
            <Botao variante="perigo" disabled={ocupado} onClick={gerar} className="px-3.5">
              {conf.armada === "gerar" ? "Confirmar: gerar de novo?" : "Gerar de novo"}
            </Botao>
          )}
          {editavel && (
            <Botao variante="secundario" disabled={ocupado} onClick={() => { setErro(null); setEditando((v) => !v); }} className="px-3.5">
              {editando ? "Cancelar edição" : "Editar pedido"}
            </Botao>
          )}
          {descartavel && (
            <Botao variante="perigo" disabled={ocupado} onClick={() => void descartar()} className="px-3.5">
              {conf.armada === "descartar" ? (item.pecaId ? "Confirmar: apagar a peça?" : "Confirmar: descartar?") : "Descartar"}
            </Botao>
          )}
          {linkPost && (
            <a href={linkPost} target="_blank" rel="noreferrer" className="flex min-h-11 items-center rounded-full border border-acao bg-acao px-3.5 text-sm font-semibold text-acao-texto hover:bg-acao-hover">
              Ir para o post
            </a>
          )}
          {item.pecaId && (
            <Link
              href={hrefDe({ tela: "peca", id: item.pecaId }, contaUrl)}
              className={`flex min-h-11 items-center rounded-full border px-3.5 text-sm font-semibold ${gerarVisivel ? "border-borda bg-cartao text-tinta hover:border-suave" : "border-acao bg-acao text-acao-texto hover:bg-acao-hover"}`}
            >
              Abrir peça
            </Link>
          )}
        </div>
        {editando && editavel && (
          <form
            data-testid="form-editar-pedido"
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(e) => { e.preventDefault(); void salvarPedido(); }}
          >
            <label className="flex flex-col gap-1 text-sm font-semibold">
              {item.avulsa ? "Tema ou briefing" : "Tema desta vaga (opcional)"}
              <textarea
                value={tema}
                onChange={(e) => setTema(e.target.value)}
                maxLength={2000}
                rows={4}
                placeholder={item.avulsa ? "" : `Vazio: segue o pilar da grade (${item.slot.pilar})`}
                className={`${CAMPO} py-2`}
              />
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm font-semibold">
                Dia
                <input type="date" value={dia} min={diaSP(new Date())} onChange={(e) => setDia(e.target.value)} required className={CAMPO} />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold">
                Hora (Brasília)
                <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} required className={CAMPO} />
              </label>
            </div>
            <Botao type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar pedido"}</Botao>
          </form>
        )}
        {pedindoHorario && (
          <FormHorario
            aviso="O horário original já não dá tempo de gerar. Escolha um novo."
            rotulo="Gerar neste horário"
            dia={dia} diaMin={diaSP(new Date())} hora={hora} setDia={setDia} setHora={setHora} ocupado={ocupado}
            aoEnviar={() => void enviar(instanteSP(dia, hora).toISOString())}
          />
        )}
        {erro && <Erro>{erro}</Erro>}
      </div>
    </aside>
  );
}
