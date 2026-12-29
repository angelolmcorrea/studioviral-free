import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export interface ConfigWorker {
  apiUrl: string;
  token: string;
  claudeExe: string;
  chromeExe: string;
  saidaDir: string;
  dadosMotorDir: string;
  raizRepo: string;
  modeloSessao: string | null;
  modeloChat: string | null;
  travaPorta: number;
}

// src/ (tsx) e dist/ (build) ficam um nível abaixo de apps/worker.
const RAIZ_WORKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RAIZ_REPO = path.resolve(RAIZ_WORKER, "..", "..");
export const SAIDA_PADRAO = "C:\\StudioViral-saida";

export function dentroDe(alvo: string, pai: string): boolean {
  const rel = path.relative(path.resolve(pai), path.resolve(alvo));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

// O token mora fora do repo: %USERPROFILE%\.studioviral\worker.env (STUDIOVIRAL_WORKER_ENV troca o caminho).
export function arquivoEnvWorker(env: NodeJS.ProcessEnv): string {
  const forcado = (env.STUDIOVIRAL_WORKER_ENV ?? "").trim();
  if (forcado) return path.resolve(forcado);
  return path.join((env.USERPROFILE ?? "").trim() || os.homedir(), ".studioviral", "worker.env");
}

// Lê o worker.env para dentro de `env` (o que já está definido em `env` vence). Devolve o caminho lido.
export function carregarEnvWorker(env: NodeJS.ProcessEnv): string {
  const arq = arquivoEnvWorker(env);
  if (!existsSync(arq)) {
    throw new Error(
      `configuração do worker não encontrada em ${arq}. Crie esse arquivo a partir de apps/worker/.env.example ` +
        "(ou aponte STUDIOVIRAL_WORKER_ENV para ele); o token vai só nele, nunca no repo.",
    );
  }
  const r = dotenv.config({ path: arq, quiet: true, processEnv: env as Record<string, string> });
  if (r.error) throw new Error(`não consegui ler ${arq}: ${r.error.message}`);
  return arq;
}

// Áreas que a sessão do claude nunca lê: a pasta de saída não pode cair nelas.
export const AREAS_NEGADAS = ["C:\\Users", os.homedir(), RAIZ_REPO];

function pastaDaSessao(nome: string, valor: string): string {
  if (!/^[A-Za-z]:[\\/]/.test(valor)) throw new Error(`${nome} precisa ser caminho absoluto com unidade (ex.: ${SAIDA_PADRAO}): ${valor}`);
  for (const area of AREAS_NEGADAS) {
    if (dentroDe(valor, area)) throw new Error(`${nome} não pode ficar dentro de ${area} (área negada à sessão do claude; o repo também): ${valor}`);
  }
  return path.resolve(valor);
}

export function lerConfig(env: NodeJS.ProcessEnv): ConfigWorker {
  const exigir = (nome: string): string => {
    const v = (env[nome] ?? "").trim();
    if (!v) throw new Error(`${nome} não definido (veja ${arquivoEnvWorker(env)} e apps/worker/.env.example)`);
    return v;
  };
  const apiUrl = exigir("API_URL").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(apiUrl)) {
    throw new Error("API_URL inválida: https://dominio, ou http://127.0.0.1:porta para rodar no próprio PC");
  }
  const token = exigir("WORKER_TOKEN");
  if (token.length < 32) throw new Error("WORKER_TOKEN curto demais (use o do gerar-token-worker)");
  const travaPorta = Number(env.TRAVA_PORTA || 47631);
  if (!Number.isInteger(travaPorta) || travaPorta < 1024 || travaPorta > 65535) throw new Error("TRAVA_PORTA inválida");
  // Opcionais: trocam o modelo do Claude (padrões em motor/regras.ts e chat/turno.ts).
  const modelo = (nome: string): string | null => {
    const v = (env[nome] ?? "").trim() || null;
    if (v && !/^[a-z0-9][a-z0-9.-]*$/.test(v)) throw new Error(`${nome} inválido (ex.: opus, sonnet, haiku)`);
    return v;
  };
  return {
    apiUrl,
    token,
    claudeExe: exigir("CLAUDE_EXE"),
    chromeExe: exigir("CHROME_EXE"),
    // Única pasta que a sessão do claude lê e escreve: fora do repo e dos perfis (C:\Users, onde ficam credenciais).
    saidaDir: pastaDaSessao("SAIDA_DIR", (env.SAIDA_DIR || SAIDA_PADRAO).trim()),
    dadosMotorDir: path.join(RAIZ_WORKER, "motor"),
    raizRepo: RAIZ_REPO,
    modeloSessao: modelo("MODELO_SESSAO"),
    modeloChat: modelo("MODELO_CHAT"),
    travaPorta,
  };
}

// Conferência na subida: o que falta vira aviso no log (o worker sobe mesmo assim; o pedido que precisar disso falha com o motivo).
export function avisosDeSubida(cfg: Pick<ConfigWorker, "claudeExe" | "chromeExe">, existe: (p: string) => boolean = existsSync): string[] {
  const avisos: string[] = [];
  if (!existe(cfg.claudeExe)) avisos.push(`CLAUDE_EXE não existe: ${cfg.claudeExe} (o texto das peças e o chat vão falhar)`);
  if (!existe(cfg.chromeExe)) avisos.push(`CHROME_EXE não existe: ${cfg.chromeExe} (as imagens das peças vão falhar)`);
  return avisos;
}
