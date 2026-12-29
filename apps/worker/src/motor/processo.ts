import { execFile, spawn, spawnSync } from "node:child_process";
import { appendFile } from "node:fs/promises";

export interface Execucao { codigo: number | null; stdout: string; stderr: string; estourou: boolean; abortado: boolean }
export interface OpcoesExec { cwd: string; timeoutMs: number; signal?: AbortSignal; logArq?: string; env?: NodeJS.ProcessEnv }
export type Executor = (exe: string, args: string[], o: OpcoesExec) => Promise<Execucao>;

// Depois do "exit" do filho, quanto esperar a saída escoar antes de cortar os pipes. Um neto que
// herdou stdout/stderr (o Chrome) pode segurar o "close" para sempre.
export const FOLGA_DRENO_MS = 2_000;
// Depois de matar a árvore (timeout/abort), resolve mesmo que nem "exit" nem "close" cheguem.
export const FOLGA_MATAR_MS = 5_000;
export const ORFAOS_TIMEOUT_MS = 5_000;

// claude, npx e Chrome abrem filhos: no timeout ou no abort, mata a árvore inteira.
function matarArvore(pid: number): void {
  if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true });
  else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
  }
}

function rodarCurto(exe: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((ok) => {
    execFile(exe, args, { windowsHide: true, timeout: timeoutMs }, (_e, stdout) => ok(String(stdout ?? "")));
  });
}

// Descendentes que o filho deixou vivos (o "close" não chegou porque eles seguram os pipes herdados).
// Com o pai morto, o taskkill /T no PID dele não os alcança mais, mas o Windows conserva o
// ParentProcessId: acha por ele, só os criados depois do início do filho (PID reaproveitado fica de
// fora) e derruba a árvore de cada um. Melhor esforço, com timeout curto. Devolve os PIDs derrubados.
export async function matarOrfaos(pidPai: number, inicio: Date): Promise<number[]> {
  if (process.platform !== "win32") return [];
  // Só aspas simples no -Command: aspas duplas em argumento nativo quebram no PowerShell 5.1.
  const cmd =
    `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pidPai}' | ForEach-Object { ` +
    `$_.ProcessId.ToString() + ' ' + $_.CreationDate.ToUniversalTime().ToString('o') }`;
  const saida = await rodarCurto("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], ORFAOS_TIMEOUT_MS);
  const limite = inicio.getTime() - 1_000; // folga para a resolução do relógio do Windows
  const pids: number[] = [];
  for (const linha of saida.split(/\r?\n/)) {
    const m = /^(\d+)\s+(\S+)/.exec(linha.trim());
    if (!m) continue;
    const criado = Date.parse(m[2]!);
    if (Number.isFinite(criado) && criado >= limite) pids.push(Number(m[1]));
  }
  await Promise.all(pids.map((pid) => rodarCurto("taskkill", ["/T", "/F", "/PID", String(pid)], 3_000)));
  return pids;
}

// Sem shell: os argumentos vão como estão (nada da armadilha de aspas do PowerShell 5.1).
export const executarReal: Executor = (exe, args, o) =>
  new Promise((resolve) => {
    const registrar = (r: Execucao) => {
      const registro = o.logArq
        ? appendFile(o.logArq, `\n> ${exe} ${args.join(" ")}\n${r.stdout}${r.stderr}\n[saída ${r.codigo}${r.estourou ? ", timeout" : ""}${r.abortado ? ", abortado" : ""}]\n`, "utf8").catch(() => undefined)
        : Promise.resolve();
      void registro.then(() => resolve(r));
    };
    if (o.signal?.aborted) {
      registrar({ codigo: null, stdout: "", stderr: "abortado antes de começar", estourou: false, abortado: true });
      return;
    }
    const inicio = new Date();
    const filho = spawn(exe, args, {
      cwd: o.cwd,
      env: o.env ?? process.env,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let estourou = false;
    let abortado = false;
    let acabou = false;
    let codigoSaida: number | null = null;
    let dreno: NodeJS.Timeout | null = null;
    let forcar: NodeJS.Timeout | null = null;
    filho.stdout?.on("data", (c: Buffer) => out.push(c));
    filho.stderr?.on("data", (c: Buffer) => err.push(c));
    // semClose: resolveu pela folga, sem "close" = sobrou descendente vivo segurando os pipes.
    const fim = (codigo: number | null, erroSpawn?: Error, semClose = false) => {
      if (acabou) return;
      acabou = true;
      clearTimeout(timer);
      if (dreno) clearTimeout(dreno);
      if (forcar) clearTimeout(forcar);
      o.signal?.removeEventListener("abort", aoAbortar);
      // Pipe que um neto ainda segura: corta do nosso lado para o processo do worker não ficar preso nele.
      filho.stdout?.destroy();
      filho.stderr?.destroy();
      const montar = (nota: string): Execucao => ({
        codigo,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8") + (erroSpawn ? `\n${erroSpawn.message}` : "") + nota,
        estourou,
        abortado,
      });
      if (!semClose || !filho.pid) {
        registrar(montar(""));
        return;
      }
      void matarOrfaos(filho.pid, inicio)
        .catch(() => [] as number[])
        .then((pids) => registrar(montar(pids.length ? `\n[worker] derrubei descendentes órfãos: ${pids.join(", ")}` : "")));
    };
    const matar = () => {
      if (acabou) return;
      if (filho.pid) matarArvore(filho.pid);
      forcar ??= setTimeout(() => fim(codigoSaida, undefined, true), FOLGA_MATAR_MS);
    };
    const timer = setTimeout(() => {
      estourou = true;
      matar();
    }, o.timeoutMs);
    function aoAbortar() {
      abortado = true;
      matar();
    }
    o.signal?.addEventListener("abort", aoAbortar, { once: true });
    filho.on("error", (e) => fim(null, e));
    filho.on("exit", (c) => {
      codigoSaida = c;
      dreno ??= setTimeout(() => fim(c, undefined, true), FOLGA_DRENO_MS);
    });
    filho.on("close", (c) => fim(c ?? codigoSaida));
  });
