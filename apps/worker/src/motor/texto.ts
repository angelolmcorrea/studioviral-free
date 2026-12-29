export const LEGENDA_MAX = 2200; // limite da API do Instagram

// Preenche {{CHAVE}} de um modelo de prompt; placeholder que sobra é erro (prompt quebrado).
export function preencherModelo(modelo: string, vars: Record<string, string>): string {
  let txt = modelo;
  for (const [k, v] of Object.entries(vars)) txt = txt.split(`{{${k}}}`).join(v);
  const sobra = /\{\{[A-Z_]+\}\}/.exec(txt);
  if (sobra) throw new Error(`placeholder sem valor: ${sobra[0]}`);
  return txt;
}

// Legenda para o Instagram, igual ao agente (Get-LegendaIg): tira as linhas "Fontes:" e corta no
// primeiro bloco "--- NOME ---" (notas internas que o guia pede no fim da legenda).
export function limparLegenda(bruta: string): string {
  const linhas: string[] = [];
  for (const l of bruta.split(/\r?\n/)) {
    if (/^\s*-{3,}\s*\S.*-{3,}\s*$/.test(l)) break;
    if (!/^Fontes:/.test(l)) linhas.push(l);
  }
  return linhas.join("\n").trim();
}
