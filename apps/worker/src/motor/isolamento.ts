import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

// Isolamento da sessão de conteúdo por "nega tudo, menos o que ela precisa". Negação sempre vence
// liberação nas regras do claude, então não dá para negar a raiz e liberar uma pasta: para cada nível
// do caminho de cada pasta liberada, nega os irmãos que não estão no caminho de nenhuma liberada, e
// nega as unidades sem pasta liberada inteiras. Leitura e escrita têm conjuntos próprios:
//   leitura: SAIDA_DIR (no chat, só a pasta do turno)
//   escrita: SAIDA_DIR (no chat, nada)
// As regras são calculadas a cada sessão (o disco muda) e conferidas contra as pastas liberadas.

export interface Entrada { nome: string; dir: boolean; link?: boolean }
export interface Arvore {
  listar(dir: string): Entrada[]; // entradas de `dir`; vazio só se `dir` não existe; outro erro lança
  unidades(): string[]; // letras das unidades que existem, ex.: ["C", "D", "E"]
}
export interface PastasSessao { leitura: string[]; escrita: string[] }

// Nome dentro de padrão estilo gitignore: caractere especial vira "?" (casa só aquele caractere),
// sem depender de como o claude trata escape com barra invertida.
export function nomeDeRegra(nome: string): string {
  return nome.replace(/[*?[\]!#\\{}]/g, "?");
}

// Caminho absoluto em regra de permissão: "//" + caminho POSIX; no Windows, C:\a\b vira //c/a/b
// (code.claude.com/docs/en/permissions, "How path patterns match"). Cada segmento passa pelo escape.
export function caminhoDeRegra(abs: string): string {
  const p = path.resolve(abs).split(path.sep).join("/");
  const m = /^([A-Za-z]):(.*)$/.exec(p);
  const resto = (m ? m[2]! : p).split("/").filter(Boolean).map(nomeDeRegra);
  return m ? `//${m[1]!.toLowerCase()}${resto.map((s) => `/${s}`).join("")}` : `//${resto.join("/")}`;
}

// Escrita negada em qualquer lugar, inclusive em pasta criada depois do cálculo: config do claude,
// do npm/yarn/pnpm, .env e package.json.
export const EDIT_NEGADO_SEMPRE = [
  "//**/.claude/**", "//**/CLAUDE.md", "//**/.mcp.json", "//**/.npmrc", "//**/node_modules/**",
  "//**/.yarnrc*", "//**/.pnpmfile*", "//**/.env", "//**/.env.*", "//**/package.json",
  // executável plantado na pasta de trabalho
  "//**/*.exe", "//**/*.com", "//**/*.bat", "//**/*.cmd", "//**/*.dll", "//**/*.ps1",
];

const chave = (p: string) => path.resolve(p).toLowerCase(); // Windows: caixa não importa
const dentroOuIgual = (alvo: string, pai: string) => {
  const rel = path.relative(chave(pai), chave(alvo));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
const letra = (p: string) => /^([A-Za-z]):/.exec(path.resolve(p))?.[1]?.toUpperCase() ?? null;

function regrasDeUmTipo(tipo: "Read" | "Edit", liberadas: string[], arv: Arvore): string[] {
  const libs = liberadas.map((l) => path.resolve(l));
  for (const l of libs) {
    if (path.basename(l).includes("~")) throw new Error(`pasta liberada com "~" no nome (colide com a regra de nome curto 8.3): ${l}`);
  }
  // dir (chave) -> { caminho real, nomes (em minúsculas) que ficam liberados nesse nível }
  const niveis = new Map<string, { dir: string; livres: Set<string> }>();
  for (const l of libs) {
    let filho = l;
    for (let pai = path.dirname(filho); pai !== filho; filho = pai, pai = path.dirname(pai)) {
      // Nível que já fica dentro de outra pasta liberada não precisa de negação.
      if (libs.some((x) => dentroOuIgual(pai, x))) continue;
      const k = chave(pai);
      const n = niveis.get(k) ?? { dir: pai, livres: new Set<string>() };
      n.livres.add(path.basename(filho).toLowerCase());
      niveis.set(k, n);
    }
  }
  const regras: string[] = [];
  const negar = (alvo: string) => regras.push(`${tipo}(${alvo})`);
  // Nome curto 8.3 (PROGRA~1, CLAUDE~1): o claude casa a regra pelo nome que vem no caminho, e o
  // nome curto contorna a negação do longo (testado em 10/11). Nega todo nome com "~" no nível.
  const negarCurtos = (base: string) => {
    negar(`${base}/*~*`);
    negar(`${base}/*~*/**`);
  };
  for (const { dir, livres } of niveis.values()) {
    const base = caminhoDeRegra(dir);
    negarCurtos(base);
    for (const e of arv.listar(dir)) {
      if (livres.has(e.nome.toLowerCase())) continue;
      const alvo = `${base}/${nomeDeRegra(e.nome)}`;
      // pasta: o conteúdo; arquivo: ele mesmo; link (junção do Windows): os dois, sem saber o que é
      if (e.link) {
        negar(alvo);
        negar(`${alvo}/**`);
      } else negar(e.dir ? `${alvo}/**` : alvo);
    }
  }
  for (const l of libs) negarCurtos(caminhoDeRegra(l));
  const comLiberada = new Set(libs.map(letra).filter((x): x is string => x !== null));
  for (const u of arv.unidades()) {
    if (!comLiberada.has(u.toUpperCase())) negar(`//${u.toLowerCase()}/**`);
  }
  return regras;
}

export function regrasDeIsolamento(p: PastasSessao, arv: Arvore): string[] {
  return [
    ...regrasDeUmTipo("Read", p.leitura, arv),
    ...regrasDeUmTipo("Edit", p.escrita, arv),
    ...EDIT_NEGADO_SEMPRE.map((a) => `Edit(${a})`),
  ];
}

// Glob das regras (estilo gitignore) para regex: ** qualquer coisa, * e ? dentro de um segmento.
function regexDoPadrao(padrao: string): RegExp {
  let re = "";
  for (let i = 0; i < padrao.length; i++) {
    const c = padrao[i]!;
    if (c === "*" && padrao[i + 1] === "*") {
      re += ".*";
      i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

// A regra alcança `pasta` se o padrão (sem o /** final) casa a própria pasta ou um ancestral dela.
export function regraPega(regra: string, pasta: string, home: string): boolean {
  const m = /^(?:Read|Edit)\((.*)\)$/.exec(regra);
  if (!m) return false;
  let padrao = m[1]!;
  if (padrao.startsWith("~/")) padrao = caminhoDeRegra(home) + padrao.slice(1);
  const re = regexDoPadrao(padrao.replace(/\/\*\*$/, ""));
  const alvo = path.resolve(pasta).split(path.sep).join("/").replace(/^([A-Za-z]):/, (_t, l: string) => `//${l.toLowerCase()}`).replace(/\/+$/, "");
  for (let p = alvo; ; ) {
    if (re.test(p)) return true;
    const i = p.lastIndexOf("/");
    if (i <= 1) return false;
    p = p.slice(0, i);
  }
}

// Recusa abrir a sessão se alguma regra negar uma pasta que ela precisa (ex.: um escape que vira
// curinga, "MOTIO[" -> "MOTIO?", casando a pasta liberada).
export function conferirRegras(regras: string[], p: PastasSessao, home: string): void {
  for (const r of regras) {
    const pastas = r.startsWith("Read(") ? p.leitura : r.startsWith("Edit(") ? p.escrita : [];
    const pega = pastas.find((x) => regraPega(r, x, home));
    if (pega) throw new Error(`isolamento da sessão: a regra ${r} negaria a pasta liberada ${pega}; sessão não aberta`);
  }
}

export const arvoreReal: Arvore = {
  listar(dir) {
    try {
      return readdirSync(dir, { withFileTypes: true }).map((d) => ({ nome: d.name, dir: d.isDirectory(), link: d.isSymbolicLink() }));
    } catch (e) {
      // Só "não existe" vira vazio; qualquer outro erro deixaria o nível aberto: a sessão não abre.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(`isolamento da sessão: não consegui listar ${dir} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); sessão não aberta`);
    }
  },
  unidades() {
    if (process.platform !== "win32") return [];
    return "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").filter((u) => existsSync(`${u}:\\`));
  },
};
