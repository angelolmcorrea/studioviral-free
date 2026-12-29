import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { instanteSP, partesSP } from "../lib/datas.js";
import { caminhoDeRegra, conferirRegras, regrasDeIsolamento, type Arvore } from "./isolamento.js";
import type { Executor } from "./processo.js";
import { CONTEUDO_MAX_MIN } from "./regras.js";

export { caminhoDeRegra };

export interface OpcoesClaude {
  promptArq: string;
  modelo: string;
  effort: string;
  tools: string;
  addDirs: string[];
  workDir: string;
  timeoutMs: number;
  nome: string;
  signal?: AbortSignal;
  sistema?: string; // texto de sistema próprio (o chat conversa; o padrão proíbe perguntas)
  ate: Date | null; // até quando vale esperar o reset do limite de uso; null = não espera (ensaio, revisão)
}

// resetDesconhecido: mensagem de limite de uso sem horário de reset que dê para ler (falha definitiva).
export type ResultadoClaude =
  | { ok: true; saida: string }
  | { ok: false; motivo: string; saida: string; limite: boolean; resetDesconhecido?: boolean };

export interface DepsClaude {
  exec: Executor;
  claudeExe: string;
  env: NodeJS.ProcessEnv; // já sem segredos: veja envSessaoClaude
  proibidos?: string[]; // pastas que a sessão nunca recebe como cwd nem --add-dir (o repo)
  // Regras de negação, calculadas a cada sessão (recebe as opções da sessão);
  // padrão: regrasNegadas(proibidos). Se lançar, a sessão não abre.
  negadas?: (o: OpcoesClaude) => string[];
  // Pasta (negada à sessão) onde vai o settings de cada sessão com as negações; apagado no fim.
  // Sem ela, as regras vão na linha de comando.
  pastaSettings?: string;
  agora: () => Date;
  esperar: (ms: number, signal?: AbortSignal) => Promise<void>;
  log: (m: string) => void;
}

export const SISTEMA =
  "Sessao autonoma, sem usuario presente: nunca faca perguntas nem espere resposta. Nao use skills de processo (brainstorming, writing-plans, TDD, verification). Use apenas as skills citadas no prompt.";

// O token do worker não desce; sem chave de API o claude usa o login da assinatura.
const FORA_DA_SESSAO = ["WORKER_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

export function envSessaoClaude(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!FORA_DA_SESSAO.includes(k.toUpperCase())) env[k] = v;
  return env;
}

// O que a sessão nunca lê nem altera. Ela pesquisa na web (WebFetch sem restrição de URL), então uma página com
// prompt injection poderia pedir para ler um segredo e mandá-lo para fora: nega o worker.env, as credenciais, a
// configuração e os transcripts do claude, chaves SSH, tokens do git/npm e o AppData (perfis de navegador).
export const REGRAS_NEGADAS_BASE = [
  "Read(~/.studioviral/**)", "Edit(~/.studioviral/**)",
  "Read(~/.claude/.credentials.json)", "Edit(~/.claude/**)",
  "Read(~/.claude/projects/**)", "Read(~/.claude/history.jsonl)", "Read(~/.claude/paste-cache/**)",
  "Read(~/.claude/file-history/**)", "Read(~/.claude/session-env/**)", "Read(~/.claude/shell-snapshots/**)",
  "Read(~/.claude/todos/**)",
  "Read(~/.ssh/**)", "Read(~/.config/**)", "Read(~/.git-credentials)", "Read(~/.npmrc)", "Read(~/AppData/**)",
];

export function regrasNegadas(proibidos: string[]): string[] {
  const r = [...REGRAS_NEGADAS_BASE];
  for (const d of proibidos) {
    const c = caminhoDeRegra(d);
    r.push(`Read(${c}/**)`, `Edit(${c}/**)`);
  }
  return r;
}

export interface IsolamentoSessao {
  leitura: string[]; // SAIDA_DIR, ou só a pasta do turno no chat
  escrita: string[]; // SAIDA_DIR; vazio no chat
  workerEnv: string | null; // caminho real do worker.env (STUDIOVIRAL_WORKER_ENV pode tirá-lo de ~/.studioviral)
  proibidos: string[]; // o repo
  arvore: Arvore;
  home: string;
}

// Tudo que a sessão não pode ler: as negações explícitas (cinto de segurança), o worker.env onde quer
// que esteja e o "nega tudo menos o liberado" calculado no disco de agora.
export function regrasDaSessao(i: IsolamentoSessao): string[] {
  const r = regrasNegadas(i.proibidos);
  if (i.workerEnv) {
    const c = caminhoDeRegra(i.workerEnv);
    r.push(`Read(${c})`, `Edit(${c})`);
  }
  const todas = [...r, ...regrasDeIsolamento({ leitura: i.leitura, escrita: i.escrita }, i.arvore)];
  conferirRegras(todas, { leitura: i.leitura, escrita: i.escrita }, i.home);
  return todas;
}

// --tools limita o que existe na sessão (sem Bash nem PowerShell); --allowedTools libera essas sem
// pergunta; --strict-mcp-config sem --mcp-config = nenhum servidor MCP.
// --tools, --allowedTools, --disallowedTools e --add-dir são variádicos: o prompt vai logo depois do -p,
// antes de todos eles (senão um variádico engole o prompt e o claude sai com "Input must be provided"),
// e cada lista de regras termina numa flag.
// Com `settingsArq`, as negações vão num arquivo de settings (permissions.deny), sem o limite de 32k da
// linha de comando do Windows; sem ele, em --disallowedTools.
export function argsClaude(o: OpcoesClaude, negadas: string[] = REGRAS_NEGADAS_BASE, settingsArq?: string): string[] {
  const regras = settingsArq ? ["--settings", settingsArq] : ["--disallowedTools", ...negadas];
  const a = [
    "-p", `Leia o arquivo ${o.promptArq} com a ferramenta Read e execute exatamente as instrucoes dele.`,
    "--model", o.modelo, "--effort", o.effort, "--permission-mode", "acceptEdits",
    "--tools", o.tools, "--allowedTools", o.tools, ...regras, "--strict-mcp-config",
    "--output-format", "text", "--no-session-persistence",
    "--append-system-prompt", o.sistema ?? SISTEMA,
  ];
  for (const d of o.addDirs) a.push("--add-dir", d);
  return a;
}

// Mensagem de limite de uso da assinatura, com ou sem horário de reset legível.
export function ehLimiteDeUso(txt: string): boolean {
  return /hit your [^\n]*limit|usage limit reached/i.test(txt);
}

const MESES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const RE_RESET =
  /hit your [^\n]*limit[^\n]*?resets\s+(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i;

// "You've hit your 5-hour limit · resets 3:20pm" ou "... resets Nov 14, 9am": horário no fuso do PC
// (São Paulo). Sem data, é hoje (ou amanhã, se já passou); com data, o ano é o atual (ou o próximo).
export function resetDoLimite(txt: string, agora: Date): Date | null {
  // Formato antigo: "Claude AI usage limit reached|1731600000" (epoch em segundos; 13 dígitos = ms).
  const ep = /usage limit reached\|(\d{10,13})\b/i.exec(txt);
  if (ep) {
    const n = Number(ep[1]);
    return new Date(ep[1]!.length === 13 ? n : n * 1000);
  }
  const m = RE_RESET.exec(txt);
  if (!m) return null;
  let h = Number(m[3]) % 12;
  if (m[5]!.toLowerCase() === "pm") h += 12;
  const min = m[4] ? Number(m[4]) : 0;
  const hoje = partesSP(agora).data;
  if (!m[1]) {
    let reset = instanteSP(hoje, h, min);
    if (reset.getTime() < agora.getTime() - 60_000) reset = new Date(reset.getTime() + 86_400_000);
    return reset;
  }
  const mes = String(MESES.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0");
  const dia = String(Number(m[2])).padStart(2, "0");
  const ano = Number(hoje.slice(0, 4));
  let reset = instanteSP(`${ano}-${mes}-${dia}`, h, min);
  if (reset.getTime() < agora.getTime() - 86_400_000) reset = instanteSP(`${ano + 1}-${mes}-${dia}`, h, min);
  return reset;
}

// 15/10: "organization has disabled Claude subscription access" no 1º run do dia; minutos depois, normal.
export function ehFalhaDeAutenticacao(txt: string): boolean {
  return /disabled Claude subscription|\/login|Invalid API key|authentication_error|OAuth token/.test(txt);
}

const TENTATIVAS_AUTENTICACAO = 3;
const ESPERA_AUTENTICACAO_MS = 120_000;
const FOLGA_DEPOIS_DO_RESET_MS = 2 * 60_000;
const MINIMO_DEPOIS_DO_RESET_MS = 10 * 60_000;
export const MINIMO_TENTATIVA_MS = 5 * 60_000; // menos que isso de orçamento: não tenta de novo

type Rodada = ResultadoClaude & { estourou?: boolean };

const dentroDe = (alvo: string, pai: string): boolean => {
  const rel = path.relative(path.resolve(pai), path.resolve(alvo));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

async function umaVez(d: DepsClaude, o: OpcoesClaude, negadas: string[]): Promise<Rodada> {
  d.log(`claude[${o.nome}] ${o.modelo}/${o.effort} timeout ${Math.round(o.timeoutMs / 60_000)} min`);
  let settingsArq: string | undefined;
  if (d.pastaSettings) {
    await mkdir(d.pastaSettings, { recursive: true });
    settingsArq = path.join(d.pastaSettings, `sessao-${randomUUID()}.json`);
    await writeFile(settingsArq, JSON.stringify({ permissions: { deny: negadas } }, null, 1), "utf8");
  }
  let r;
  try {
    r = await d.exec(d.claudeExe, argsClaude(o, negadas, settingsArq), { cwd: o.workDir, timeoutMs: o.timeoutMs, signal: o.signal, env: d.env });
  } finally {
    if (settingsArq) await rm(settingsArq, { force: true }).catch(() => undefined);
  }
  await writeFile(path.join(o.workDir, `_saida-${o.nome}.txt`), `${r.stdout}\n--- stderr ---\n${r.stderr}`, "utf8").catch(() => undefined);
  if (r.abortado) return { ok: false, motivo: "abortado", saida: r.stdout, limite: false };
  if (r.estourou) return { ok: false, motivo: `timeout de ${Math.round(o.timeoutMs / 60_000)} min`, saida: r.stdout, limite: false, estourou: true };
  if (r.codigo !== 0) {
    const txt = `${r.stdout}\n${r.stderr}`;
    const ultima = r.stdout.trim().split("\n").pop() || r.stderr.trim().split("\n").pop() || "";
    return { ok: false, motivo: `exit ${r.codigo}: ${ultima}`.trim(), saida: txt, limite: ehLimiteDeUso(txt) };
  }
  return { ok: true, saida: r.stdout.trim() };
}

const semEstourou = (r: Rodada): ResultadoClaude => {
  const { estourou: _semUso, ...resto } = r;
  return resto as ResultadoClaude;
};

// Falha de autenticação tenta 3 vezes (2 min entre elas), dentro do
// mesmo orçamento de tempo (timeoutMs conta desde a 1ª chamada, esperas incluídas); limite de uso
// espera o reset + 2 min uma vez, se depois ainda sobrarem 10 min até `ate` (sem `ate`, devolve a falha).
// Timeout é timeout: nunca cai nas regras de limite ou autenticação.
export async function rodarClaude(d: DepsClaude, o: OpcoesClaude): Promise<ResultadoClaude> {
  for (const p of d.proibidos ?? []) {
    for (const dir of [o.workDir, ...o.addDirs]) {
      if (dentroDe(dir, p)) return { ok: false, motivo: `pasta da sessão dentro de área proibida: ${dir}`, saida: "", limite: false };
    }
  }
  const abortado: ResultadoClaude = { ok: false, motivo: "abortado", saida: "", limite: false };
  let negadas: string[];
  try {
    negadas = d.negadas ? d.negadas(o) : regrasNegadas(d.proibidos ?? []);
  } catch (e) {
    d.log(`claude[${o.nome}] ${(e as Error).message}`);
    return { ok: false, motivo: (e as Error).message, saida: "", limite: false };
  }
  let fimOrcamento = d.agora().getTime() + o.timeoutMs;
  let esperouLimite = false;
  let opcoes = o;
  let tentativa = 1;
  for (;;) {
    const r = await umaVez(d, opcoes, negadas);
    if (r.ok || r.motivo === "abortado" || r.estourou) return semEstourou(r);
    const reset = r.limite ? resetDoLimite(r.saida, d.agora()) : null;
    if (r.limite && !reset) {
      d.log(`claude[${o.nome}] limite de uso sem horário de reset reconhecível`);
      return { ...semEstourou(r), motivo: `${r.motivo} (limite de uso sem horário de reset reconhecível)`, resetDesconhecido: true } as ResultadoClaude;
    }
    if (reset) {
      if (esperouLimite || !o.ate) return semEstourou(r);
      const retoma = reset.getTime() + FOLGA_DEPOIS_DO_RESET_MS;
      if (retoma + MINIMO_DEPOIS_DO_RESET_MS > o.ate.getTime()) {
        d.log(`claude[${o.nome}] limite de uso até ${reset.toISOString()}; não cabe antes do prazo`);
        return semEstourou(r);
      }
      d.log(`claude[${o.nome}] limite de uso; espera o reset (${reset.toISOString()}) e tenta de novo`);
      await d.esperar(retoma - d.agora().getTime(), o.signal);
      if (o.signal?.aborted) return abortado;
      // Até o prazo, sem passar do timeout máximo da etapa de conteúdo.
      fimOrcamento = Math.min(d.agora().getTime() + CONTEUDO_MAX_MIN * 60_000, Math.max(d.agora().getTime() + MINIMO_TENTATIVA_MS, o.ate.getTime()));
      opcoes = { ...o, timeoutMs: fimOrcamento - d.agora().getTime() };
      esperouLimite = true;
      continue;
    }
    if (!ehFalhaDeAutenticacao(r.saida) || tentativa >= TENTATIVAS_AUTENTICACAO) return semEstourou(r);
    const sobra = fimOrcamento - d.agora().getTime() - ESPERA_AUTENTICACAO_MS;
    if (sobra < MINIMO_TENTATIVA_MS) {
      d.log(`claude[${o.nome}] falha de autenticação; sem tempo para nova tentativa`);
      return semEstourou(r);
    }
    d.log(`claude[${o.nome}] falha de autenticação (tentativa ${tentativa} de ${TENTATIVAS_AUTENTICACAO}); nova tentativa em 2 min`);
    tentativa++;
    await d.esperar(ESPERA_AUTENTICACAO_MS, o.signal);
    if (o.signal?.aborted) return abortado;
    const resta = fimOrcamento - d.agora().getTime();
    if (resta < MINIMO_TENTATIVA_MS) return semEstourou(r);
    opcoes = { ...opcoes, timeoutMs: resta };
  }
}
