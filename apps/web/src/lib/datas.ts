// Todas as datas do painel são do relógio de São Paulo, como as da API (America/Sao_Paulo).
export const FUSO = "America/Sao_Paulo";

const formato = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function partes(d: Date): { dia: string; hora: string } {
  const p: Record<string, string> = {};
  for (const x of formato.formatToParts(d)) p[x.type] = x.value;
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

export function diaSP(d: Date): string {
  return partes(d).dia;
}

export function horaSP(d: Date): string {
  return partes(d).hora;
}

function paredeEmMs(dia: string, hora: string): number {
  const [a, m, d] = dia.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  return Date.UTC(a!, m! - 1, d!, h!, mi!);
}

// Instante em que o relógio de SP marca `dia` `hora`. Mede o deslocamento do fuso em vez de fixar -03:00.
export function instanteSP(dia: string, hora: string): Date {
  const alvo = paredeEmMs(dia, hora);
  let t = alvo + 3 * 3_600_000;
  for (let i = 0; i < 2; i++) {
    const p = partes(new Date(t));
    t += alvo - paredeEmMs(p.dia, p.hora);
  }
  return new Date(t);
}

// Mesmo horário de SP, outro dia (o arrastar do cronograma muda só o dia).
export function moverParaDia(horarioIso: string, novoDia: string): string {
  return instanteSP(novoDia, horaSP(new Date(horarioIso))).toISOString();
}

export function somarDias(dia: string, n: number): string {
  return new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

// 0 = domingo.
export function diaDaSemana(dia: string): number {
  return new Date(`${dia}T12:00:00Z`).getUTCDay();
}

export function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a!, m! - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export interface CelulaMes { dia: string; doMes: boolean }

// Semanas de domingo a sábado que cobrem o mês `AAAA-MM`.
export function gradeDoMes(mes: string): CelulaMes[][] {
  const primeiro = `${mes}-01`;
  let d = somarDias(primeiro, -diaDaSemana(primeiro));
  const semanas: CelulaMes[][] = [];
  do {
    const semana: CelulaMes[] = [];
    for (let i = 0; i < 7; i++) {
      semana.push({ dia: d, doMes: d.startsWith(mes) });
      d = somarDias(d, 1);
    }
    semanas.push(semana);
  } while (d.startsWith(mes));
  return semanas;
}

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const DIAS_LONGOS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export function rotuloMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return `${MESES[m! - 1]} ${a}`;
}

// "qua 11/11 18:00"
export function dataCurta(iso: string): string {
  const d = new Date(iso);
  const dia = diaSP(d);
  return `${DIAS_CURTOS[diaDaSemana(dia)]} ${dia.slice(8, 10)}/${dia.slice(5, 7)} ${horaSP(d)}`;
}

// "quarta, 11 de novembro"
export function dataLonga(dia: string): string {
  const m = Number(dia.slice(5, 7));
  return `${DIAS_LONGOS[diaDaSemana(dia)]}, ${Number(dia.slice(8, 10))} de ${MESES[m - 1]!.toLowerCase()}`;
}
