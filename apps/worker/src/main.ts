import { appendFileSync, mkdirSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ClienteApi } from "./api/cliente.js";
import { rodarChat } from "./chat/laco.js";
import { avisosDeSubida, carregarEnvWorker, lerConfig } from "./config.js";
import { criarLogDeErro, rodar, umaVolta } from "./loop/laco.js";
import { umaVoltaMiniatura } from "./loop/miniaturas.js";
import { criarMotorCarrosselEditorial } from "./motor/carrossel-editorial.js";
import { envSessaoClaude, regrasDaSessao, rodarClaude, type OpcoesClaude } from "./motor/claude.js";
import { arvoreReal } from "./motor/isolamento.js";
import { gerarMiniatura } from "./motor/miniatura.js";
import { executarReal } from "./motor/processo.js";
import { renderizarCarrossel } from "./motor/render-carrossel.js";
import { VERSAO } from "./versao.js";

// Configuração e token fora do repo: %USERPROFILE%\.studioviral\worker.env (ou STUDIOVIRAL_WORKER_ENV).
let envArq: string;
let cfg: ReturnType<typeof lerConfig>;
try {
  envArq = carregarEnvWorker(process.env);
  cfg = lerConfig(process.env);
} catch (e) {
  console.error(`worker não iniciou: ${(e as Error).message}`);
  process.exit(1);
}
// O token não desce para os processos filhos (claude e Chrome).
delete process.env.WORKER_TOKEN;
// A sessão de conteúdo recebe env explícito, sem token nem chave de API (usa o login da assinatura).
const envClaude = envSessaoClaude(process.env);

mkdirSync(cfg.saidaDir, { recursive: true });
const logArq = path.join(cfg.saidaDir, "worker.log");
const log = (m: string): void => {
  const linha = `${new Date().toISOString()}  ${m}`;
  console.log(linha);
  try {
    appendFileSync(logArq, linha + "\n", "utf8");
  } catch {
    /* log em disco é melhor esforço */
  }
};

for (const a of avisosDeSubida(cfg)) log(`AVISO: ${a}`);

// Uma instância só: a porta local é a trava, e o SO a solta sozinho se o processo morrer.
const trava = net.createServer();
await new Promise<void>((ok, erro) => {
  trava.once("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") {
      log("outro worker já está rodando; saio");
      process.exit(0);
    }
    erro(e);
  });
  trava.listen(cfg.travaPorta, "127.0.0.1", () => ok());
});

const esperar = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((ok) => {
    const t = setTimeout(ok, Math.max(0, ms));
    signal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
  });
const agora = () => new Date();
const exec = executarReal;
const isolamento = { workerEnv: envArq, proibidos: [cfg.raizRepo], arvore: arvoreReal, home: os.homedir() };
// A sessão de conteúdo só lê e escreve a pasta de saída; o resto do disco é negado, calculado de novo a cada sessão.
const negadas = (o: { addDirs: string[] }) => regrasDaSessao({ leitura: [cfg.saidaDir], escrita: [cfg.saidaDir, ...o.addDirs], ...isolamento });
// O chat só lê a pasta do próprio turno (prompt.md) e não escreve nada.
const negadasChat = (o: { workDir: string }) => regrasDaSessao({ leitura: [o.workDir], escrita: [], ...isolamento });

// Uma sessão do claude com o isolamento e o log do worker; geração e chat usam a mesma base.
const depsClaude = {
  exec, claudeExe: cfg.claudeExe, env: envClaude, proibidos: [cfg.raizRepo], agora, esperar, log,
  pastaSettings: path.join(os.homedir(), ".studioviral", "sessoes"),
};
const claudeConteudo = (o: OpcoesClaude) => rodarClaude({ ...depsClaude, negadas }, cfg.modeloSessao ? { ...o, modelo: cfg.modeloSessao } : o);
const claudeChat = (o: OpcoesClaude) => rodarClaude({ ...depsClaude, negadas: negadasChat }, o);

const api = new ClienteApi(cfg.apiUrl, cfg.token);
const parar = new AbortController();

const motor = criarMotorCarrosselEditorial({
  dadosMotor: cfg.dadosMotorDir, saidaDir: cfg.saidaDir, agora,
  claude: claudeConteudo,
  renderCarrossel: (a) => renderizarCarrossel({ exec, chromeExe: cfg.chromeExe, agora, ...a }),
  baixarAsset: (contaId, assetId) => api.baixarAsset(contaId, assetId),
});

const errosMiniatura = criarLogDeErro(log);
const deps = {
  api, motor, log, agora, esperar,
  miniaturas: () => umaVoltaMiniatura({ api, log, parar: parar.signal, erros: errosMiniatura, gerar: (p) => gerarMiniatura(p, cfg.dadosMotorDir) }),
};
log(`worker ${VERSAO} -> ${cfg.apiUrl} (config ${envArq}; saída ${cfg.saidaDir})`);

if (process.argv.includes("--uma-vez")) {
  await api.sinal(VERSAO);
  log(`uma volta: ${await umaVolta(deps)}`);
} else {
  for (const s of ["SIGINT", "SIGTERM"] as const) {
    process.on(s, () => {
      log(`${s}: paro depois do trabalho atual`);
      parar.abort();
    });
  }
  await Promise.all([
    rodar({ ...deps, versao: VERSAO, parar: parar.signal }),
    rodarChat({ api, saidaDir: cfg.saidaDir, claude: claudeChat, log, agora, parar: parar.signal, modelo: cfg.modeloChat }),
  ]);
}
trava.close();
