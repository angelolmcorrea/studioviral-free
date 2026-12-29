import type { ItemCarrossel, ModeloCarrossel } from "./carrossel-schema.js";

export interface DadosSlide {
  conta: { nome: string; arroba: string; assinatura: string };
  num: number;
  total: number;
  slide: { modelo: ModeloCarrossel; titulo?: string; texto?: string; itens?: ItemCarrossel[]; destaques: string[] };
  fundoUrl: string | null;
  logoUrl: string | null;
  css: { vars: string; fontFace: string };
}

export function escapar(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Ranges de entidades (&amp; etc.) no texto já escapado.
function entidades(s: string): Array<[number, number]> {
  return [...s.matchAll(/&#?\w+;/g)].map((m) => [m.index!, m.index! + m[0].length] as [number, number]);
}

// Envolve a primeira ocorrência de cada destaque (escapado) em <span class="d">, percorrendo os campos na ordem;
// cada destaque vale uma vez só. Não parte entidade e não sobrepõe outro destaque.
export function aplicarDestaques(camposEscapados: string[], destaques: string[]): string[] {
  const pendentes = destaques.map(escapar).filter((d) => d !== "");
  return camposEscapados.map((campo) => {
    if (!campo || pendentes.length === 0) return campo;
    const ents = entidades(campo);
    const achados: Array<[number, number]> = [];
    for (let k = 0; k < pendentes.length; ) {
      const d = pendentes[k]!;
      let desde = 0;
      let pos = -1;
      for (;;) {
        const i = campo.indexOf(d, desde);
        if (i < 0) break;
        const fim = i + d.length;
        const parte = ents.some(([s, e]) => i < e && s < fim && !(i <= s && e <= fim));
        const sobrepoe = achados.some(([s, e]) => i < e && s < fim);
        if (!parte && !sobrepoe) {
          pos = i;
          break;
        }
        desde = i + 1;
      }
      if (pos < 0) k++;
      else {
        achados.push([pos, pos + d.length]);
        pendentes.splice(k, 1);
      }
    }
    achados.sort((a, b) => b[0] - a[0]);
    let r = campo;
    for (const [s, e] of achados) r = `${r.slice(0, s)}<span class="d">${r.slice(s, e)}</span>${r.slice(e)}`;
    return r;
  });
}

// Dentro de url('...') num atributo: neutraliza aspas e parênteses (o worker já passa file:// codificado).
function urlSegura(u: string): string {
  return escapar(u.replace(/'/g, "%27").replace(/"/g, "%22").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\\/g, "/").replace(/[\r\n]/g, ""));
}

export function preencherSlide(modelo: string, d: DadosSlide): string {
  const s = d.slide;
  const itens = s.itens ?? [];
  const campos = [s.titulo ?? "", s.texto ?? "", ...itens.flatMap((i) => [i.titulo, i.texto])].map(escapar);
  const marcados = aplicarDestaques(campos, s.destaques ?? []);
  const itensHtml = itens
    .map((_, j) => `<div class="item"><span class="marcador"></span><div><h3>${marcados[2 + j * 2]}</h3><p data-shrink>${marcados[3 + j * 2]}</p></div></div>`)
    .join("\n    ");

  if (d.css.vars.includes("<") || d.css.fontFace.includes("<")) throw new Error("css com '<' recusado");
  const valores: Record<string, string> = {
    FONT_FACE: d.css.fontFace,
    VARS: d.css.vars,
    NOME: escapar(d.conta.nome),
    ASSINATURA: escapar(d.conta.assinatura.trim() || d.conta.arroba),
    NUM: String(Math.trunc(d.num)),
    TOTAL: String(Math.trunc(d.total)),
    TITULO: marcados[0]!,
    TEXTO: marcados[1]!,
    ITENS: itensHtml,
    FUNDO: d.fundoUrl ? urlSegura(d.fundoUrl) : "",
    LOGO: d.logoUrl ? urlSegura(d.logoUrl) : "",
  };

  let html = modelo;
  // Elementos opcionais (data-opcional="CHAVE") somem quando o valor é vazio.
  html = html.replace(/<(\w+)\b[^>]*\bdata-opcional="(\w+)"[^>]*>[\s\S]*?<\/\1>[ \t]*\r?\n?/g, (todo: string, _tag: string, chave: string) =>
    valores[chave] ? todo.replace(/\s*data-opcional="\w+"/, "") : "",
  );
  if (!d.logoUrl) html = html.replace(/<img\b[^>]*\{\{LOGO\}\}[^>]*>/g, "");
  if (!d.fundoUrl) {
    html = html.replace(/<div class="bg"[^>]*><\/div>[ \t]*\r?\n?/g, "");
    html = html.replace('class="card"', 'class="card sem-fundo"');
  }
  const podeVazio = new Set(["FUNDO", "LOGO", "VARS", "FONT_FACE"]);
  return html.replace(/\{\{(\w+)\}\}/g, (_m: string, nome: string) => {
    if (!(nome in valores)) throw new Error(`placeholder desconhecido no modelo: {{${nome}}}`);
    const v = valores[nome]!;
    if (v === "" && !podeVazio.has(nome)) throw new Error(`placeholder sem valor: {{${nome}}}`);
    return v;
  });
}
