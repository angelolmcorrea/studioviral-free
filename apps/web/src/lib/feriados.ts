import { somarDias } from "./datas.js";

// Só aparecem no calendário; não mudam nada na grade (spec de 07/11).
const FIXOS: Record<string, string> = {
  "01-01": "Confraternização Universal",
  "04-21": "Tiradentes",
  "05-01": "Dia do Trabalho",
  "09-07": "Independência",
  "10-12": "Nossa Senhora Aparecida",
  "11-02": "Finados",
  "11-15": "Proclamação da República",
  "11-20": "Consciência Negra",
  "12-25": "Natal",
};

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher).
function pascoa(ano: number): string {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

const cache = new Map<number, Map<string, string>>();

function doAno(ano: number): Map<string, string> {
  const pronto = cache.get(ano);
  if (pronto) return pronto;
  const m = new Map<string, string>();
  for (const [md, nome] of Object.entries(FIXOS)) m.set(`${ano}-${md}`, nome);
  const p = pascoa(ano);
  m.set(somarDias(p, -48), "Carnaval (ponto facultativo)");
  m.set(somarDias(p, -47), "Carnaval (ponto facultativo)");
  m.set(somarDias(p, -2), "Sexta-feira Santa");
  m.set(somarDias(p, 60), "Corpus Christi (ponto facultativo)");
  cache.set(ano, m);
  return m;
}

export function feriado(dia: string): string | null {
  return doAno(Number(dia.slice(0, 4))).get(dia) ?? null;
}
