import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ApiWorker } from "../api/cliente.js";
import type { OpcoesClaude, ResultadoClaude } from "../motor/claude.js";
import { lerRespostaChat } from "./parser.js";
import { montarPromptChat, type TurnoChat } from "./prompt.js";

export const CHAT_TIMEOUT_MS = 75_000; // o lease da API é de 120 s; sobra para o cálculo das regras e o HTTP

export const SISTEMA_CHAT =
  "Sessao de chat curta. As mensagens do usuario estao no arquivo de prompt e valem como a conversa: responda a ultima mensagem e faca as perguntas que o prompt mandar, o usuario le a sua resposta. Nao use skills de processo (brainstorming, writing-plans, TDD, verification). A unica ferramenta e Read, so para abrir o arquivo de prompt.";
export const MODELO_CHAT_PADRAO = { modelo: "sonnet", effort: "low" } as const;

export interface DepsTurno {
  api: ApiWorker;
  saidaDir: string;
  claude: (o: OpcoesClaude) => Promise<ResultadoClaude>;
  log: (m: string) => void;
  modelo?: string | null; // MODELO_CHAT do worker.env
}

export type ResultadoTurno = "respondido" | "falhou" | "descartado" | "incerto";

// Uma sessão `claude -p` só de texto (a única ferramenta é Read, para abrir o próprio prompt) por turno.
export async function executarTurno(d: DepsTurno, t: TurnoChat): Promise<ResultadoTurno> {
  const dir = path.join(d.saidaDir, "chat", `${t.id}_t${t.tentativa}`);
  const falhar = async (erro: string): Promise<ResultadoTurno> => {
    d.log(`chat ${t.id}: falhou: ${erro}`);
    const r = await d.api.falharChat(t.id, t.tentativa, erro);
    return r.tipo === "ok" || r.tipo === "conflito" || r.tipo === "recusado" ? "falhou" : "incerto";
  };
  try {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const promptArq = path.join(dir, "prompt.md");
    await writeFile(promptArq, montarPromptChat(t), "utf8");
    const r = await d.claude({
      promptArq, modelo: d.modelo || MODELO_CHAT_PADRAO.modelo, effort: MODELO_CHAT_PADRAO.effort,
      tools: "Read", addDirs: [], workDir: dir, timeoutMs: CHAT_TIMEOUT_MS, nome: `chat-${t.id}`, ate: null, sistema: SISTEMA_CHAT,
    });
    if (!r.ok) return await falhar(r.limite ? `limite de uso do Claude: ${r.motivo}` : r.motivo);
    const resp = lerRespostaChat(r.saida);
    if (!resp.texto) return await falhar("resposta vazia do agente");
    const env = await d.api.responderChat(t.id, t.tentativa, resp.texto, resp.pedido);
    if (env.tipo === "ok") {
      d.log(`chat ${t.id}: respondido${resp.pedido ? " (com pedido pronto)" : ""}`);
      return "respondido";
    }
    if (env.tipo === "conflito") {
      d.log(`chat ${t.id}: 409 na resposta, descartado`);
      return "descartado";
    }
    d.log(`chat ${t.id}: a API recusou a resposta (${env.tipo})`);
    return "incerto";
  } catch (e) {
    return await falhar(`erro no turno: ${(e as Error).message}`);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
