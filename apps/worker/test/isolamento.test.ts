import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { regrasDaSessao } from "../src/motor/claude.js";
import {
  arvoreReal, caminhoDeRegra, conferirRegras, EDIT_NEGADO_SEMPRE, nomeDeRegra, regraPega, regrasDeIsolamento,
  type Arvore, type Entrada,
} from "../src/motor/isolamento.js";
import { pastaTemp } from "./tmp.js";

const HOME = "C:\\Users\\fulano";
const SKILLS = `${HOME}\\.claude\\skills`;
const PLUGINS = `${HOME}\\.claude\\plugins`;
const SAIDA = "E:\\DADOS\\sv-saida";
const DADOS = "E:\\DADOS";
const PROJETO = "E:\\DADOS\\projeto";
const PASTAS = { leitura: [SAIDA, DADOS, SKILLS, PLUGINS], escrita: [SAIDA, PROJETO] };

const d = (nome: string): Entrada => ({ nome, dir: true });
const f = (nome: string): Entrada => ({ nome, dir: false });

// Árvore falsa: só o que importa para o isolamento. Chaves em minúsculas (Windows).
const ARVORE: Record<string, Entrada[]> = {
  "c:\\": [d("apps"), d("Program Files"), d("Program Files (x86)"), d("Users"), d("Windows"), f("pagefile.sys")],
  "c:\\users": [d("fulano"), d("Public"), d("Default")],
  "c:\\users\\fulano": [
    d(".claude"), f(".claude.json"), d(".codex"), d(".fly"), d(".mcp-auth"), d(".docker"), d(".android"), d(".ssh"),
    d("AppData"), d("Documents"), d("Downloads"), d("OneDrive"), f(".git-credentials"), { nome: "Application Data", dir: false, link: true },
  ],
  "c:\\users\\fulano\\.claude": [d("skills"), d("plugins"), d("projects"), f(".credentials.json"), f("history.jsonl"), d("todos")],
  "e:\\": [d("DADOS"), d("Backups"), d("[fotos]")],
  "e:\\dados": [d("sv-saida"), d("projeto"), d("base"), d("sv-outro"), f("CLAUDE.md")],
};
const arvore = (extra: Record<string, Entrada[]> = {}): Arvore => ({
  listar: (dir) => ({ ...ARVORE, ...extra })[dir.toLowerCase()] ?? [],
  unidades: () => ["C", "D", "E"],
});
const sessao = (extra: Record<string, Entrada[]> = {}, workerEnv: string | null = `${HOME}\\.studioviral\\worker.env`) =>
  regrasDaSessao({ ...PASTAS, workerEnv, proibidos: ["C:\\apps\\studioviral"], arvore: arvore(extra), home: HOME });
const nega = (regras: string[], tipo: "Read" | "Edit", alvo: string) => regras.some((r) => r.startsWith(`${tipo}(`) && regraPega(r, alvo, HOME));

test("caminhoDeRegra: raiz da unidade, escape em cada segmento; nomeDeRegra troca especial por '?'", () => {
  assert.equal(caminhoDeRegra("C:\\"), "//c");
  assert.equal(caminhoDeRegra("E:\\DADOS\\"), "//e/DADOS");
  assert.equal(caminhoDeRegra("E:\\a[1]\\b*c"), "//e/a?1?/b?c");
  assert.equal(nomeDeRegra("[fotos]*!#"), "?fotos????");
});

test("leitura: nega cada irmão fora do caminho das liberadas, em todos os níveis, e as unidades sem liberada", () => {
  const r = sessao();
  for (const alvo of [
    "C:\\apps\\x\\.env", "C:\\Program Files (x86)\\a", "C:\\pagefile.sys", "C:\\Users\\Public\\x",
    `${HOME}\\.codex\\auth.json`, `${HOME}\\.fly\\config.yml`, `${HOME}\\.mcp-auth\\x`, `${HOME}\\.docker\\config.json`,
    `${HOME}\\.android\\adbkey`, `${HOME}\\.claude.json`, `${HOME}\\Documents\\a.txt`, `${HOME}\\Downloads\\b`,
    `${HOME}\\OneDrive\\c`, `${HOME}\\AppData\\Local\\x`, `${HOME}\\Application Data\\y`, `${HOME}\\.ssh\\id_ed25519`,
    `${HOME}\\.claude\\projects\\p.jsonl`, `${HOME}\\.claude\\.credentials.json`, `${HOME}\\.studioviral\\worker.env`,
    "D:\\qualquer\\coisa", "E:\\Backups\\x", "E:\\[fotos]\\y",
  ]) assert.ok(nega(r, "Read", alvo), `Read não nega ${alvo}`);
  for (const livre of [`${SKILLS}\\exemplo\\SKILL.md`, `${PLUGINS}\\x\\SKILL.md`, `${DADOS}\\CLAUDE.md`, `${DADOS}\\base\\index.html`, `${SAIDA}\\pecas\\p\\post.json`]) {
    assert.ok(!nega(r, "Read", livre), `Read nega ${livre}`);
  }
});

test("chat: leitura só na pasta do turno (aninhada na saída, escrita vazia) nega o irmão e libera o prompt", () => {
  const TURNO = `${SAIDA}\\chat\\7_t1`;
  const extra = {
    "e:\\dados\\sv-saida": [d("chat"), f("worker.log"), d("pecas")],
    "e:\\dados\\sv-saida\\chat": [d("7_t1"), d("8_t1")],
  };
  const r = regrasDaSessao({ leitura: [TURNO], escrita: [], workerEnv: null, proibidos: ["C:\\apps\\studioviral"], arvore: arvore(extra), home: HOME });
  for (const alvo of [`${SAIDA}\\worker.log`, `${SAIDA}\\pecas\\p\\post.json`, `${SAIDA}\\chat\\8_t1\\prompt.md`, `${DADOS}\\CLAUDE.md`, `${SKILLS}\\x\\SKILL.md`]) {
    assert.ok(nega(r, "Read", alvo), `Read não nega ${alvo}`);
  }
  assert.ok(!nega(r, "Read", `${TURNO}\\prompt.md`));
  assert.ok(nega(r, "Edit", `${TURNO}\\prompt.md`));
});

test("escrita: só na saída e no projeto; C: inteiro negado", () => {
  const r = sessao();
  assert.ok(r.includes("Edit(//c/**)"));
  for (const alvo of [`${SKILLS}\\exemplo\\SKILL.md`, `${DADOS}\\CLAUDE.md`, `${DADOS}\\base\\index.html`, `${DADOS}\\sv-outro\\index.html`, "E:\\Backups\\x", "D:\\x"]) {
    assert.ok(nega(r, "Edit", alvo), `Edit não nega ${alvo}`);
  }
  for (const livre of [`${SAIDA}\\pecas\\p\\post.json`, `${PROJETO}\\index.html`, `${PROJETO}\\BRIEF.md`]) assert.ok(!nega(r, "Edit", livre), `Edit nega ${livre}`);
});

test("escrita negada por padrão em qualquer lugar: node_modules, .npmrc, .env, CLAUDE.md, config do projeto", () => {
  const r = sessao();
  for (const a of EDIT_NEGADO_SEMPRE) assert.ok(r.includes(`Edit(${a})`));
  for (const alvo of [
    `${PROJETO}\\node_modules\\x\\index.js`, `${PROJETO}\\.npmrc`, `${PROJETO}\\.env`, `${PROJETO}\\.env.local`,
    `${PROJETO}\\CLAUDE.md`, `${SAIDA}\\pecas\\p\\.claude\\settings.json`, `${PROJETO}\\.mcp.json`, `${PROJETO}\\.yarnrc.yml`,
    `${PROJETO}\\.pnpmfile.cjs`, `${PROJETO}\\package.json`,
    `${PROJETO}\\programa.exe`, `${PROJETO}\\assets\\x.bat`,
  ]) assert.ok(nega(r, "Edit", alvo), `Edit não nega ${alvo}`);
});

test("nome curto 8.3: nega todo nome com '~' em cada nível e dentro das liberadas", () => {
  const r = sessao();
  for (const alvo of [`${HOME}\\CLAUDE~1\\projects\\x`, `${HOME}\\SV-DEN~1\\x.txt`, "C:\\PROGRA~1\\x", "C:\\USERS~1\\x", `${HOME}\\CLAUDE~1\\SKILLS~1\\x`]) {
    assert.ok(nega(r, "Read", alvo), `Read não nega ${alvo}`);
    assert.ok(nega(r, "Edit", alvo), `Edit não nega ${alvo}`);
  }
  assert.ok(r.includes(`Read(${caminhoDeRegra(HOME)}/*~*)`) && r.includes(`Read(${caminhoDeRegra(HOME)}/*~*/**)`));
  assert.ok(nega(r, "Edit", `${PROJETO}\\NODE_M~1\\x`));
  assert.throws(() => regrasDeIsolamento({ leitura: ["E:\\DADO~1"], escrita: [] }, arvore()), /"~"/);
});

test("nenhuma regra pega uma pasta liberada (leitura nas de leitura, escrita nas de escrita)", () => {
  const r = sessao();
  for (const regra of r) {
    for (const p of regra.startsWith("Read(") ? PASTAS.leitura : PASTAS.escrita) assert.ok(!regraPega(regra, p, HOME), `${regra} pega ${p}`);
  }
});

test("escape que vira curinga e casaria a liberada (DADO[ -> DADO?): sessão não abre", () => {
  assert.throws(() => sessao({ "e:\\": [d("DADOS"), d("DADO[")] }), /negaria a pasta liberada E:\\DADOS/);
  assert.throws(() => conferirRegras(["Read(//e/**)"], PASTAS, HOME), /sessão não aberta/);
});

test("o worker.env é negado onde quer que esteja, com escape", () => {
  const r = sessao({}, "D:\\cfg[1]\\w.env");
  assert.ok(r.includes("Read(//d/cfg?1?/w.env)") && r.includes("Edit(//d/cfg?1?/w.env)"));
});

test("listagem: só ENOENT vira vazio; outro erro lança e a sessão não abre", async () => {
  const dir = await pastaTemp("iso");
  assert.deepEqual(arvoreReal.listar(path.join(dir, "nao-existe")), []);
  const arq = path.join(dir, "arquivo.txt");
  await writeFile(arq, "x");
  assert.throws(() => arvoreReal.listar(arq), /não consegui listar .*ENOTDIR.*sessão não aberta/);
  const quebrada: Arvore = { listar: () => { throw new Error("isolamento da sessão: não consegui listar C:\\ (EPERM); sessão não aberta"); }, unidades: () => ["C"] };
  assert.throws(() => regrasDaSessao({ ...PASTAS, workerEnv: null, proibidos: [], arvore: quebrada, home: HOME }), /EPERM/);
});
