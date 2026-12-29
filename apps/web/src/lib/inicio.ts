import { DIAS_CURTOS, DIAS_LONGOS, diaDaSemana, diaSP, horaSP, somarDias } from "./datas.js";
import type { Conta, Dia, Evento, ItemCronograma, Metrica, PostComNumeros, Resumo, Sistema } from "./tipos.js";

// Espelha apps/api/src/relogio/regras.ts: o pedido de geração nasce em T-3h; a conta em ensaio, em T-2h.
export const GERAR_ANTES_MIN = 180;
export const GERAR_ANTES_ENSAIO_MIN = 120;

// Critério único de "worker online" do Início (WorkerPC e chat): sem sinal do servidor conta como não online.
export const workerOnline = (sistema: Pick<Sistema, "worker"> | null): boolean => sistema?.worker.online ?? false;

// Rótulo do estado do worker: "Desativado" (parado de propósito pela bandeja do PC) não se confunde com queda.
export const rotuloWorker = (sistema: Pick<Sistema, "worker"> | null): "Online" | "Desativado" | "Offline" =>
  workerOnline(sistema) ? "Online" : sistema?.worker.desativado ? "Desativado" : "Offline";

// O worker é dado como offline só quando o servidor respondeu e diz que não está online (sem resposta, não afirma nada).
export const workerOffline = (sistema: Pick<Sistema, "worker"> | null): boolean => sistema !== null && !workerOnline(sistema);

// "Bom dia" até 11:59, "Boa tarde" até 17:59, "Boa noite" depois (hora de São Paulo).
export function saudacao(agora: Date): string {
  const h = Number(horaSP(agora).slice(0, 2));
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

// Mesmo recorte do resumo da API: hoje fica fora, o período são os `dias` dias anteriores.
export function periodoDe(hoje: string, dias: number): { de: string; ate: string } {
  return { de: somarDias(hoje, -dias), ate: somarDias(hoje, -1) };
}

const comAlcance = (dias: Dia[]): (Dia & { alcance: number })[] => dias.filter((d): d is Dia & { alcance: number } => d.alcance !== null);

export function mediaPorDia(dias: Dia[]): number | null {
  const l = comAlcance(dias);
  if (l.length === 0) return null;
  return Math.round(l.reduce((s, d) => s + d.alcance, 0) / l.length);
}

// Quantos dias do período têm alcance medido.
export function diasComAlcance(dias: Dia[]): number {
  return comAlcance(dias).length;
}

export function melhorDia(dias: Dia[]): number | null {
  const l = comAlcance(dias);
  return l.length === 0 ? null : Math.max(...l.map((d) => d.alcance));
}

// Parcela do alcance que veio de quem não segue a conta, só nos dias em que os dois números existem.
// Devolve inteiro de 0 a 100, ou null sem dado (ou com alcance somado zero).
export function percNaoSeguidores(dias: Dia[]): number | null {
  let nao = 0;
  let total = 0;
  let n = 0;
  for (const d of dias) {
    if (d.alcance === null || d.alcanceNaoSeguidores === null) continue;
    nao += d.alcanceNaoSeguidores;
    total += d.alcance;
    n++;
  }
  return n === 0 || total === 0 ? null : Math.round((nao / total) * 100);
}

// "+12%" / "-5%" / "0%"; null quando não há variação válida.
export function textoVariacao(v: number | null): string | null {
  if (v === null) return null;
  const p = Math.round(v * 100);
  return `${p > 0 ? "+" : ""}${p}%`;
}

export interface EngajamentoResumo { salvos: number | null; envios: number | null; interacoes: number | null; posts: number }

const diaDoPost = (p: PostComNumeros): string => diaSP(new Date(p.publicadoEm));
// Soma só o que foi medido; sem nenhum valor medido devolve null (post ainda não coletado não é zero).
const soma = (xs: (number | null)[]): number | null => (xs.every((x) => x === null) ? null : xs.reduce<number>((s, x) => s + (x ?? 0), 0));

// Soma dos posts publicados de `de` a `ate` (dias de SP). `null` em um campo conta como ausente (0 na soma);
// devolve null quando nenhum post cai no período.
export function resumoEngajamento(posts: PostComNumeros[], de: string, ate: string): EngajamentoResumo | null {
  const l = posts.filter((p) => {
    const d = diaDoPost(p);
    return d >= de && d <= ate;
  });
  if (l.length === 0) return null;
  return {
    salvos: soma(l.map((p) => p.salvos)),
    envios: soma(l.map((p) => p.compartilhamentos)),
    interacoes: soma(l.flatMap((p) => [p.curtidas, p.comentarios, p.salvos, p.compartilhamentos])),
    posts: l.length,
  };
}

export function ultimoPost(posts: PostComNumeros[]): PostComNumeros | null {
  let melhor: PostComNumeros | null = null;
  for (const p of posts) if (!melhor || Date.parse(p.publicadoEm) > Date.parse(melhor.publicadoEm)) melhor = p;
  return melhor;
}

// A conta só gera peças se está ativa e não desligada.
export const contaGera = (c: Pick<Conta, "ativa" | "modo">): boolean => c.ativa && c.modo !== "desligado";

// Instante em que o pedido de geração nasce para um horário de publicação.
export function geraAs(horarioIso: string, conta: Pick<Conta, "modo">): Date {
  const min = conta.modo === "ensaio" ? GERAR_ANTES_ENSAIO_MIN : GERAR_ANTES_MIN;
  return new Date(Date.parse(horarioIso) - min * 60_000);
}

// Próxima geração: o primeiro item vago (sem peça) da conta cujo pedido ainda não nasceu.
export function proximaGeracao(itens: ItemCronograma[], conta: Pick<Conta, "id" | "modo" | "ativa">, agora: Date): Date | null {
  if (!contaGera(conta)) return null;
  let melhor: Date | null = null;
  for (const i of itens) {
    if (i.conta.id !== conta.id || i.pecaId !== null || i.estado !== "vaga") continue;
    const g = geraAs(i.horario, conta);
    if (g.getTime() <= agora.getTime()) continue;
    if (!melhor || g.getTime() < melhor.getTime()) melhor = g;
  }
  return melhor;
}

// "segunda, 05:00", ou "hoje, 05:00" / "amanhã, 05:00".
export function rotuloGeracao(g: Date, agora: Date): string {
  const dia = diaSP(g);
  const hoje = diaSP(agora);
  const nome = dia === hoje ? "hoje" : dia === somarDias(hoje, 1) ? "amanhã" : DIAS_LONGOS[diaDaSemana(dia)]!;
  return `${nome}, ${horaSP(g)}`;
}

// Quantos eventos o Sistema devolve (os mais recentes, de todos os níveis).
export const LIMITE_EVENTOS = 100;

// Falhas (eventos de erro) das últimas 24 h da conta (ou sem conta). A lista é cortada em `LIMITE_EVENTOS`: se veio cheia e o evento
// mais antigo é posterior ao corte de 24 h, não dá para afirmar "nada falhou" (devolve null); com falha confirmada devolve a contagem.
export function falhas24h(eventos: Evento[], contaId: string, agora: Date): number | null {
  const corte = agora.getTime() - 24 * 3_600_000;
  const n = eventos.filter((e) => e.nivel === "erro" && Date.parse(e.em) >= corte && (e.contaId === null || e.contaId === contaId)).length;
  if (n > 0) return n;
  const maisAntigo = eventos.reduce((m, e) => Math.min(m, Date.parse(e.em)), Infinity);
  return eventos.length >= LIMITE_EVENTOS && maisAntigo > corte ? null : 0;
}

export function subtituloInicio(falhas: number | null, geracao: string | null): string {
  const partes: string[] = [];
  if (falhas !== null) partes.push(falhas === 0 ? "Nada falhou nas últimas 24 h." : `${falhas} ${falhas === 1 ? "falha" : "falhas"} nas últimas 24 h.`);
  if (geracao) partes.push(`Próxima geração: ${geracao}.`);
  return partes.join(" ");
}

const MIN_DIA = 86_400_000;

export const ROTULO_FORMATO: Record<ItemCronograma["slot"]["formato"], string> = { reel: "Reel", carrossel: "Carrossel" };

// Os próximos `n` itens a publicar: de agora em diante, sem os pulados, na ordem do horário.
export function proximosPosts(itens: ItemCronograma[], agora: Date, n = 4): ItemCronograma[] {
  return itens
    .filter((i) => Date.parse(i.horario) >= agora.getTime() && i.estado !== "pulada")
    .sort((a, b) => Date.parse(a.horario) - Date.parse(b.horario))
    .slice(0, n);
}

// Semana de `hoje` (domingo a sábado): quantas postagens previstas já têm peça pronta.
// Vetada e pulada saem da conta (ninguém espera peça delas); falhou e perdida contam como não prontas.
export function pecasDaSemana(itens: ItemCronograma[], hoje: string): { prontas: number; total: number } {
  const domingo = somarDias(hoje, -diaDaSemana(hoje)), sabado = somarDias(domingo, 6);
  const semana = itens.filter((i) => {
    const d = diaSP(new Date(i.horario));
    return d >= domingo && d <= sabado && i.estado !== "vetada" && i.estado !== "pulada";
  });
  const pronta = new Set<ItemCronograma["estado"]>(["ensaio", "programada", "publicando", "publicada"]);
  return { prontas: semana.filter((i) => pronta.has(i.estado)).length, total: semana.length };
}

// Peças já geradas (com `pecaId`) até hoje, da mais recente para a mais antiga.
export function ultimasPecas(itens: ItemCronograma[], hoje: string, n = 4): ItemCronograma[] {
  return itens
    .filter((i) => i.pecaId !== null && diaSP(new Date(i.horario)) <= hoje)
    .sort((a, b) => Date.parse(b.horario) - Date.parse(a.horario))
    .slice(0, n);
}

// A legenda já abre com "Reel · " ou "Carrossel · ": tira o prefixo para o formato não aparecer duas vezes.
export function legendaSemFormato(legenda: string): string {
  return legenda.replace(/^\s*(reel|carrossel|carousel)\s*[·\-–:|]\s*/i, "").trim();
}

// Dias inteiros até o token vencer (negativo = vencido); null sem validade conhecida ou fora do estado "ok".
export function diasParaTokenVencer(conta: Pick<Conta, "tokenEstado" | "tokenExpiraEm">, agora: Date): number | null {
  if (conta.tokenEstado !== "ok" || !conta.tokenExpiraEm) return null;
  return Math.floor((Date.parse(conta.tokenExpiraEm) - agora.getTime()) / MIN_DIA);
}

export type AlvoAtencao = { tipo: "peca"; id: string } | { tipo: "cronograma"; dia: string } | { tipo: "contas" } | { tipo: "sistema" };
export interface ItemAtencao { id: string; nivel: "erro" | "aviso"; titulo: string; texto: string; alvo: AlvoAtencao | null }

const diaMes = (iso: string): string => {
  const d = diaSP(new Date(iso));
  return `${DIAS_CURTOS[diaDaSemana(d)]} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

// O que merece o olhar agora. Vaga perdida só entra se for das últimas 24 h (as antigas já são história);
// o resto (falha, conferir à mão) fica até alguém resolver. Erros antes de avisos.
export function itensDeAtencao(
  itens: ItemCronograma[],
  conta: Pick<Conta, "handle" | "tokenEstado" | "tokenExpiraEm">,
  sistema: Pick<Sistema, "worker" | "relogio"> | null,
  agora: Date,
): ItemAtencao[] {
  const out: ItemAtencao[] = [];
  const corte = agora.getTime() - MIN_DIA;
  for (const i of [...itens].sort((a, b) => Date.parse(b.horario) - Date.parse(a.horario))) {
    const alvo: AlvoAtencao = i.pecaId ? { tipo: "peca", id: i.pecaId } : { tipo: "cronograma", dia: diaSP(new Date(i.horario)) };
    const quando = diaMes(i.horario);
    if (i.estado === "falhou") {
      out.push({
        id: i.id, nivel: "erro", alvo,
        titulo: i.pecaId ? `Peça de ${quando} falhou.` : `Geração de ${quando} falhou.`,
        texto: i.erro?.trim() || "Sem detalhe do erro.",
      });
    } else if (i.conferirAMao) {
      out.push({ id: i.id, nivel: "aviso", alvo, titulo: `Peça de ${quando} pede conferência à mão.`, texto: i.titulo ?? i.slot.pilar });
    } else if (i.estado === "perdida" && Date.parse(i.horario) >= corte && Date.parse(i.horario) <= agora.getTime()) {
      out.push({ id: i.id, nivel: "erro", alvo, titulo: `Vaga de ${quando} perdida.`, texto: "O horário passou sem peça publicada." });
    }
  }
  const dias = diasParaTokenVencer(conta, agora);
  if (conta.tokenEstado === "ausente") {
    out.push({ id: "token", nivel: "aviso", alvo: { tipo: "contas" }, titulo: `Sem token em @${conta.handle}.`, texto: "Importe em Contas." });
  } else if (conta.tokenEstado === "ok" && !conta.tokenExpiraEm) {
    out.push({ id: "token", nivel: "aviso", alvo: { tipo: "contas" }, titulo: `Token de @${conta.handle} sem validade conhecida.`, texto: "Confira em Contas." });
  } else if (conta.tokenEstado === "invalido") {
    out.push({ id: "token", nivel: "erro", alvo: { tipo: "contas" }, titulo: `Token de @${conta.handle} inválido.`, texto: "A conta não publica nem coleta números até renovar." });
  } else if (dias !== null && dias < 0) {
    out.push({ id: "token", nivel: "erro", alvo: { tipo: "contas" }, titulo: `Token de @${conta.handle} venceu.`, texto: "Renove em Contas." });
  } else if (dias !== null && dias < 14) {
    out.push({ id: "token", nivel: "aviso", alvo: { tipo: "contas" }, titulo: dias === 0 ? `Token de @${conta.handle} vence hoje.` : `Token de @${conta.handle} vence em ${dias} ${dias === 1 ? "dia" : "dias"}.`, texto: "Renove em Contas." });
  }
  if (sistema && !sistema.worker.online) out.push({ id: "worker", nivel: "erro", alvo: { tipo: "sistema" }, titulo: "Worker do PC offline.", texto: "Nada é gerado até ele voltar." });
  if (sistema && !sistema.relogio.online) out.push({ id: "relogio", nivel: "erro", alvo: { tipo: "sistema" }, titulo: "Relógio da API parado.", texto: "Nada é criado nem publicado." });
  else if (sistema?.relogio.falhando) out.push({ id: "relogio-erro", nivel: "aviso", alvo: { tipo: "sistema" }, titulo: "Relógio com erro.", texto: sistema.relogio.ultimoErro ?? "Sem detalhe." });
  return [...out.filter((x) => x.nivel === "erro"), ...out.filter((x) => x.nivel === "aviso")];
}

// Seguidores do período, só do diário: o valor e o dia do último dia com dado, e a variação contra o total antes do período.
// Sem nenhum dia com seguidores devolve null; sem o total anterior, a variação é null (nada de "+N" inventado).
export function seguidoresDoPeriodo(diario: Dia[], antes: number | null): { atual: number; dia: string; delta: number | null } | null {
  let ult: Dia | null = null;
  for (const d of diario) if (d.seguidores !== null && (!ult || d.dia > ult.dia)) ult = d;
  if (!ult || ult.seguidores === null) return null;
  return { atual: ult.seguidores, dia: ult.dia, delta: antes === null ? null : ult.seguidores - antes };
}
