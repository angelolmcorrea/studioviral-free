import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { argsClaude, SISTEMA, caminhoDeRegra, regrasNegadas, ehFalhaDeAutenticacao, envSessaoClaude, resetDoLimite, rodarClaude, type OpcoesClaude } from "../src/motor/claude.js";
import type { Execucao, OpcoesExec } from "../src/motor/processo.js";
import { pastaTemp } from "./tmp.js";

const LIMITE = "You've hit your 5-hour limit · resets 1:20pm";
const AGORA = new Date("2026-11-10T16:00:00Z"); // 13:00 em São Paulo

// passoExecMs/esperas avançam o relógio falso quando `relogio` é true.
async function cenario(respostas: Partial<Execucao>[], relogio = false, passoExecMs = 0) {
  const chamadas: { args: string[]; o: OpcoesExec }[] = [];
  const esperas: number[] = [];
  let t = AGORA.getTime();
  const exec = async (_exe: string, args: string[], o: OpcoesExec): Promise<Execucao> => {
    chamadas.push({ args, o });
    if (relogio) t += passoExecMs;
    return { codigo: 0, stdout: "OK", stderr: "", estourou: false, abortado: false, ...(respostas[chamadas.length - 1] ?? {}) };
  };
  const workDir = await pastaTemp("claude");
  const deps = {
    exec, claudeExe: "claude.exe", env: { PATH: "x" }, agora: () => new Date(t), log: () => undefined,
    esperar: async (ms: number) => { esperas.push(ms); if (relogio) t += ms; },
  };
  const o: OpcoesClaude = {
    promptArq: path.join(workDir, "p.md"), modelo: "opus", effort: "high", tools: "Read,Write", addDirs: [],
    workDir, timeoutMs: 60 * 60_000, nome: "etapa1", ate: null,
  };
  return { chamadas, esperas, deps, o };
}

test("argsClaude limita as ferramentas, corta MCP e põe --add-dir por pasta", () => {
  const a = argsClaude({
    promptArq: "C:\\p\\_prompt.md", modelo: "opus", effort: "high", tools: "Read,Write", addDirs: ["E:\\saida\\x"],
    workDir: "C:\\p", timeoutMs: 1, nome: "e", ate: null,
  });
  assert.equal(a[0], "-p");
  assert.match(a[1]!, /C:\\p\\_prompt\.md/);
  const i = a.indexOf("--allowedTools");
  assert.deepEqual(a.slice(i, i + 2), ["--allowedTools", "Read,Write"]);
  const j = a.indexOf("--tools");
  assert.deepEqual(a.slice(j, j + 2), ["--tools", "Read,Write"]);
  assert.ok(a.includes("--strict-mcp-config"));
  assert.ok(!a.includes("--mcp-config") && !a.includes("--dangerously-skip-permissions"));
  assert.deepEqual(a.slice(-2), ["--add-dir", "E:\\saida\\x"]);
  assert.ok(a.includes("--no-session-persistence"));
});

test("argsClaude: sem sistema leva o SISTEMA padrão; com sistema leva o dado e não proíbe perguntas", () => {
  const base = { promptArq: "C:p_prompt.md", modelo: "sonnet", effort: "low", tools: "Read", addDirs: [], workDir: "C:p", timeoutMs: 1, nome: "e", ate: null };
  const padrao = argsClaude(base);
  assert.equal(padrao[padrao.indexOf("--append-system-prompt") + 1], SISTEMA);
  assert.match(SISTEMA, /nunca faca perguntas/);
  const chat = argsClaude({ ...base, sistema: "Sessao de chat." });
  assert.equal(chat[chat.indexOf("--append-system-prompt") + 1], "Sessao de chat.");
  assert.ok(!chat.join(" ").includes("nunca faca perguntas"));
});

test("argsClaude nega segredos e o repo; o prompt vem antes de todo variádico e cada lista fecha numa flag", () => {
  const negadas = regrasNegadas(["C:\\apps\\studioviral"]);
  assert.deepEqual(negadas, [
    "Read(~/.studioviral/**)", "Edit(~/.studioviral/**)",
    "Read(~/.claude/.credentials.json)", "Edit(~/.claude/**)",
    "Read(~/.claude/projects/**)", "Read(~/.claude/history.jsonl)", "Read(~/.claude/paste-cache/**)",
    "Read(~/.claude/file-history/**)", "Read(~/.claude/session-env/**)", "Read(~/.claude/shell-snapshots/**)",
    "Read(~/.claude/todos/**)",
    "Read(~/.ssh/**)", "Read(~/.config/**)", "Read(~/.git-credentials)", "Read(~/.npmrc)", "Read(~/AppData/**)",
    "Read(//c/apps/studioviral/**)", "Edit(//c/apps/studioviral/**)",
  ]);
  const a = argsClaude({
    promptArq: "C:\\p\\_prompt.md", modelo: "opus", effort: "high", tools: "Read,Write", addDirs: ["E:\\saida\\x"],
    workDir: "C:\\p", timeoutMs: 1, nome: "e", ate: null,
  }, negadas);
  // prompt posicional logo depois do -p, antes de qualquer flag variádica
  assert.deepEqual(a.slice(0, 2), ["-p", a[1]]);
  assert.ok(!a[1]!.startsWith("-"));
  const VARIADICAS = ["--tools", "--allowedTools", "--disallowedTools", "--add-dir"];
  assert.ok(VARIADICAS.every((f) => a.indexOf(f) > 1));
  const i = a.indexOf("--disallowedTools");
  assert.deepEqual(a.slice(i + 1, i + 1 + negadas.length), negadas);
  assert.equal(a[i + 1 + negadas.length], "--strict-mcp-config");
  // fora a última (--add-dir, de um valor só), todo variádico é seguido de valores e depois de outra flag
  for (const f of ["--tools", "--allowedTools"]) assert.ok(a[a.indexOf(f) + 2]!.startsWith("--"), f);
  assert.deepEqual(a.slice(-2), ["--add-dir", "E:\\saida\\x"]);
  assert.equal(caminhoDeRegra("D:\\x\\y\\"), "//d/x/y");
});

test("rodarClaude passa as regras do repo proibido para a sessão", async () => {
  const c = await cenario([]);
  await rodarClaude({ ...c.deps, proibidos: ["C:\\apps\\studioviral"] }, c.o);
  const args = c.chamadas[0]!.args;
  assert.ok(args.includes("Read(//c/apps/studioviral/**)"));
  assert.ok(args.includes("Read(~/.studioviral/**)"));
});

test("resetDoLimite lê o horário de São Paulo e vira o dia quando já passou", () => {
  assert.equal(resetDoLimite(LIMITE, AGORA)!.toISOString(), "2026-11-10T16:20:00.000Z");
  assert.equal(resetDoLimite("hit your limit · resets 1am", AGORA)!.toISOString(), "2026-11-11T04:00:00.000Z");
  assert.equal(resetDoLimite("outro erro", AGORA), null);
  assert.equal(ehFalhaDeAutenticacao("Your organization has disabled Claude subscription access"), true);
});

test("resetDoLimite lê também o formato com data", () => {
  // AGORA = 2026-11-10 13:00 em SP
  assert.equal(resetDoLimite("You've hit your weekly limit · resets Nov 14, 9am", AGORA)!.toISOString(), "2026-11-14T12:00:00.000Z");
  assert.equal(resetDoLimite("You've hit your weekly limit · resets Nov 14 at 9:30pm (America/Sao_Paulo)", AGORA)!.toISOString(), "2026-11-15T00:30:00.000Z");
  assert.equal(resetDoLimite("You've hit your limit · resets January 2nd, 10am", AGORA)!.toISOString(), "2027-01-02T13:00:00.000Z");
  assert.equal(resetDoLimite("You've hit your weekly limit · resets soon", AGORA), null);
});

test("resetDoLimite lê o formato antigo com epoch, e ele vale para esperar o reset", async () => {
  // 2026-11-10T16:20:00Z = 1794327600
  assert.equal(resetDoLimite("Claude AI usage limit reached|1794327600", AGORA)!.toISOString(), "2026-11-10T16:20:00.000Z");
  assert.equal(resetDoLimite("Claude AI usage limit reached|1794327600000", AGORA)!.toISOString(), "2026-11-10T16:20:00.000Z");
  const c = await cenario([{ codigo: 1, stdout: "Claude AI usage limit reached|1794327600" }, { codigo: 0, stdout: "OK" }]);
  const r = await rodarClaude(c.deps, { ...c.o, ate: new Date("2026-11-10T17:30:00Z") });
  assert.deepEqual(r, { ok: true, saida: "OK" });
  assert.deepEqual(c.esperas, [22 * 60_000]);
});

test("limite de uso sem horário legível: falha marcada, sem esperar nem tentar de novo", async () => {
  const c = await cenario([{ codigo: 1, stdout: "You've hit your weekly limit · resets soon" }]);
  const r = await rodarClaude(c.deps, { ...c.o, ate: new Date("2026-11-10T17:30:00Z") });
  assert.ok(!r.ok && r.limite && r.resetDesconhecido === true);
  assert.match(!r.ok ? r.motivo : "", /sem horário de reset reconhecível/);
  assert.equal(c.chamadas.length, 1);
  assert.deepEqual(c.esperas, []);
});

test("limite de uso sem prazo (ensaio) não espera: devolve a falha marcada", async () => {
  const c = await cenario([{ codigo: 1, stdout: LIMITE }]);
  const r = await rodarClaude(c.deps, c.o);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.limite, true);
  assert.equal(c.chamadas.length, 1);
  assert.deepEqual(c.esperas, []);
});

test("limite de uso que cabe antes do prazo: espera o reset + 2 min e tenta de novo", async () => {
  const c = await cenario([{ codigo: 1, stdout: LIMITE }, { codigo: 0, stdout: "OK slug" }]);
  const r = await rodarClaude(c.deps, { ...c.o, ate: new Date("2026-11-10T17:30:00Z") });
  assert.deepEqual(r, { ok: true, saida: "OK slug" });
  assert.deepEqual(c.esperas, [22 * 60_000]);
  assert.equal(c.chamadas[1]!.o.timeoutMs, 75 * 60_000); // até o prazo dá 90 min, mas o teto da etapa 1 é 75
});

test("limite de uso que não cabe antes do prazo devolve a falha", async () => {
  const c = await cenario([{ codigo: 1, stdout: LIMITE }]);
  const r = await rodarClaude(c.deps, { ...c.o, ate: new Date("2026-11-10T16:30:00Z") });
  assert.equal(r.ok, false);
  assert.equal(c.chamadas.length, 1);
});

test("falha de autenticação tenta 3 vezes com 2 min entre elas", async () => {
  const erro = { codigo: 1, stdout: "", stderr: "Please run /login" };
  const c = await cenario([erro, erro, erro]);
  const r = await rodarClaude(c.deps, c.o);
  assert.equal(r.ok, false);
  assert.equal(c.chamadas.length, 3);
  assert.deepEqual(c.esperas, [120_000, 120_000]);
});

test("falha de autenticação desconta as esperas do orçamento e para quando não sobra tempo", async () => {
  const erro = { codigo: 1, stdout: "", stderr: "Please run /login" };
  const c = await cenario([erro, erro, erro], true, 3 * 60_000);
  const r = await rodarClaude(c.deps, { ...c.o, timeoutMs: 10 * 60_000 });
  assert.equal(r.ok, false);
  // 1ª: 3 min de exec; espera 2 min; 2ª com 10-5 = 5 min; depois de mais 3 min + 2 de espera não sobra 5 min.
  assert.deepEqual(c.chamadas.map((x) => x.o.timeoutMs), [10 * 60_000, 5 * 60_000]);
  assert.deepEqual(c.esperas, [120_000]);
});

test("timeout é timeout: texto de limite ou de login na saída não gera nova tentativa", async () => {
  const c = await cenario([{ codigo: null, estourou: true, stdout: `${LIMITE}
Please run /login` }]);
  const r = await rodarClaude(c.deps, { ...c.o, ate: new Date("2026-11-10T17:30:00Z") });
  assert.ok(!r.ok && /timeout/.test(r.motivo) && !r.limite);
  assert.equal(c.chamadas.length, 1);
  assert.deepEqual(c.esperas, []);
});

test("a sessão recebe o env explícito e nunca roda com cwd ou --add-dir dentro de pasta proibida", async () => {
  const c = await cenario([]);
  await rodarClaude(c.deps, c.o);
  assert.deepEqual(c.chamadas[0]!.o.env, { PATH: "x" });
  assert.equal(c.chamadas[0]!.o.cwd, c.o.workDir);
  const pai = path.dirname(c.o.workDir);
  const r1 = await rodarClaude({ ...c.deps, proibidos: [pai] }, c.o);
  assert.ok(!r1.ok && /proibida/.test(r1.motivo));
  const r2 = await rodarClaude({ ...c.deps, proibidos: ["C:\\repo"] }, { ...c.o, addDirs: ["C:\\repo\\apps"] });
  assert.ok(!r2.ok && /proibida/.test(r2.motivo));
  assert.equal(c.chamadas.length, 1);
});

test("envSessaoClaude tira o token do worker e a chave de API", () => {
  const env = envSessaoClaude({ PATH: "p", WORKER_TOKEN: "t", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "a", USERPROFILE: "u" });
  assert.deepEqual(env, { PATH: "p", USERPROFILE: "u" });
});

test("regras de isolamento que falham no cálculo: a sessão não abre", async () => {
  const c = await cenario([]);
  const r = await rodarClaude({ ...c.deps, negadas: () => { throw new Error("isolamento da sessão: não consegui listar C: (EPERM); sessão não aberta"); } }, c.o);
  assert.ok(!r.ok && /EPERM/.test(r.motivo));
  assert.equal(c.chamadas.length, 0);
});

test("as regras recebem as opções da sessão", async () => {
  const c = await cenario([]);
  let vistas: string[] = [];
  await rodarClaude({ ...c.deps, negadas: (o) => { vistas = o.addDirs; return ["Read(//d/**)"]; } }, { ...c.o, addDirs: ["E:/saida/x"] });
  assert.deepEqual(vistas, ["E:/saida/x"]);
  assert.ok(c.chamadas[0]!.args.includes("Read(//d/**)"));
});

test("com pastaSettings, as negações vão num settings por sessão (permissions.deny), apagado no fim", async () => {
  const pasta = await pastaTemp("settings");
  const lidos: unknown[] = [];
  const c = await cenario([]);
  const exec = async (exe: string, args: string[], o: OpcoesExec): Promise<Execucao> => {
    const arq = args[args.indexOf("--settings") + 1]!;
    lidos.push(JSON.parse(await readFile(arq, "utf8")));
    return c.deps.exec(exe, args, o);
  };
  await rodarClaude({ ...c.deps, exec, pastaSettings: pasta, negadas: () => ["Read(//d/**)", "Edit(//c/**)"] }, c.o);
  const args = c.chamadas[0]!.args;
  const i = args.indexOf("--settings");
  assert.ok(i > 1 && path.dirname(args[i + 1]!) === pasta && /sessao-.*\.json$/.test(args[i + 1]!));
  assert.equal(args.includes("--disallowedTools"), false);
  assert.equal(args[i + 2], "--strict-mcp-config");
  assert.deepEqual(lidos, [{ permissions: { deny: ["Read(//d/**)", "Edit(//c/**)"] } }]);
  assert.deepEqual(await readdir(pasta), []);
});
