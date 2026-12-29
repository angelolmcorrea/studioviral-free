// Datas em São Paulo. O Brasil não tem horário de verão desde 2019: SP = UTC-3 fixo.
const FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const DIAS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface PartesSP { data: string; diaSemana: number; hora: number; minuto: number }

export function partesSP(d: Date): PartesSP {
  const p: Record<string, string> = {};
  for (const x of FMT.formatToParts(d)) p[x.type] = x.value;
  return { data: `${p.year}-${p.month}-${p.day}`, diaSemana: DIAS.indexOf(p.weekday!), hora: Number(p.hour), minuto: Number(p.minute) };
}

// Instante de uma data + hora de São Paulo.
export function instanteSP(data: string, hora: number, minuto: number): Date {
  const [a, m, d] = data.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(a, m - 1, d, hora + 3, minuto));
}

// Semana ISO 8601 (segunda a domingo; a semana 1 tem a primeira quinta do ano).
export function semanaIso(data: string): number {
  const [a, m, d] = data.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(a, m - 1, d));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3); // quinta desta semana
  const q1 = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  q1.setUTCDate(q1.getUTCDate() - ((q1.getUTCDay() + 6) % 7) + 3); // quinta da semana 1
  return 1 + Math.round((t.getTime() - q1.getTime()) / (7 * 86_400_000));
}

// Prefixo dos arquivos, igual ao do agente: 2026-11-10_12h00.
export function prefixoArquivos(horario: Date): string {
  const p = partesSP(horario);
  return `${p.data}_${String(p.hora).padStart(2, "0")}h${String(p.minuto).padStart(2, "0")}`;
}
