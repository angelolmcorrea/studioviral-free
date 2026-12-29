import type { ButtonHTMLAttributes, ReactNode } from "react";
import { COR_ESTADO, ROTULO_ESTADO } from "../lib/regras";
import type { EstadoOcorrencia } from "../lib/tipos";

type Variante = "primario" | "secundario" | "perigo";
const CLASSES: Record<Variante, string> = {
  primario: "border border-acao bg-acao text-acao-texto hover:bg-acao-hover",
  secundario: "bg-cartao text-tinta border border-borda hover:border-suave",
  perigo: "bg-cartao text-erro-texto border border-erro/50 hover:bg-erro-claro",
};

export function Botao({ variante = "primario", className = "", ...resto }: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante }) {
  return (
    <button
      type="button"
      className={`min-h-11 cursor-pointer rounded-full px-5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${CLASSES[variante]} ${className}`}
      {...resto}
    />
  );
}

// `vidro`: superfície translúcida, só dentro do painel cinza do Início.
export function Cartao({ titulo, acao, children, className = "", vidro = false }: { titulo?: ReactNode; acao?: ReactNode; children: ReactNode; className?: string; vidro?: boolean }) {
  return (
    <section className={`min-w-0 box-border rounded-[24px] border p-[22px] ${vidro ? "border-vidro-borda bg-vidro" : "border-filete bg-cartao shadow-cartao"} ${className}`}>
      {(titulo || acao) && (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {titulo && <h2 className="m-0 text-base font-medium">{titulo}</h2>}
          {acao}
        </header>
      )}
      {children}
    </section>
  );
}

export const CAMPO = "min-h-11 rounded-xl border border-borda bg-cartao px-3 font-normal";
export const CABECALHO_TABELA = "text-xs font-semibold text-suave ";

const TOM_CHIP = {
  ok: "bg-chip-ok-fundo text-chip-ok",
  alerta: "bg-alerta-claro text-alerta-texto",
  erro: "bg-erro-claro text-erro-texto",
  neutro: "bg-feriado text-apoio",
} as const;

// Chip de estado (token, nível de evento, worker): fundo claro + texto escuro, como os da prévia.
export function Chip({ tom, children, className = "" }: { tom: keyof typeof TOM_CHIP; children: ReactNode; className?: string }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold ${TOM_CHIP[tom]} ${className}`}>{children}</span>;
}

// Cores do estado (texto e fundo) em pares que passam o contraste AA (4,5:1); a conta de cada par está no relatório da 1h.
const TEXTO_ESTADO: Record<EstadoOcorrencia, string> = {
  vaga: "text-apoio", gerando: "text-info-texto", ensaio: "text-alerta-texto", programada: "text-tinta", publicando: "text-info-texto",
  publicada: "text-chip-ok", falhou: "text-erro-texto", vetada: "text-apoio", pulada: "text-apoio", perdida: "text-erro-texto",
};
const CHIP_ESTADO: Record<EstadoOcorrencia, string> = {
  vaga: "border border-dashed border-tracejado bg-transparent text-apoio",
  gerando: "bg-info-claro text-info-texto",
  ensaio: "bg-alerta-claro text-alerta-texto",
  programada: "bg-acao text-acao-texto",
  publicando: "bg-info-claro text-info-texto",
  publicada: "bg-chip-ok-fundo text-chip-ok",
  falhou: "bg-erro-claro text-erro-texto",
  vetada: "bg-feriado text-apoio",
  pulada: "bg-feriado text-apoio",
  perdida: "bg-erro-claro text-erro-texto",
};

// O ÚNICO chip de estado do painel. `ponto`: bolinha na cor do texto antes do rótulo (painel lateral e tela Peça).
export function ChipEstado({ estado, ponto = false, className = "" }: { estado: EstadoOcorrencia; ponto?: boolean; className?: string }) {
  return (
    <span className={`inline-flex flex-none items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${CHIP_ESTADO[estado]} ${className}`}>
      {ponto && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />}
      {ROTULO_ESTADO[estado]}
    </span>
  );
}

// Ponto + texto, sem fundo (linhas de lista). O texto usa o token escuro; o ponto, a cor viva do estado.
export function EstadoTag({ estado }: { estado: EstadoOcorrencia }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${TEXTO_ESTADO[estado]}`}>
      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: COR_ESTADO[estado] }} />
      {ROTULO_ESTADO[estado]}
    </span>
  );
}

// `acao`: controles à direita do título (alinhados ao pé do bloco), como o seletor de período do Início.
export function Titulo({ sobre, children, texto, acao, className = "mb-7" }: { sobre: string; children: ReactNode; texto?: ReactNode; acao?: ReactNode; className?: string }) {
  return (
    <header className={`${className} flex flex-wrap items-end justify-between gap-5`}>
      <div className="flex min-w-0 flex-col gap-2.5">
        <p className="text-[13px] leading-[1.2] text-suave">{sobre}</p>
        <h1 className="m-0 text-[clamp(32px,3.6vw,48px)] leading-[1.06] font-normal tracking-[-0.035em] [overflow-wrap:anywhere]">
          {children}
        </h1>
        {texto && <p className="m-0 text-[15px] text-apoio">{texto}</p>}
      </div>
      {acao}
    </header>
  );
}

export function Erro({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border border-erro/30 bg-erro-claro px-3.5 py-2.5 text-sm text-erro-texto [overflow-wrap:anywhere]">
      {children}
    </p>
  );
}

export function Carregando() {
  return <p className="p-6 text-suave">Carregando…</p>;
}

export const mensagemDe = (e: unknown): string => (e instanceof Error ? e.message : String(e));
