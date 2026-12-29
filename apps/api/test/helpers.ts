import "./setup.js";
import type { FastifyInstance } from "fastify";
import { TOKEN_WORKER } from "./setup.js";
import { buildApp, type OpcoesApp } from "../src/app.js";
import { pool } from "../src/db/pool.js";
import { hashSenha } from "../src/lib/senha.js";
import { limparLimites } from "../src/lib/rate-limit.js";
import path from "node:path";
import { readdir, rm } from "node:fs/promises";
import { config } from "../src/config.js";
import { fileURLToPath } from "node:url";
import { aplicarSeed, lerSeed } from "../src/db/contas.js";

export const USUARIO = { login: "usuario", senha: "senha-de-teste-do-painel", nome: "Usuário" };
export const WORKER = { authorization: `Bearer ${TOKEN_WORKER}` };

// scrypt é caro: calcula uma vez por processo.
const HASH_USUARIO = await hashSenha(USUARIO.senha);

export async function novoApp(opcoes?: OpcoesApp): Promise<FastifyInstance> {
  const app = buildApp(opcoes);
  await app.ready();
  return app;
}

export async function encerrar(app: FastifyInstance): Promise<void> {
  await app.close();
  await pool.end();
}

// Apaga tudo (recusa fora de banco "_test") e recria o usuário do painel.
export async function resetar(): Promise<void> {
  const { rows } = await pool.query<{ db: string }>("SELECT current_database() AS db");
  if (!rows[0]?.db.endsWith("_test")) throw new Error(`resetar() recusado: banco ${rows[0]?.db} não é de teste`);
  limparLimites();
  // Tokens do TikTok ficam em arquivo: um teste não pode enxergar o do anterior.
  const arquivos = await readdir(config.secretsDir).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return []; throw e; });
  for (const a of arquivos) if (/^(tiktok|youtube)-.*\.json$/.test(a)) await rm(path.join(config.secretsDir, a), { force: true });
  await rm(path.join(config.mediaDir, "contas"), { recursive: true, force: true });
  // Gatilhos e funções que testes criam: um teste morto no meio não pode envenenar as execuções seguintes.
  await pool.query("DROP TRIGGER IF EXISTS falha_teste ON ocorrencia");
  await pool.query("DROP TRIGGER IF EXISTS t_recusa ON evento");
  await pool.query("DROP TRIGGER IF EXISTS t_falha_evento ON evento");
  await pool.query("DROP FUNCTION IF EXISTS falha_teste()");
  await pool.query("DROP FUNCTION IF EXISTS recusa_update()");
  await pool.query("DROP FUNCTION IF EXISTS falha_evento()");
  await pool.query(
    "TRUNCATE metrica_post, post_ig, metrica_conta_dia, youtube_cota_dia, evento, worker_sinal, relogio_sinal, link_midia, midia, pedido, peca, ocorrencia, slot, conta_asset, conta_documento, conta_ficha, conta_identidade, conta, conta_design_padrao, sessao, usuario RESTART IDENTITY CASCADE",
  );
  await pool.query("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $2, $3)", [
    USUARIO.login, USUARIO.nome, HASH_USUARIO,
  ]);
  await restaurarDesignsSemeados();
}

// O design semeado pela migração (Carrossel editorial) mais três só de teste. O banco aceita design de Reel; a API não
// cria nenhum. "Reel de teste" deixa os testes exercitarem a fila e a publicação de vídeo.
export const REEL = "Reel de teste";
export const REEL_LOJA = "Reel da loja";
export const CARROSSEL_LOJA = "Carrossel da loja";
export const EDITORIAL = "Carrossel editorial";
const DESIGNS_SEMEADOS: ReadonlyArray<{ nome: string; descricao: string; formato: string; contas: string[] | null; cores: string; fontes: string }> = [
  { nome: EDITORIAL, descricao: "Carrossel de 4 a 10 slides em modelos editoriais com as cores, fontes e imagens da conta; sem imagens na conta, usa fotos do Wikimedia Commons com crédito na legenda.", formato: "carrossel", contas: null, cores: "conta", fontes: "conta" },
  { nome: REEL, descricao: "", formato: "reel", contas: null, cores: "design", fontes: "design" },
  { nome: REEL_LOJA, descricao: "", formato: "reel", contas: ["lojaexemplo"], cores: "design", fontes: "design" },
  { nome: CARROSSEL_LOJA, descricao: "", formato: "carrossel", contas: ["lojaexemplo"], cores: "design", fontes: "design" },
];

// Idempotente: reinsere o ausente e devolve TODOS os campos aos valores originais.
export async function restaurarDesignsSemeados(): Promise<void> {
  await pool.query("DELETE FROM design WHERE nome <> ALL($1::text[])", [DESIGNS_SEMEADOS.map((d) => d.nome)]);
  for (const d of DESIGNS_SEMEADOS) {
    const v = [d.nome, d.descricao, d.formato, d.contas, d.cores, d.fontes];
    const r = await pool.query(
      `UPDATE design SET descricao = $2, motor = 'carrossel', formato = $3, instrucoes_md = '', contas_permitidas = $4, arquivado = false,
         cores = $5, fontes = $6, exige = '{}', miniatura_estado = 'pendente', miniatura_motivo = NULL, miniatura_png = NULL
       WHERE nome = $1`, v);
    if (r.rowCount === 0) {
      await pool.query("INSERT INTO design (nome, descricao, motor, formato, contas_permitidas, cores, fontes) VALUES ($1, $2, 'carrossel', $3, $4, $5, $6)", v);
    }
  }
}

// Faz login e devolve "nome=valor" do cookie, pronto para o cabeçalho cookie.
export async function entrar(app: FastifyInstance): Promise<string> {
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { login: USUARIO.login, senha: USUARIO.senha } });
  if (r.statusCode !== 200) throw new Error(`login falhou: ${r.statusCode}`);
  return String(r.headers["set-cookie"]).split(";")[0]!;
}

const aqui = path.dirname(fileURLToPath(import.meta.url));
export const SEED = lerSeed(path.join(aqui, "seed-teste.json"));

// Contas e grade do seed; o Outra Conta fica em 'direto' para os testes terem uma conta que publica.
export async function semear(): Promise<void> {
  await aplicarSeed(SEED);
  await pool.query("UPDATE conta SET modo = 'direto' WHERE id = 'outraconta'");
}

// Ocorrência avulsa com horário exato. data_original = data UTC do horário, salvo se informada.
export async function inserirOcorrencia(chave: string, horario: Date | string, dataOriginal?: string): Promise<string> {
  const h = new Date(horario);
  const data = dataOriginal ?? h.toISOString().slice(0, 10);
  const r = await pool.query<{ id: string }>(
    "INSERT INTO ocorrencia (slot_id, data_original, horario) SELECT id, $2, $3 FROM slot WHERE chave = $1 RETURNING id",
    [chave, data, h],
  );
  if (!r.rows[0]) throw new Error(`slot ${chave} não existe`);
  return r.rows[0].id;
}
// Datas sintéticas únicas para data_original (a ocorrência é única por slot e data).
let seqData = 0;
function dataUnica(): string {
  return new Date(Date.UTC(2030, 0, 1) + seqData++ * 86_400_000).toISOString().slice(0, 10);
}

// Ocorrência a `minutosAteT` de agora (relógio real) com um pedido já disponível.
export async function pedidoPronto(o: {
  chave: string; minutosAteT?: number; prioridade?: number; disponivelHaMin?: number; prazoEmMin?: number;
}): Promise<{ pedidoId: string; ocorrenciaId: string }> {
  const oc = await pool.query<{ id: string }>(
    `INSERT INTO ocorrencia (slot_id, data_original, horario)
     SELECT id, $2, now() + make_interval(mins => $3) FROM slot WHERE chave = $1 RETURNING id`,
    [o.chave, dataUnica(), o.minutosAteT ?? 170],
  );
  if (!oc.rows[0]) throw new Error(`slot ${o.chave} não existe`);
  const p = await pool.query<{ id: string }>(
    `INSERT INTO pedido (tipo, ocorrencia_id, prioridade, disponivel_em, prazo_limite)
     VALUES ('gerar_peca', $1, $2, now() - make_interval(mins => $3), now() + make_interval(mins => $4)) RETURNING id`,
    [oc.rows[0].id, o.prioridade ?? 10, o.disponivelHaMin ?? 1, o.prazoEmMin ?? 20],
  );
  return { pedidoId: p.rows[0]!.id, ocorrenciaId: oc.rows[0].id };
}

// Pega o próximo pedido como o worker faria.
export async function pegar(app: FastifyInstance): Promise<{ status: number; pedido?: { id: string } & Record<string, unknown> }> {
  const r = await app.inject({ method: "POST", url: "/api/worker/pedidos/pegar", headers: WORKER });
  return r.statusCode === 200 ? { status: 200, pedido: r.json().pedido } : { status: r.statusCode };
}

// Conteúdo mínimo com a assinatura certa de cada formato.
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom", "latin1"), Buffer.alloc(64, 3)]);

export async function subir(
  app: FastifyInstance, pedidoId: string, ordem: number, tipo: string, corpo: Buffer, tentativa = 1,
) {
  return app.inject({
    method: "PUT",
    url: `/api/worker/pedidos/${pedidoId}/midia/${ordem}?tentativa=${tentativa}`,
    headers: { ...WORKER, "content-type": tipo },
    payload: corpo,
  });
}

export const CONCLUSAO = { titulo: "Visita pediu o Wi-Fi?", legenda: "Legenda de teste.", post: { tema: "wifi" } };

export async function pecaPronta(app: FastifyInstance, chave = "Ter-1900"): Promise<{ pecaId: string; ocorrenciaId: string }> {
  await pool.query("UPDATE slot SET formato = 'carrossel' WHERE chave = $1", [chave]);
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave });
  const p = await pegar(app);
  if (p.pedido?.id !== pedidoId) throw new Error("pecaPronta: outro pedido na frente da fila");
  await subir(app, pedidoId, 1, "image/png", PNG);
  await subir(app, pedidoId, 2, "image/png", PNG);
  const r = await app.inject({
    method: "POST", url: `/api/worker/pedidos/${pedidoId}/concluir?tentativa=1`, headers: WORKER, payload: { ...CONCLUSAO, midias: 2 },
  });
  if (r.statusCode !== 200) throw new Error(`pecaPronta: concluir respondeu ${r.statusCode} ${r.body}`);
  return { pecaId: r.json().pecaId, ocorrenciaId };
}

// Peça de reel do Outra Conta (slot de reel no seed), pronta e programada.
export async function pecaDeReel(app: FastifyInstance, chave = "Qua-1900"): Promise<{ pecaId: string; ocorrenciaId: string }> {
  await pool.query("UPDATE slot SET formato = 'reel' WHERE chave = $1", [chave]);
  const { pedidoId, ocorrenciaId } = await pedidoPronto({ chave });
  const p = await pegar(app);
  if (p.pedido?.id !== pedidoId) throw new Error("pecaDeReel: outro pedido na frente da fila");
  await subir(app, pedidoId, 1, "video/mp4", MP4);
  const r = await app.inject({
    method: "POST", url: `/api/worker/pedidos/${pedidoId}/concluir?tentativa=1`, headers: WORKER, payload: { ...CONCLUSAO, midias: 1 },
  });
  if (r.statusCode !== 200) throw new Error(`pecaDeReel: concluir respondeu ${r.statusCode} ${r.body}`);
  return { pecaId: r.json().pecaId, ocorrenciaId };
}

// Põe o horário da ocorrência da peça `minutosAtras` no passado (a peça fica vencida para publicar).
// Com `base`, o horário sai dela (um Date do JS) e não de now(): o teste fixa o "agora" e não sofre com a deriva do relógio.
export async function vencer(pecaId: string, minutosAtras = 1, base?: Date): Promise<void> {
  await pool.query(
    `UPDATE ocorrencia o SET horario = $2::timestamptz - make_interval(mins => $3)
       FROM peca pc WHERE pc.ocorrencia_id = o.id AND pc.id = $1`,
    [pecaId, base ?? new Date(), minutosAtras],
  );
}

// Usuário extra para os testes de senha. `trocarSenha` simula a senha provisória.
export async function criarUsuarioDeTeste(login: string, senha: string, trocarSenha = false): Promise<string> {
  const r = await pool.query<{ id: string }>(
    "INSERT INTO usuario (login, nome, senha_hash, trocar_senha) VALUES ($1, $2, $3, $4) RETURNING id",
    [login, login, await hashSenha(senha), trocarSenha],
  );
  return r.rows[0]!.id;
}

// Faz login como `login` e devolve "nome=valor" do cookie.
export async function entrarComo(app: FastifyInstance, login: string, senha: string): Promise<string> {
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { login, senha } });
  if (r.statusCode !== 200) throw new Error(`login de ${login} falhou: ${r.statusCode}`);
  return String(r.headers["set-cookie"]).split(";")[0]!;
}
