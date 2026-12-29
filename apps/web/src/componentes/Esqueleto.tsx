import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { rotuloWorker } from "../lib/inicio";
import { Link } from "../lib/navegacao";
import { hrefDe, type Rota } from "../lib/rotas";
import { aplicarTema, temaSalvo, type Tema } from "../lib/tema";
import type { Conta, Modo, Sistema } from "../lib/tipos";
import { Icone, type NomeIcone } from "./Icone";

const SINAL_MS = 30_000;

function haQuanto(iso: string | null, agora: number): string {
  if (!iso) return "nunca";
  const s = Math.max(0, Math.round((agora - Date.parse(iso)) / 1000));
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  return `há ${Math.round(s / 3600)} h`;
}

export interface EstadoSistema { sistema: Sistema | null; erro: string | null; recarregar: () => void }

// Sinal do sistema a cada 30 s. Falha de leitura vira `erro` (o último dado bom continua em `sistema`).
export function useSistema(): EstadoSistema {
  const [s, setS] = useState<Sistema | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [volta, setVolta] = useState(0);
  useEffect(() => {
    let vivo = true;
    const ler = () => api.sistema().then(
      (r) => { if (vivo) { setS(r); setErro(null); } },
      (e: unknown) => { if (vivo) setErro(e instanceof Error ? e.message : String(e)); },
    );
    void ler();
    const t = setInterval(ler, SINAL_MS);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [volta]);
  return { sistema: s, erro, recarregar: () => setVolta((v) => v + 1) };
}

const COR_MODO: Record<Modo, string> = {
  ensaio: "bg-ensaio",
  direto: "bg-ok",
  veto: "bg-ok",
  aprovar: "bg-ok",
  desligado: "bg-tracejado",
};

// "Loja Exemplo" → CI; nome de uma palavra só → a primeira letra.
const iniciais = (nome: string): string => nome.split(/\s+/).filter((p) => p.length > 2 || /^[A-Z]/.test(p)).slice(0, 2).map((p) => p.charAt(0)).join("").toUpperCase();

export function Esqueleto({
  rota, conta, contas, sistema, aoSair, children,
}: {
  rota: Rota; conta: string | null; contas: Conta[]; sistema: Sistema | null; aoSair: () => void; children: ReactNode;
}) {
  const atual = contas.find((c) => c.id === conta);
  const [tema, setTema] = useState<Tema>(temaSalvo);
  const [mini, setMini] = useState(() => { try { return localStorage.getItem("sv:menu-mini") === "1"; } catch { return false; } });
  const alternarMini = () => {
    try { localStorage.setItem("sv:menu-mini", mini ? "" : "1"); } catch { /* só não lembra */ }
    setMini(!mini);
  };
  const soMini = mini ? "md:sr-only" : ""; // recolhido no desktop: o texto some da vista, não do leitor de tela
  const item = (destino: Rota, rotulo: string, icone: NomeIcone) => {
    const ativo = destino.tela === rota.tela;
    return (
      <Link
        href={hrefDe(destino, conta)}
        aria-current={ativo ? "page" : undefined}
        title={mini ? rotulo : undefined}
        className={`flex min-h-10 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium max-md:min-h-11 ${mini ? "md:justify-center md:px-0" : ""} ${ativo ? "bg-acao font-semibold text-acao-texto" : "text-apoio hover:bg-cartao hover:text-tinta"}`}
      >
        <Icone nome={icone} />
        <span className={soMini}>{rotulo}</span>
      </Link>
    );
  };
  // Trocar de conta mantém a tela; na Peça volta ao Início, porque a peça é de uma conta só.
  // Clicar na conta já selecionada a desmarca ("todas"), exceto no Início, que sempre tem uma conta.
  const destinoDe = (id: string): string => {
    const base: Rota = rota.tela === "peca" ? { tela: "inicio" } : rota;
    if (id === conta && rota.tela !== "inicio" && rota.tela !== "peca") return hrefDe(base, null);
    return hrefDe(base, id);
  };

  const [aberto, setAberto] = useState(false);
  const chaveRota = hrefDe(rota, conta);
  useEffect(() => setAberto(false), [chaveRota]);

  const rotuloGeral = rota.tela === "cronograma" ? "visão do cronograma" : "visão geral";
  const titulo = `mt-4 mb-1 ml-3 text-xs font-medium text-suave ${soMini}`;
  const redondo = "grid h-10 w-10 place-items-center rounded-full border border-filete bg-cartao text-apoio shadow-cartao hover:text-tinta";
  const hoje = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "numeric", month: "short" }).format(new Date());
  const hrefAgendar = `/cronograma?${new URLSearchParams({ ...(conta ? { conta } : {}), agendar: "1" })}`;
  const seletorTema = (
    <div role="group" aria-label="Tema" className="flex gap-1 rounded-full border border-filete bg-cartao p-1 shadow-cartao">
      {([["dark", "Tema escuro", "moon"], ["light", "Tema claro", "sun"]] as const).map(([t, r, i]) => (
        <button key={t} type="button" aria-label={r} aria-pressed={tema === t} onClick={() => { aplicarTema(t); setTema(t); }}
          className={`grid h-8 w-8 place-items-center rounded-full max-md:h-11 max-md:w-11 ${tema === t ? "bg-acao text-acao-texto" : "text-suave hover:text-tinta"}`}>
          <Icone nome={i} tamanho={14} />
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <div className={`relative z-10 md:sticky md:top-0 md:h-screen md:shrink-0 md:p-3 md:pr-0 ${mini ? "md:w-[88px]" : "md:w-[266px]"}`}>
        <button type="button" onClick={alternarMini} aria-label={mini ? "Expandir menu" : "Recolher menu"}
          className="absolute top-1/2 -right-3 z-10 hidden h-11 w-6 place-items-center rounded-full border border-filete bg-cartao text-apoio shadow-cartao hover:text-tinta md:grid">
          <Icone nome="chevron-left" tamanho={14} className={mini ? "rotate-180" : ""} />
        </button>
        <aside className="leading-[1.2] md:flex md:h-full md:flex-col md:overflow-x-hidden md:overflow-y-auto md:rounded-[22px] md:border md:border-filete md:bg-pagina md:p-3 md:shadow-menu">
          <div className={`flex min-h-14 items-center justify-between gap-3 px-4 pt-2 md:min-h-0 md:border-b md:border-filete md:px-1.5 md:pt-0.5 md:pb-3 ${mini ? "md:justify-center" : ""}`}>
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 flex-none place-items-center rounded-[13px] bg-acao text-acao-texto"><Icone nome="play" tamanho={18} /></span>
              <span className={`text-base font-semibold tracking-[-0.01em] ${soMini}`}>StudioViral</span>
            </div>
            <div className="flex items-center gap-2 md:hidden">
              {atual ? (
                <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full bg-acao text-xs font-bold text-acao-texto">{iniciais(atual.nome)}</span>
              ) : (
                <span className="text-sm text-apoio">Todas</span>
              )}
              <button
                type="button"
                aria-expanded={aberto}
                aria-controls="menu-lateral"
                onClick={() => setAberto((v) => !v)}
                className="flex min-h-11 items-center gap-2 rounded-full border border-borda bg-cartao px-4 text-sm font-semibold"
              >
                <Icone nome={aberto ? "x" : "menu"} tamanho={16} />
                {aberto ? "Fechar" : "Menu"}
              </button>
            </div>
          </div>
          <div id="menu-lateral" className={`${aberto ? "flex" : "hidden"} flex-col gap-1 px-4 pt-3 pb-5 md:flex md:flex-1 md:px-0 md:pb-0`}>
            <nav aria-label="Conta" className={`flex flex-col gap-2.5 rounded-2xl border border-filete bg-cartao p-2.5 ${mini ? "md:items-center md:p-1.5" : ""}`}>
              <div className={`flex flex-wrap gap-1.5 ${mini ? "md:flex-col" : ""}`}>
                {contas.map((c) => {
                  const marcada = conta === c.id;
                  return (
                    <Link
                      key={c.id}
                      href={destinoDe(c.id)}
                      aria-label={c.nome}
                      title={c.nome}
                      aria-current={marcada ? "true" : undefined}
                      className={`relative grid h-10 w-10 place-items-center rounded-full text-[13px] font-bold max-md:h-11 max-md:w-11 ${marcada ? "bg-acao text-acao-texto" : "bg-feriado text-apoio hover:text-tinta"}`}
                    >
                      {iniciais(c.nome)}
                      <span aria-hidden="true" className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-cartao" style={{ background: c.cor }} />
                    </Link>
                  );
                })}
                <Link
                  href="/contas"
                  aria-label="Adicionar conta"
                  className="grid h-10 w-10 place-items-center rounded-full border border-dashed border-tracejado text-suave hover:text-tinta max-md:h-11 max-md:w-11"
                >
                  <Icone nome="plus" tamanho={15} />
                </Link>
              </div>
              <div className={`flex min-w-0 flex-col gap-1 px-0.5 text-xs ${soMini}`}>
                <span className="text-[13px] font-semibold">{atual ? atual.nome : "Todas as contas"}</span>
                {atual ? (
                  <span className="flex flex-wrap items-center gap-1.5 text-suave">
                    @{atual.handle} · <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${COR_MODO[atual.modo]}`} />
                    {atual.modo}
                  </span>
                ) : (
                  <span className="text-suave">{rotuloGeral}</span>
                )}
              </div>
            </nav>

            <nav aria-label="Telas" className="flex flex-col gap-0.5">
              <p className={titulo}>Planejamento</p>
              {item({ tela: "inicio" }, "Início", "layout-dashboard")}
              {item({ tela: "cronograma", mes: null }, "Cronograma", "calendar-days")}
              <p className={titulo}>Desempenho</p>
              {item({ tela: "analytics" }, "Analytics", "bar-chart-3")}
              <p className={titulo}>Configuração</p>
              {item({ tela: "contas" }, "Contas", "users")}
              {item({ tela: "designs" }, "Designs", "palette")}
              {item({ tela: "sistema" }, "Sistema", "cpu")}
              {item({ tela: "usuarios" }, "Usuários", "shield-check")}
            </nav>

            <div className="mt-4 flex flex-col gap-1 md:mt-auto md:pt-3">
              <Link
                href={hrefDe({ tela: "sistema" }, conta)}
                className={`flex items-center gap-3 rounded-2xl border border-filete bg-cartao px-3.5 py-2.5 text-[13px] hover:border-borda ${mini ? "md:justify-center md:px-0" : ""}`}
              >
                <span aria-hidden="true" className={`h-2.5 w-2.5 flex-none rounded-full ${sistema?.worker.online ? "bg-ok" : "bg-erro"}`} />
                <span className={`flex min-w-0 flex-col gap-1 ${soMini}`}>
                  <span className="font-semibold">Worker {sistema ? rotuloWorker(sistema).toLowerCase() : "…"}</span>
                  <span className="text-xs text-suave">último sinal {haQuanto(sistema?.worker.vistoEm ?? null, Date.now())}</span>
                </span>
              </Link>
              <div className={`flex items-center gap-1 text-xs text-suave ${mini ? "md:flex-col" : ""}`}>
                <Link href={hrefDe({ tela: "senha" }, conta)} title="Minha senha" aria-label="Minha senha" className="flex min-h-11 items-center gap-1.5 px-2 hover:text-tinta">
                  <Icone nome="key-round" tamanho={14} /><span className={soMini}>Minha senha</span>
                </Link>
                <button type="button" onClick={aoSair} title="Sair" aria-label="Sair" className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 px-2 hover:text-tinta">
                  <Icone nome="log-out" tamanho={14} /><span className={soMini}>Sair</span>
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 pt-2 md:hidden">
              <Link href={hrefAgendar} onClick={() => setAberto(false)} className="flex min-h-11 items-center gap-2 rounded-full bg-acao px-5 text-sm font-semibold text-acao-texto"><Icone nome="plus" tamanho={15} />Agendar postagem</Link>
              {seletorTema}
            </div>
          </div>
        </aside>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mx-auto hidden w-full max-w-[1400px] items-center justify-between gap-4 pt-4 pr-5 pl-6 md:flex">
          <span className="flex min-h-9 items-center gap-2 rounded-full border border-filete bg-cartao px-3.5 text-[13px] text-apoio shadow-cartao"><Icone nome="calendar" tamanho={13} />{hoje}</span>
          <div className="flex items-center gap-2">
            {seletorTema}
            <Link href={hrefDe({ tela: "sistema" }, conta)} aria-label="Estado do sistema" title="Sistema" className={redondo}><Icone nome="cpu" tamanho={15} /></Link>
            <Link href={hrefAgendar} className="flex min-h-10 items-center gap-2 rounded-full bg-acao px-4 text-[13px] font-semibold text-acao-texto hover:bg-acao-hover"><Icone nome="plus" tamanho={15} />Agendar postagem</Link>
          </div>
        </div>
        <main className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-4 pt-4 pb-6 md:pr-5 md:pl-6">{children}</main>
      </div>
    </div>
  );
}

export { haQuanto };
