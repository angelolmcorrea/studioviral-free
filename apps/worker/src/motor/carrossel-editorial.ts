import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ContextoMotor, Motor, ResultadoMotor } from "../loop/executor.js";
import type { PedidoWorker } from "../api/cliente.js";
import { prefixoArquivos } from "../lib/datas.js";
import type { OpcoesClaude, ResultadoClaude } from "./claude.js";
import { blocoConta, type BlocoConta } from "./bloco-conta.js";
import { blocoDesign } from "./design.js";
import { LIMITES, validarCarrossel, type PecaCarrossel } from "./carrossel-schema.js";
import { preencherSlide } from "./carrossel-html.js";
import { escolherImagens, type ImagemSlide } from "./carrossel-imagens.js";
import { ARQUIVOS_FONTES, cssFontFace, FONTES_PERMITIDAS, type Fonte } from "./fontes.js";
import { fundosRecentes, gravarEstadoFundos, lerEstadoFundos, registrarFundos } from "./fundos-usados.js";
import { baixarImagensCommons, type Buscador, type ImagemBaixada } from "./commons.js";
import { pilarAvulso } from "./pilar.js";
import type { ResultadoRender } from "./render-carrossel.js";
import * as R from "./regras.js";
import { LEGENDA_MAX, limparLegenda, preencherModelo } from "./texto.js";

// Motor `carrossel` (spec 2026-11-25, seção 5): a sessão escreve só o carrossel.json; o worker valida, escolhe as
// imagens, preenche os modelos de motor/carrossel/editorial, renderiza (renderizarCarrossel, com o QC dele) e
// entrega de 2 a 10 imagens com a legenda.
export interface DepsCarrosselEditorial {
  dadosMotor: string; // apps/worker/motor (carrossel/ e fontes/)
  saidaDir: string;
  agora: () => Date;
  claude: (o: OpcoesClaude) => Promise<ResultadoClaude>;
  buscarWeb?: Buscador; // busca de fotos no Wikimedia Commons; padrão: fetch
  renderCarrossel: (a: { postDir: string; entrega: string; prefixo: string; slug: string; signal: AbortSignal; ate: Date }) => Promise<ResultadoRender>;
  baixarAsset?: (contaId: string, assetId: string) => Promise<Buffer>;
}

const falha = (erro: string, definitivo = false): ResultadoMotor => ({ ok: false, erro, definitivo });
const IMAGENS_MIN = 4; // orçamento do Commons na peça
const IMAGEM_TIMEOUT_MS = 20_000;
const SESSAO_TOOLS = "Read,Write,Edit,Glob,Grep,WebSearch,WebFetch"; // nunca Bash
const SO_JSON_TOOLS = "Read,Write,Edit"; // correção e revisão: só o carrossel.json
const EXT_IMAGEM: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const ID_OK = /^[A-Za-z0-9-]{1,64}$/;
const COR_OK = /^#[0-9A-Fa-f]{6}$/;

// Cores e fontes padrão do modelo.
export const CORES_PADRAO = { fundo: "#171717", texto: "#F2F0EB", destaque: "#D9A441", destaque2: "#F2F0EB", neutro: "#929292" };
export const FONTES_PADRAO: { titulo: Fonte; corpo: Fonte } = { titulo: "Bebas Neue", corpo: "Montserrat" };

export const TEXTO_MODELOS = [
  `- \`capa\`: gancho em \`titulo\` (até ${LIMITES.titulo} caracteres, curto: vai em letra grande); sem \`texto\`. Foto de fundo.`,
  `- \`miolo\`: \`texto\` obrigatório (até ${LIMITES.texto}), \`titulo\` opcional. Uma ideia por slide, sem foto.`,
  `- \`lista\`: \`itens\` com 1 a 3 objetos \`{ "titulo", "texto" }\`; sem \`titulo\` do slide. Sem foto.`,
  `- \`impacto\`: \`texto\` obrigatório, uma frase forte; \`titulo\` opcional. Foto de fundo.`,
  `- \`final\`: \`titulo\` obrigatório (a chamada para ação), \`texto\` opcional. Foto de fundo.`,
  `Limites: título ${LIMITES.titulo} caracteres, texto ${LIMITES.texto}, título da peça ${LIMITES.pecaTitulo}, legenda ${LIMITES.legenda};`,
  `${LIMITES.minSlides} a ${LIMITES.maxSlides} slides; até 3 destaques por slide (cada um com até ${LIMITES.destaque} caracteres).`,
].join("\n");

export function slugDe(titulo: string): string {
  return titulo.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "") || "carrossel";
}

export function cssDaConta(bloco: BlocoConta, design: PedidoWorker["design"], perfil: PedidoWorker["perfil"]): { vars: string; fontes: Fonte[] } {
  const c = { ...CORES_PADRAO };
  if (design.cores === "conta" && bloco.cores) Object.assign(c, bloco.cores);
  else if (design.cores === "so_destaque" && bloco.destaque) c.destaque = bloco.destaque;
  for (const k of Object.keys(c) as (keyof typeof c)[]) if (!COR_OK.test(c[k])) c[k] = CORES_PADRAO[k];
  const fonte = (n: string | undefined, padrao: Fonte): Fonte =>
    n && (FONTES_PERMITIDAS as readonly string[]).includes(n) ? (n as Fonte) : padrao;
  const ident = perfil?.identidade ?? null;
  const conta = design.fontes === "conta" && ident !== null;
  const titulo = conta ? fonte(ident.fonteTitulo, FONTES_PADRAO.titulo) : FONTES_PADRAO.titulo;
  const corpo = conta ? fonte(ident.fonteCorpo, FONTES_PADRAO.corpo) : FONTES_PADRAO.corpo;
  const vars = `--fundo:${c.fundo};--texto:${c.texto};--destaque:${c.destaque};--destaque2:${c.destaque2};--neutro:${c.neutro};` +
    `--fonte-titulo:"${titulo}";--fonte-corpo:"${corpo}";`;
  return { vars, fontes: titulo === corpo ? [titulo] : [titulo, corpo] };
}

// Créditos do Commons no fim; corta a legenda, nunca o crédito.
export function montarLegenda(bruta: string, creditos: string[]): string {
  const legenda = limparLegenda(bruta);
  if (!legenda) return ""; // só notas internas: sem texto, os créditos sozinhos não fazem legenda
  if (!creditos.length) return legenda.slice(0, LEGENDA_MAX).trim();
  const bloco = `\n\nImagens: ${creditos.join("; ")}`;
  const cabe = Math.max(0, LEGENDA_MAX - bloco.length);
  const corpo = legenda.length > cabe ? legenda.slice(0, Math.max(0, cabe - 1)).trimEnd() + "…" : legenda;
  return (corpo + bloco).slice(-LEGENDA_MAX).trim();
}

async function lerPeca(arq: string): Promise<{ ok: true; peca: PecaCarrossel } | { ok: false; erros: string[] }> {
  let bruto: string;
  try {
    bruto = await readFile(arq, "utf8");
  } catch {
    return { ok: false, erros: ["o carrossel.json não foi gravado"] };
  }
  let json: unknown;
  try {
    json = JSON.parse(bruto.replace(/^﻿/, ""));
  } catch (e) {
    return { ok: false, erros: [`o carrossel.json não é JSON válido: ${(e as Error).message.slice(0, 200)}`] };
  }
  return validarCarrossel(json);
}

export function criarMotorCarrosselEditorial(d: DepsCarrosselEditorial): Motor {
  const prompts = path.join(d.dadosMotor, "carrossel", "prompts");
  const modelosDir = path.join(d.dadosMotor, "carrossel", "editorial");
  const fontesDir = path.join(d.dadosMotor, "fontes");
  const escreverPrompt = async (modelo: string, vars: Record<string, string>, destino: string) => {
    await writeFile(destino, preencherModelo(await readFile(path.join(prompts, modelo), "utf8"), vars), "utf8");
    return destino;
  };

  return {
    async gerar(p: PedidoWorker, ctx: ContextoMotor): Promise<ResultadoMotor> {
      if (!p.design) return falha("API sem design: atualize a API antes do worker", true);
      if (p.slot.formato !== "carrossel") return falha(`design carrossel com formato ${p.slot.formato}`, true);
      if (p.design.aviso) ctx.log(`AVISO do design: ${p.design.aviso}`);
      ctx.log(`design: ${p.design.nome} (carrossel)`);
      const ensaio = p.conta.modo === "ensaio";
      const horario = new Date(p.ocorrencia.horario);
      const fimAte = new Date(horario.getTime() - (ensaio ? 0 : R.FOLGA_PUBLICAR_MIN) * 60_000);
      const restam = () => (fimAte.getTime() - d.agora().getTime()) / 60_000;
      if (restam() < R.TRABALHO_MIN_MIN) {
        return falha(`sem tempo para gerar: faltam ${Math.floor(restam())} min até o limite (mínimo ${R.TRABALHO_MIN_MIN})`, true);
      }
      const tema = p.briefing ? pilarAvulso(p.briefing, p.conta.nome) : p.slot.pilar.replaceAll("{", "(").replaceAll("}", ")");
      if (p.briefing) ctx.log(`peça avulsa: ${p.briefing.slice(0, 80)}`);

      const prefixo = prefixoArquivos(horario);
      const postDir = path.join(d.saidaDir, "pecas", `${prefixo}_${p.conta.id}_${p.slot.chave}_${p.id.slice(0, 8)}_t${p.tentativa}`);
      await rm(postDir, { recursive: true, force: true });
      await mkdir(path.join(postDir, "carrossel"), { recursive: true });
      ctx.log(`pasta: ${postDir}`);

      // Perfil: documentos em postDir/conta/, fundos e logo baixados pelo worker.
      const bloco = blocoConta(p.perfil, p.design);
      if (bloco.aviso) ctx.log(`AVISO: ${bloco.aviso}`);
      if (bloco.documentos.length) {
        await mkdir(path.join(postDir, "conta"), { recursive: true });
        for (const doc of bloco.documentos) await writeFile(path.join(postDir, "conta", doc.arquivo), doc.conteudo, "utf8");
      }
      const baixar = async (a: { id: string; mime: string }, destino: string): Promise<boolean> => {
        if (!d.baixarAsset || !ID_OK.test(a.id)) return false;
        try {
          await mkdir(path.dirname(destino), { recursive: true });
          await writeFile(destino, await d.baixarAsset(p.conta.id, a.id));
          return true;
        } catch (e) {
          ctx.log(`AVISO: não baixei o asset ${a.id} (${(e as Error).message})`);
          return false;
        }
      };
      const fundosConta: Array<{ id: string; arquivo: string }> = [];
      for (const a of p.perfil?.assets ?? []) {
        const ext = EXT_IMAGEM[a.mime];
        if (a.tipo !== "fundo" || !ext) continue;
        const rel = `fundos/${a.id}.${ext}`;
        if (await baixar(a, path.join(postDir, rel))) fundosConta.push({ id: a.id, arquivo: rel });
      }
      let logoUrl: string | null = null;
      const logo = p.perfil?.assets.find((a) => a.tipo === "logo" && EXT_IMAGEM[a.mime]);
      if (logo && (await baixar(logo, path.join(postDir, `conta-logo.${EXT_IMAGEM[logo.mime]}`)))) logoUrl = `../conta-logo.${EXT_IMAGEM[logo.mime]}`;
      const recentes = fundosRecentes({ usos: (await lerEstadoFundos(d.saidaDir, p.conta.id)).usos.filter((u) => u.pedido !== p.id) }, d.agora());

      const css = cssDaConta(bloco, p.design, p.perfil);
      await mkdir(path.join(postDir, "fontes"), { recursive: true });
      for (const n of css.fontes) for (const f of ARQUIVOS_FONTES[n]) await copyFile(path.join(fontesDir, f.arquivo), path.join(postDir, "fontes", f.arquivo));
      const fontFace = cssFontFace(fontesDir, { urlBase: "../fontes", nomes: css.fontes });

      const saida = path.join(postDir, "carrossel.json");
      // ---- etapa 1: conteúdo (só o carrossel.json)
      const c = await d.claude({
        promptArq: await escreverPrompt("etapa1-editorial.md", {
          CONTA: bloco.texto || "(conta sem perfil)", DESIGN: blocoDesign(p.design.instrucoesMd), TEMA: tema, MODELOS: TEXTO_MODELOS, SAIDA: saida,
        }, path.join(postDir, "_prompt-etapa1.md")),
        ...R.MODELOS.conteudo,
        tools: SESSAO_TOOLS,
        addDirs: [],
        workDir: postDir,
        nome: "etapa1",
        signal: ctx.signal,
        timeoutMs: Math.max(5, Math.min(R.CONTEUDO_MAX_MIN, restam() - R.RESERVA_RENDER_MIN)) * 60_000,
        ate: ensaio ? null : new Date(fimAte.getTime() - R.RESERVA_RENDER_MIN * 60_000),
      });
      if (!c.ok) return falha(`etapa 1 (conteúdo): ${c.motivo}${c.limite ? " (limite de uso do Claude)" : ""}`, c.limite && (ensaio || c.resetDesconhecido === true));
      let lido = await lerPeca(saida);
      if (!lido.ok && restam() >= R.CORRECAO_MIN_MIN + R.RESERVA_RENDER_MIN) {
        ctx.log(`carrossel.json recusado, 1 rodada de correção: ${lido.erros.join("; ").slice(0, 300)}`);
        const cr = await d.claude({
          promptArq: await escreverPrompt("correcao-editorial.md", {
            SAIDA: saida, ERROS: lido.erros.map((e) => `- ${e.replaceAll("{{", "{ {").replaceAll("}}", "} }")}`).join("\n"), MODELOS: TEXTO_MODELOS,
          }, path.join(postDir, "_prompt-correcao.md")),
          ...R.MODELOS.conteudo,
          tools: SO_JSON_TOOLS,
          addDirs: [],
          workDir: postDir,
          nome: "correcao",
          signal: ctx.signal,
          timeoutMs: R.CORRECAO_MAX_MIN * 60_000,
          ate: null,
        });
        ctx.log(`correção: ok=${cr.ok}`);
        lido = await lerPeca(saida);
      }
      if (!lido.ok) return falha(`etapa 1: carrossel.json inválido: ${lido.erros.join("; ").slice(0, 500)}`);
      let peca = lido.peca;
      const slug = slugDe(peca.titulo);
      ctx.log(`título: ${peca.titulo} | slides: ${peca.slides.length}`);

      // ---- imagens: fundos da conta; sem eles, fotos do Wikimedia Commons (cache por termos na peça)
      const fimImagens = d.agora().getTime() + IMAGENS_MIN * 60_000;
      const cacheBusca = new Map<string, ImagemBaixada[]>();
      const buscar = async (i: number, termos: string[]): Promise<ImagemBaixada[]> => {
        const chave = JSON.stringify(termos);
        const ja = cacheBusca.get(chave);
        if (ja) return ja;
        const lista = await baixarImagensCommons({
          buscar: d.buscarWeb, imagensDir: path.join(postDir, "imagens"), slide: i, termos, signal: ctx.signal, timeoutMs: IMAGEM_TIMEOUT_MS,
          restanteMs: () => fimImagens - d.agora().getTime(),
        });
        cacheBusca.set(chave, lista);
        return lista;
      };

      // Escolhe as imagens e escreve postDir/carrossel/NN-modelo.html para a peça dada.
      const montar = async (pc: PecaCarrossel): Promise<{ porSlide: Map<number, ImagemSlide>; creditos: string[] }> => {
        await mkdir(path.join(postDir, "imagens"), { recursive: true });
        const img = await escolherImagens({ slides: pc.slides, fundosConta, recentes, buscar });
        const dir = path.join(postDir, "carrossel");
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
        const total = pc.slides.length;
        const arroba = p.conta.handle.startsWith("@") ? p.conta.handle : `@${p.conta.handle}`;
        for (let i = 0; i < total; i++) {
          const s = pc.slides[i]!;
          const modelo = await readFile(path.join(modelosDir, `${s.modelo}.html`), "utf8");
          const im = img.porSlide.get(i);
          const html = preencherSlide(modelo, {
            conta: { nome: p.conta.nome, arroba, assinatura: p.perfil?.ficha?.assinatura ?? "" },
            num: i + 1, total, slide: s, fundoUrl: im ? `../${im.arquivo}` : null, logoUrl, css: { vars: css.vars, fontFace },
          });
          await writeFile(path.join(dir, `${String(i + 1).padStart(2, "0")}-${s.modelo}.html`), html, "utf8");
        }
        return img;
      };

      // ---- render + revisão (1 rodada; a revisão só edita o carrossel.json)
      const renderMin = R.RENDER_MIN;
      const entregaDe = (rodada: number) => path.join(postDir, rodada === 1 ? "entrega" : "entrega-r2");
      const renderizar = async (rodada: number, pc: PecaCarrossel) => {
        const img = await montar(pc);
        const destino = entregaDe(rodada);
        await rm(destino, { recursive: true, force: true });
        await mkdir(destino, { recursive: true });
        const res = await d.renderCarrossel({ postDir, entrega: destino, prefixo, slug, signal: ctx.signal, ate: fimAte });
        ctx.log(`render rodada ${rodada}: ok=${res.ok} ${res.motivo}`);
        return { res, img };
      };

      if (restam() <= 0) return falha("etapa 2: estourou o prazo no render");
      const r1 = await renderizar(1, peca);
      let final = r1;
      let entrega = entregaDe(1);
      if (restam() < R.REVISAO_MIN_MIN + renderMin) {
        ctx.log("sem tempo para a revisão visual");
      } else {
        const json1 = await readFile(saida, "utf8");
        const restaurar = async () => {
          const revisado = await readFile(saida, "utf8").catch(() => null);
          if (revisado !== null && revisado !== json1) await writeFile(path.join(postDir, "carrossel.revisado-descartado.json"), revisado, "utf8");
          await writeFile(saida, json1, "utf8");
        };
        const imagens = r1.res.imagens.map((i) => `\`${i}\``).join(", ");
        const rv = await d.claude({
          promptArq: await escreverPrompt("revisao-editorial.md", {
            SAIDA: saida, IMAGENS: imagens || "(nenhuma: o render não gerou imagem)", MODELOS: TEXTO_MODELOS,
            RESULTADO: r1.res.ok ? "passou" : `REPROVOU: ${r1.res.motivo.replaceAll("{{", "{ {")}`,
          }, path.join(postDir, "_prompt-revisao.md")),
          ...R.MODELOS.revisao,
          tools: SO_JSON_TOOLS,
          addDirs: [],
          workDir: postDir,
          nome: "revisao",
          signal: ctx.signal,
          timeoutMs: Math.max(5, Math.min(R.REVISAO_MAX_MIN, restam() - renderMin)) * 60_000,
          ate: null,
        });
        const ajustou = rv.ok && /AJUSTOU/.test(rv.saida);
        ctx.log(`revisão: ok=${rv.ok} ajustou=${ajustou}`);
        if (!rv.ok) await restaurar();
        if (rv.ok && (ajustou || !r1.res.ok)) {
          const relido = await lerPeca(saida);
          if (!relido.ok) {
            ctx.log(`revisão deixou o carrossel.json inválido (${relido.erros.join("; ").slice(0, 200)}); vale a 1ª rodada`);
            await restaurar();
          } else if (restam() < renderMin) {
            ctx.log(`sem tempo para a 2ª rodada do render (faltam ${Math.floor(restam())} min, mínimo ${renderMin})`);
            await restaurar();
          } else {
            const r2 = await renderizar(2, relido.peca);
            if (r2.res.ok) {
              final = r2;
              entrega = entregaDe(2);
              peca = relido.peca;
            } else if (r1.res.ok) {
              ctx.log(`a 2ª rodada falhou (${r2.res.motivo}); vale a 1ª rodada inteira`);
              await restaurar();
            } else {
              final = r2;
            }
          }
        }
      }
      if (!final.res.ok) return falha(`etapa 2 (render/QC): ${final.res.motivo || "sem resultado"}`);
      if (restam() < 0) return falha("etapa 2: o render terminou depois do prazo");

      const legenda = montarLegenda(peca.legenda, final.img.creditos);
      if (!legenda) return falha("legenda vazia depois de tirar as notas internas");
      const arquivos = (await readdir(entrega)).sort().map((n) => path.join(entrega, n));
      if (arquivos.length < 2 || arquivos.length > 10) return falha(`carrossel com ${arquivos.length} imagens (a API aceita de 2 a 10)`);
      const usados = [...final.img.porSlide.values()].map((i) => i.fundoId).filter((x): x is string => x !== null);
      if (usados.length) {
        const est = await lerEstadoFundos(d.saidaDir, p.conta.id);
        await gravarEstadoFundos(d.saidaDir, p.conta.id, registrarFundos(est, [...new Set(usados)], d.agora(), p.id))
          .catch((e: unknown) => ctx.log(`AVISO: estado de fundos não gravou: ${(e as Error).message}`));
      }
      return {
        ok: true,
        titulo: peca.titulo.trim().slice(0, 200),
        legenda,
        post: { tema: peca.titulo, slug, design: "carrossel-editorial", carrossel: peca, creditos: final.img.creditos },
        arquivos,
      };
    },
  };
}
