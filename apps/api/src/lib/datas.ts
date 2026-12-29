const FMT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

// Data e hora de São Paulo para mensagens ("09/11, 19:00"; a pontuação depende do ICU).
export function formatarSP(d: Date): string {
  return FMT.format(d);
}

// en-CA formata como AAAA-MM-DD.
const FMT_DIA = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });
const FMT_HORA = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" });

// Dia de São Paulo (AAAA-MM-DD) de um instante.
export function diaSP(d: Date): string {
  return FMT_DIA.format(d);
}

// Hora (0 a 23) de São Paulo de um instante.
export function horaSP(d: Date): number {
  return Number(FMT_HORA.format(d));
}

// Meia-noite de São Paulo do dia. UTC-3 fixo: o Brasil não tem horário de verão desde 2019.
export function inicioDoDiaSP(dia: string): Date {
  return new Date(`${dia}T00:00:00-03:00`);
}

// Soma n dias a um dia AAAA-MM-DD (n negativo volta).
export function somarDias(dia: string, n: number): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

// Data no formato da Meta ("2026-11-09T02:00:00+0000") em ms; NaN se ilegível.
export function lerDataIg(t: string): number {
  return Date.parse(t.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}
