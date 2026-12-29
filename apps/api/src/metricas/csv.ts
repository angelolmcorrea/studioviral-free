export interface Csv { cabecalho: string[]; linhas: Record<string, string>[] }

// CSV no formato do Export-Csv do PowerShell (RFC 4180): BOM opcional, campos entre aspas, "" escapa aspas.
export function lerCsv(texto: string): Csv {
  const s = texto.replace(/^\uFEFF/, "");
  const registros: string[][] = [];
  let campo = "";
  let registro: string[] = [];
  let aspas = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (aspas) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          campo += '"';
          i++;
        } else aspas = false;
      } else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === ",") {
      registro.push(campo);
      campo = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      registro.push(campo);
      registros.push(registro);
      campo = "";
      registro = [];
    } else campo += ch;
  }
  if (aspas) throw new Error("CSV com aspas sem fechar");
  if (campo !== "" || registro.length) {
    registro.push(campo);
    registros.push(registro);
  }
  const uteis = registros.filter((r) => !(r.length === 1 && r[0] === ""));
  const [cabecalho, ...resto] = uteis;
  if (!cabecalho) return { cabecalho: [], linhas: [] };
  const linhas = resto.map((r, n) => {
    if (r.length !== cabecalho.length) throw new Error(`CSV: linha ${n + 2} tem ${r.length} campos, esperado ${cabecalho.length}`);
    return Object.fromEntries(cabecalho.map((c, i) => [c, r[i]!]));
  });
  return { cabecalho, linhas };
}
