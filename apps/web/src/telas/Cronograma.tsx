import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent,
} from "@dnd-kit/core";
import { api, ApiError } from "../lib/api";
import { diaDaSemana, diaSP, gradeDoMes, horaSP, moverParaDia, rotuloMes, somarDias, somarMeses } from "../lib/datas";
import { feriado } from "../lib/feriados";
import { Link, navegar, useLocalizacao } from "../lib/navegacao";
import { podeArrastar, podeSoltarEm, rotuloDoItem, ROTULO_ESTADO } from "../lib/regras";
import { podeAgendarEm } from "../lib/avulso";
import { hrefDe } from "../lib/rotas";
import type { Conta, EstadoOcorrencia, ItemCronograma } from "../lib/tipos";
import { Carregando, Erro, Titulo, mensagemDe } from "../componentes/ui";
import { PainelAgendar } from "./PainelAgendar";
import { PainelLateral } from "./PainelLateral";

const INSTRUCOES = {
  draggable: "Para mover, pressione Espaço, use as setas e pressione Espaço de novo para soltar. Escape cancela. Enter abre os detalhes; Escape fecha o painel.",
};
const ANUNCIOS: Announcements = {
  onDragStart: () => "Peça levantada.",
  onDragOver: ({ over }) => (over ? `Sobre o dia ${over.id}.` : "Fora da grade."),
  onDragEnd: ({ over }) => (over ? `Peça solta no dia ${over.id}.` : "Peça solta fora da grade; nada mudou."),
  onDragCancel: () => "Movimento cancelado.",
};

const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

// Forma de cada estado no mini-cartão da grade (a mesma da legenda).
const ESTILO_ITEM: Record<EstadoOcorrencia, string> = {
  vaga: "border-dashed border-tracejado bg-transparent text-apoio",
  gerando: "border-info-texto bg-info-claro text-tinta",
  ensaio: "border-borda bg-cartao text-tinta",
  programada: "border-acao bg-acao text-acao-texto",
  publicando: "border-acao bg-acao text-acao-texto",
  publicada: "border-ok bg-chip-ok-fundo text-tinta",
  falhou: "border-erro bg-erro-claro text-tinta",
  vetada: "border-suave bg-feriado text-suave",
  pulada: "border-dashed border-suave bg-feriado text-suave",
  perdida: "border-erro/50 bg-feriado text-suave",
};

// Estados que a forma sozinha não distingue (cor não pode ser a única pista): o rótulo entra como texto no item.
const COM_RODAPE: EstadoOcorrencia[] = ["gerando", "publicando", "publicada", "falhou", "vetada", "pulada", "perdida"];

const LEGENDA: { rotulo: string; forma: string }[] = [
  { rotulo: "Vaga (sem peça ainda)", forma: ESTILO_ITEM.vaga },
  { rotulo: "Ensaio (gerada, não publica)", forma: ESTILO_ITEM.ensaio },
  { rotulo: ROTULO_ESTADO.gerando, forma: ESTILO_ITEM.gerando },
  { rotulo: ROTULO_ESTADO.programada, forma: ESTILO_ITEM.programada },
  { rotulo: ROTULO_ESTADO.publicando, forma: ESTILO_ITEM.publicando },
  { rotulo: ROTULO_ESTADO.publicada, forma: ESTILO_ITEM.publicada },
  { rotulo: ROTULO_ESTADO.falhou, forma: ESTILO_ITEM.falhou },
  { rotulo: ROTULO_ESTADO.vetada, forma: ESTILO_ITEM.vetada },
  { rotulo: ROTULO_ESTADO.pulada, forma: ESTILO_ITEM.pulada },
  { rotulo: ROTULO_ESTADO.perdida, forma: ESTILO_ITEM.perdida },
  { rotulo: "Feriado", forma: "border-transparent bg-feriado" },
];

const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function ConteudoItem({ item }: { item: ItemCronograma }) {
  return (
    <>
      <span className="flex items-center items-baseline! gap-[5px] text-xs font-semibold">
        <span aria-hidden="true" className="h-[7px] w-[7px] flex-none rounded-full" style={{ background: item.conta.cor }} />
        <span>{horaSP(new Date(item.horario))}<span className="md:hidden 2xl:inline"> · </span><span className="md:block 2xl:inline">{maiuscula(item.slot.formato)}</span></span>
      </span>
      {item.avulsa && <span className="text-xs font-bold">Avulsa</span>}
      {COM_RODAPE.includes(item.estado) && <span className="text-xs font-bold">{ROTULO_ESTADO[item.estado]}</span>}
      <span className="line-clamp-2 text-xs leading-[1.3] [overflow-wrap:anywhere]">{rotuloDoItem(item)}</span>
    </>
  );
}

function Item({ item, conta, selecionado, aoClicar }: { item: ItemCronograma; conta: Conta | undefined; selecionado: boolean; aoClicar: () => void }) {
  // Programada só arrasta se a conta publica e a peça não pede conferência; sem a conta carregada, não arrasta.
  const arrasta = conta ? podeArrastar(item, conta) : false;
  // O item não se move: quem segue o ponteiro é a cópia no DragOverlay (fora da grade rolável).
  // Mover o próprio item com transform alargava a área rolável da grade e a rolagem automática disparava sem fim.
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: item.id, disabled: !arrasta });
  // O nome acessível começa pelo texto visível (hora, formato e, quando mostrado, o estado), depois título e conta.
  const mostraEstado = COM_RODAPE.includes(item.estado);
  const visivel = `${horaSP(new Date(item.horario))} · ${maiuscula(item.slot.formato)}${mostraEstado ? ` · ${ROTULO_ESTADO[item.estado]}` : ""}`;
  const rotulo = `${visivel}${item.avulsa ? ", avulsa" : ""}, ${rotuloDoItem(item)}, ${item.conta.nome}${mostraEstado ? "" : `, ${ROTULO_ESTADO[item.estado]}`}`;
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-testid={`item-${item.id}`}
      data-estado={item.estado}
      onClick={aoClicar}
      {...(arrasta ? attributes : {})}
      {...(arrasta ? listeners : {})}
      aria-label={rotulo}
      className={`flex min-h-11 w-full flex-col gap-[3px] rounded-xl border px-[7px] py-1.5 text-left ${ESTILO_ITEM[item.estado]} ${selecionado ? "ring-2 ring-tinta ring-offset-2 ring-offset-fundo" : ""} ${isDragging ? "opacity-40" : ""} ${arrasta ? "cursor-grab" : "cursor-pointer"}`}
    >
      <ConteudoItem item={item} />
    </button>
  );
}

// `soDesktop`: no celular a grade vira lista por dia, sem os dias de outro mês, os passados vazios e os recolhidos.
function Dia({ dia, doMes, hoje, soDesktop, aoAgendar, children }: { dia: string; doMes: boolean; hoje: string; soDesktop: boolean; aoAgendar?: () => void; children: ReactNode }) {
  const aceita = podeSoltarEm(dia, hoje);
  const { setNodeRef, isOver } = useDroppable({ id: dia, disabled: !aceita });
  const nomeFeriado = feriado(dia);
  const ehHoje = dia === hoje;
  return (
    <div
      ref={setNodeRef}
      data-dia={dia}
      className={`${soDesktop ? "hidden md:flex" : "flex"} flex-col gap-1.5 rounded-2xl p-2 md:min-h-32 bg-fundo ${doMes ? "" : "opacity-55"} ${isOver && aceita ? "bg-info-claro!" : ""}`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[13px] font-semibold ${ehHoje ? "bg-acao text-acao-texto" : "text-apoio"}`}>
          {Number(dia.slice(8, 10))}
        </span>
        <span className="mr-auto text-xs text-suave md:hidden">{SEMANA[diaDaSemana(dia)]}</span>
        {ehHoje && <span className="text-[10px] font-semibold text-suave">hoje</span>}
        {aoAgendar && (
          <button
            type="button"
            data-testid={`agendar-${dia}`}
            aria-label={`Agendar postagem em ${dia.slice(8, 10)}/${dia.slice(5, 7)}`}
            onClick={aoAgendar}
            className="-my-[3px] ml-auto flex h-7 w-7 items-center justify-center rounded-full border border-borda max-md:h-11 max-md:w-11 text-[15px] font-semibold leading-none text-apoio hover:border-suave hover:text-tinta"
          >
            +
          </button>
        )}
      </div>
      {nomeFeriado && <span className="rounded-lg bg-feriado px-1.5 py-[3px] text-xs font-semibold text-apoio hyphens-auto [overflow-wrap:anywhere]">{nomeFeriado}</span>}
      {children}
    </div>
  );
}

// Abaixo da largura em que o painel cabe ao lado, ele fica embaixo da grade: ao abrir, rola até ele e põe o foco nele.
function PainelVisivel({ children, aoFechar }: { children: ReactNode; aoFechar: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape") aoFechar(); }} className="min-w-0 flex-[1_1_280px] outline-none">
      {children}
    </div>
  );
}

export function Cronograma({ conta, mes: mesUrl, contas }: { conta: string | null; mes: string | null; contas: Conta[] }) {
  const hoje = diaSP(new Date());
  const mes = mesUrl ?? hoje.slice(0, 7);
  const grade = useMemo(() => gradeDoMes(mes), [mes]);
  const de = grade[0]![0]!.dia;
  const ate = grade[grade.length - 1]![6]!.dia;
  const [itens, setItens] = useState<ItemCronograma[] | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [agendarDia, setAgendarDia] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const [movendo, setMovendo] = useState(false);
  const [arrastandoId, setArrastandoId] = useState<string | null>(null);
  const movendoRef = useRef(false); // trava síncrona: dois soltares no mesmo tick não passam pelo estado

  const carregar = useCallback(
    () => api.cronograma(de, ate, conta).then(setItens, (e: unknown) => setErro(mensagemDe(e))),
    [de, ate, conta],
  );
  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Contas ativas sem nenhum slot ativo: a grade fica vazia, então avisa onde montar.
  const [semGrade, setSemGrade] = useState<Conta[]>([]);
  useEffect(() => {
    let vivo = true;
    const alvo = contas.filter((ct) => ct.ativa && (conta === null || ct.id === conta));
    void Promise.all(alvo.map((ct) => api.slots(ct.id).then((sl) => (sl.some((x) => x.ativo) ? null : ct), () => null))).then((r) => {
      if (vivo) setSemGrade(r.filter((x): x is Conta => x !== null));
    });
    return () => {
      vivo = false;
    };
  }, [contas, conta]);

  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    // Enter fica livre para o click normal do botão (abre o painel); só Espaço inicia e solta o arrasto.
    useSensor(KeyboardSensor, { keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space"] } }),
  );

  const aoSoltar = async (ev: DragEndEvent) => {
    setArrastandoId(null);
    if (movendoRef.current) {
      // Um soltar em andamento: ignora outro até terminar.
      if (ev.over) setErro("Aguarde a mudança anterior terminar.");
      return;
    }
    const destino = ev.over ? String(ev.over.id) : null;
    const item = itens?.find((i) => i.id === ev.active.id);
    if (!destino || !item || !itens) return;
    if (diaSP(new Date(item.horario)) === destino || !podeSoltarEm(destino, hoje)) return;
    const novo = moverParaDia(item.horario, destino);
    const antes = itens;
    movendoRef.current = true;
    setMovendo(true);
    setErro(null);
    setItens(itens.map((i) => (i.id === item.id ? { ...i, horario: novo } : i))); // otimista
    try {
      if (item.estado === "programada" && item.pecaId) await api.reprogramar(item.pecaId, novo);
      else await api.moverOcorrencia(item.id, novo);
      setErro(null); // limpa um "Aguarde…" gravado durante esta mudança
      await carregar();
    } catch (e) {
      setItens(antes); // volta para onde estava
      setErro(mensagemDe(e));
      // Timeout ou rede: o servidor pode ter aplicado a mudança; recarrega para mostrar o estado real.
      if (!(e instanceof ApiError)) await carregar();
    } finally {
      movendoRef.current = false;
      setMovendo(false);
    }
  };

  const porDia = useMemo(() => {
    const m = new Map<string, ItemCronograma[]>();
    for (const i of itens ?? []) {
      const d = diaSP(new Date(i.horario));
      m.set(d, [...(m.get(d) ?? []), i]);
    }
    return m;
  }, [itens]);

  // Celular, mês corrente: a lista abre em anteontem; o que veio antes fica atrás do botão.
  const corte = somarDias(hoje, -2);
  const [verAnteriores, setVerAnteriores] = useState(false);
  const temAnteriores = [...porDia.keys()].some((d) => d < corte && d.slice(0, 7) === mes) && mes === hoje.slice(0, 7);

  // "Agendar postagem" da barra de cima: ?agendar=1 abre o formulário de hoje e sai da URL.
  const { search } = useLocalizacao();
  useEffect(() => {
    const q = new URLSearchParams(search);
    if (!q.has("agendar")) return;
    q.delete("agendar");
    setSelId(null);
    setAviso(null);
    setAgendarDia(hoje);
    const resto = q.toString();
    navegar(`/cronograma${resto ? `?${resto}` : ""}`, true);
  }, [search, hoje]);

  const selecionado = itens?.find((i) => i.id === selId) ?? null;
  const arrastando = itens?.find((i) => i.id === arrastandoId) ?? null;
  const nomeConta = contas.find((ct) => ct.id === conta)?.nome ?? "Todas as contas";

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 8000);
    return () => clearTimeout(t);
  }, [aviso]);

  const aoCriar = (criada: { conta: string; dia: string; hora: string }) => {
    const ct = contas.find((x) => x.id === criada.conta);
    const ddmm = `${criada.dia.slice(8, 10)}/${criada.dia.slice(5, 7)}`;
    let texto = `Pedido criado para @${ct?.handle ?? criada.conta} em ${ddmm} às ${criada.hora}.`;
    if (conta !== null && criada.conta !== conta) texto += ` Ela não aparece neste filtro; veja em ${ct?.nome ?? criada.conta}.`;
    setAviso(texto);
    const dia = agendarDia;
    setAgendarDia(null);
    void carregar();
    // Devolve o foco ao "+" do dia depois do recarregamento.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="agendar-${dia}"]`)?.focus());
  };

  const fecharPainel = () => {
    const id = selId;
    setSelId(null);
    // Esc e ✕ devolvem o foco ao item que abriu o painel.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="item-${id}"]`)?.focus());
  };

  const fecharAgendar = () => {
    const dia = agendarDia;
    setAgendarDia(null);
    // Esc e ✕ devolvem o foco ao "+" que abriu o formulário.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="agendar-${dia}"]`)?.focus());
  };

  const botaoMes = "flex h-11 w-11 items-center justify-center rounded-full border border-borda bg-cartao text-tinta hover:border-suave";
  const chip = (ativo: boolean) =>
    `flex min-h-10 items-center gap-[7px] rounded-full border px-3 text-[13px] font-semibold ${ativo ? "border-acao bg-acao text-acao-texto" : "border-borda bg-cartao text-tinta hover:border-suave"}`;

  return (
    <div className="flex flex-col gap-[22px]">
      <Titulo className="" sobre={`${nomeConta} · Planejamento`} texto="Arraste uma peça ou uma vaga para mudar o dia. Clique para ver o estado e o que fazer.">
        Cronograma
      </Titulo>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5">
        <div className="flex items-center gap-2">
          <h2 className="m-0 mr-2 text-2xl font-normal tracking-[-0.03em]">{rotuloMes(mes)}</h2>
          <Link href={hrefDe({ tela: "cronograma", mes: somarMeses(mes, -1) }, conta)} aria-label="Mês anterior" className={botaoMes}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          </Link>
          <Link href={hrefDe({ tela: "cronograma", mes: somarMeses(mes, 1) }, conta)} aria-label="Próximo mês" className={botaoMes}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
          </Link>
          <Link href={hrefDe({ tela: "cronograma", mes: null }, conta)} className="flex min-h-11 items-center rounded-full border border-borda bg-cartao px-3.5 text-sm font-semibold text-tinta hover:border-suave">Hoje</Link>
        </div>
        <div role="group" aria-label="Filtrar por conta" className="flex flex-wrap gap-1.5">
          <Link href={hrefDe({ tela: "cronograma", mes: mesUrl }, null)} aria-current={conta === null ? "true" : undefined} className={chip(conta === null)}>Todas</Link>
          {contas.map((ct) => (
            <Link key={ct.id} href={hrefDe({ tela: "cronograma", mes: mesUrl }, ct.id)} aria-current={conta === ct.id ? "true" : undefined} className={chip(conta === ct.id)}>
              <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: ct.cor }} />
              {ct.nome}
            </Link>
          ))}
          <Link href="/contas" aria-label="Adicionar conta" className="flex min-h-10 items-center rounded-full border border-dashed border-tracejado px-3 text-[13px] font-semibold text-apoio hover:border-suave">
            + Conta
          </Link>
        </div>
      </div>

      <ul className="m-0 flex list-none flex-wrap gap-x-[18px] gap-y-2 p-0 text-xs text-apoio" aria-label="Legenda">
        {LEGENDA.map((l) => (
          <li key={l.rotulo} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`h-2.5 w-3.5 rounded-[3px] border ${l.forma}`} />
            {l.rotulo}
          </li>
        ))}
      </ul>

      {aviso && <p role="status" data-testid="aviso-criado" className="m-0 rounded-2xl border border-filete bg-cartao px-3.5 py-2.5 text-sm text-tinta">{aviso}</p>}

      {erro && <Erro>{erro}</Erro>}

      {semGrade.map((ct) => (
        <div key={ct.id} className="rounded-xl border border-dashed border-tracejado bg-cartao p-7 text-[15px] text-apoio">
          A conta @{ct.handle} ainda não tem grade. Monte a grade em{" "}
          <Link href={hrefDe({ tela: "contas" }, ct.id)} className="font-semibold text-tinta underline">Contas</Link>.
        </div>
      ))}
      <div className="flex flex-wrap items-start gap-[18px]">
        <div className="min-w-0 flex-[3_1_760px] overflow-x-auto rounded-[24px] border border-filete bg-cartao p-3 shadow-cartao md:p-4">
          {temAnteriores && (
            <button type="button" onClick={() => setVerAnteriores((v) => !v)} aria-pressed={verAnteriores} className="mb-3 min-h-11 w-full rounded-full border border-borda px-4 text-sm font-semibold md:hidden">
              {verAnteriores ? "Recolher dias anteriores" : "Mostrar dias anteriores"}
            </button>
          )}
          <div className="flex flex-col md:min-w-[700px] gap-2">
            {itens === null ? (
              <Carregando />
            ) : (
              <DndContext
                sensors={sensores}
                accessibility={{ screenReaderInstructions: INSTRUCOES, announcements: ANUNCIOS }}
                onDragStart={(ev) => setArrastandoId(String(ev.active.id))}
                onDragCancel={() => setArrastandoId(null)}
                onDragEnd={(ev) => void aoSoltar(ev)}
              >
                <div className={`grid gap-2 md:grid-cols-7 ${movendo ? "opacity-70" : ""}`} aria-busy={movendo}>
                  {SEMANA.map((d) => (
                    <div key={d} className="hidden px-2 text-xs text-suave md:block">{d}</div>
                  ))}
                  {grade.flat().map((celula) => (
                    <Dia key={celula.dia} dia={celula.dia} doMes={celula.doMes} hoje={hoje} soDesktop={!celula.doMes || (celula.dia < hoje && (!porDia.has(celula.dia) || (temAnteriores && !verAnteriores && celula.dia < corte)))} aoAgendar={podeAgendarEm(celula.dia, hoje) ? () => { setSelId(null); setAviso(null); setAgendarDia(celula.dia); } : undefined}>
                      {(porDia.get(celula.dia) ?? []).map((i) => (
                        <Item key={i.id} item={i} conta={contas.find((ct) => ct.id === i.conta.id)} selecionado={i.id === selId} aoClicar={() => { setAgendarDia(null); setAviso(null); setSelId(i.id); }} />
                      ))}
                    </Dia>
                  ))}
                </div>
                {createPortal(
                  <DragOverlay dropAnimation={null}>
                    {arrastando && (
                      <div
                        aria-hidden="true"
                        className={`flex w-full cursor-grabbing flex-col gap-[3px] rounded-xl border px-[7px] py-1.5 text-left shadow-lg ${ESTILO_ITEM[arrastando.estado]}`}
                      >
                        <ConteudoItem item={arrastando} />
                      </div>
                    )}
                  </DragOverlay>,
                  document.body,
                )}
              </DndContext>
            )}
          </div>
        </div>
        {agendarDia ? (
          <PainelVisivel key={agendarDia} aoFechar={fecharAgendar}>
            <PainelAgendar
              dia={agendarDia}
              contas={contas}
              contaInicial={conta}
              aoCriar={aoCriar}
              aoImportar={() => carregar()}
              aoFechar={fecharAgendar}
            />
          </PainelVisivel>
        ) : selecionado ? (
          <PainelVisivel key={selecionado.id} aoFechar={fecharPainel}>
            <PainelLateral
              item={selecionado}
              conta={contas.find((ct) => ct.id === selecionado.conta.id)}
              contaUrl={conta}
              aoMudar={carregar}
              aoFechar={fecharPainel}
            />
          </PainelVisivel>
        ) : (
          <aside aria-label="Peça selecionada" className="min-w-0 flex-[1_1_280px] rounded-[24px] border border-filete bg-cartao shadow-cartao p-[22px] text-sm text-suave">
            Clique numa peça ou numa vaga para ver o estado e o que fazer.
          </aside>
        )}
      </div>
    </div>
  );
}
