import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { aguardando, ESPERA_MAX_MS, intervaloConsultaMs, resumoDoPedido, turnoFalhou } from "../lib/chat";
import { dataLonga } from "../lib/datas";
import { Link } from "../lib/navegacao";
import { hrefDe } from "../lib/rotas";
import type { Conta, ConversaChat, MensagemChat } from "../lib/tipos";
import { IconeRedondo } from "./Icone";
import { Botao, CAMPO, Cartao, Erro, mensagemDe } from "./ui";

const SUGESTOES = ["Quero um carrossel com 5 dicas para o meu público", "Preciso de um carrossel para amanhã às 18h"];

export function ChatPedido({ conta, diaInicial, agenteOffline, className = "" }: { conta: Conta; diaInicial: string | null; agenteOffline: boolean; className?: string }) {
  const [conversa, setConversa] = useState<ConversaChat | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [texto, setTexto] = useState(diaInicial ? `Quero agendar uma postagem para ${dataLonga(diaInicial)}.` : "");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [desistiu, setDesistiu] = useState(false);
  const [criados, setCriados] = useState<Record<number, string>>({}); // id da mensagem -> texto de sucesso
  const [criando, setCriando] = useState<number | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  const idAtual = useRef<string | null>(null); // id da conversa em tela: releitura em voo de outra conversa é ignorada
  const mensagens: MensagemChat[] = conversa?.mensagens ?? [];
  const esperando = aguardando(mensagens);
  const falhou = turnoFalhou(mensagens);

  // Conversa aberta desta conta (a conta troca o componente inteiro: o Início tem key por conta).
  useEffect(() => {
    let vivo = true;
    api.conversaAtual(conta.id).then(
      (c) => { if (vivo) { idAtual.current = c?.id ?? null; setConversa(c); setCarregando(false); } },
      (e: unknown) => { if (vivo) { setErro(mensagemDe(e)); setCarregando(false); } },
    );
    return () => { vivo = false; };
  }, [conta.id]);

  // Enquanto o agente deve uma resposta, consulta (2 s, 2 s, 3 s, 3 s, 5 s...). Passado ESPERA_MAX_MS mostra o aviso de offline,
  // mas segue consultando (a cada 5 s): se o worker voltar, a resposta aparece e o aviso some.
  const idConversa = conversa?.id ?? null;
  useEffect(() => {
    if (!esperando || !idConversa) {
      setDesistiu(false); // a resposta chegou (ou a conversa acabou): o aviso de offline some
      return;
    }
    setDesistiu(false);
    let vivo = true;
    let n = 0;
    const inicio = Date.now();
    let t: ReturnType<typeof setTimeout>;
    const volta = () => {
      t = setTimeout(async () => {
        if (!vivo) return;
        if (Date.now() - inicio > ESPERA_MAX_MS) setDesistiu(true);
        try {
          const c = await api.conversa(idConversa);
          if (vivo && idAtual.current === c.id) setConversa(c);
        } catch {
          // falha de rede numa consulta: tenta de novo na próxima volta
        }
        n++;
        if (vivo) volta();
      }, intervaloConsultaMs(n));
    };
    volta();
    return () => { vivo = false; clearTimeout(t); };
  }, [esperando, idConversa]);

  useEffect(() => { fim.current?.scrollIntoView({ block: "nearest" }); }, [mensagens.length, esperando]);

  const enviar = useCallback(async (t: string) => {
    const corpo = t.trim();
    if (!corpo || enviando || esperando) return;
    setEnviando(true);
    setErro(null);
    try {
      const c = conversa ?? (await api.abrirConversa(conta.id));
      idAtual.current = c.id;
      await api.enviarMensagem(c.id, corpo);
      setTexto("");
      try {
        const lida = await api.conversa(c.id);
        if (idAtual.current === c.id) setConversa(lida);
      } catch {
        // A mensagem foi enviada; só a releitura falhou. Mostra a mensagem como pendente para a consulta
        // começar e a pessoa não reenviar.
        if (idAtual.current === c.id) {
          const local: MensagemChat = { id: -Date.now(), papel: "usuario", texto: corpo, turno: "pendente", pedidoPronto: null, criadaEm: new Date().toISOString() };
          setConversa({ ...c, mensagens: [...c.mensagens, local] });
        }
      }
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setEnviando(false);
    }
  }, [conversa, conta.id, enviando, esperando]);

  const nova = async () => {
    if (!conversa || enviando) return;
    try {
      await api.encerrarConversa(conversa.id);
      idAtual.current = null;
      setConversa(null);
      setCriados({});
      setTexto("");
      setDesistiu(false);
      setErro(null);
    } catch (e) {
      setErro(mensagemDe(e));
    }
  };

  const confirmar = async (m: MensagemChat) => {
    if (!conversa || !m.pedidoPronto || criando !== null) return;
    setCriando(m.id);
    setErro(null);
    try {
      // Chave por mensagem do agente: confirmar duas vezes devolve a mesma peça (a API responde "repetido").
      const r = await api.criarAvulso({
        contaId: conta.id, formato: m.pedidoPronto.formato, horario: m.pedidoPronto.horario,
        briefing: m.pedidoPronto.tema, chave: `chat-${conversa.id}-${m.id}`,
      });
      setCriados((c) => ({ ...c, [m.id]: r.repetido ? "Esse pedido já tinha sido criado." : "Pedido criado. A peça aparece no Cronograma." }));
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setCriando(null);
    }
  };

  const offline = desistiu || (falhou && !esperando);

  return (
    <Cartao
      titulo={<span className="flex items-center gap-2.5 text-[14.5px]"><IconeRedondo nome="message-square" />Pedir uma postagem</span>}
      acao={conversa ? <button type="button" disabled={enviando} onClick={() => void nova()} className="min-h-11 rounded-full border border-borda px-3 text-sm font-semibold text-tinta hover:border-suave disabled:cursor-not-allowed disabled:opacity-50">Nova conversa</button> : undefined}
      vidro
      className={`flex flex-col rounded-[26px]! p-[18px]! ${className}`}
    >
      <div data-testid="chat-pedido" className="flex flex-1 flex-col justify-between gap-3">
        {agenteOffline && (
          <p className="m-0 rounded-xl bg-feriado px-3 py-2 text-sm text-apoio">
            O worker do PC está offline: o agente só responde quando ele voltar. Use o <Link href={hrefDe({ tela: "cronograma", mes: null }, conta.id)} className="font-semibold text-tinta underline">Cronograma</Link> para agendar direto.
          </p>
        )}
        <div role="log" aria-live="polite" aria-label="Conversa com o agente" className="flex max-h-[360px] min-h-[120px] flex-col gap-2 overflow-y-auto">
          {carregando && <p className="m-0 text-sm text-suave">Carregando…</p>}
          {!carregando && mensagens.length === 0 && (
            <div className="flex flex-col gap-2">
              <p className="m-0 text-sm text-apoio">Diga o que quer postar em @{conta.handle}. O agente pergunta o que faltar (tema, formato, dia e hora).</p>
              <div className="flex flex-wrap gap-2">
                {SUGESTOES.map((s) => (
                  <button key={s} type="button" onClick={() => setTexto(s)} className="min-h-11 rounded-full border border-borda bg-cartao px-3 text-left text-[13px] text-tinta hover:border-suave">{s}</button>
                ))}
              </div>
            </div>
          )}
          {mensagens.map((m) => (
            <div key={m.id} className={`flex flex-col gap-2 ${m.papel === "usuario" ? "items-end" : "items-start"}`}>
              <p
                data-papel={m.papel}
                className={`m-0 max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm [overflow-wrap:anywhere] ${m.papel === "usuario" ? "bg-acao text-acao-texto" : "bg-vidro-forte text-tinta"}`}
              >
                {m.texto}
              </p>
              {m.pedidoPronto && (
                <div data-testid="pedido-pronto" className="flex max-w-[85%] flex-col gap-2 rounded-xl border border-borda bg-cartao p-3 text-sm">
                  <span className="font-semibold">{resumoDoPedido(m.pedidoPronto)}</span>
                  {criados[m.id] ? (
                    <>
                      <span role="status" className="text-apoio">{criados[m.id]}</span>
                      <Botao type="button" variante="secundario" disabled={enviando} onClick={() => void nova()}>
                        Limpar o chat e fazer outro pedido
                      </Botao>
                    </>
                  ) : (
                    <Botao type="button" disabled={criando !== null} onClick={() => void confirmar(m)}>
                      {criando === m.id ? "Criando…" : "Confirmar pedido"}
                    </Botao>
                  )}
                </div>
              )}
            </div>
          ))}
          {esperando && !desistiu && <p data-testid="digitando" className="m-0 text-sm text-suave">O agente está digitando…</p>}
          {offline && (
            <p role="alert" className="m-0 rounded-xl border border-erro/40 bg-erro/5 px-3 py-2 text-sm text-erro">
              O agente não respondeu. Veja se o worker do PC está ligado (tela Sistema) ou agende pelo <Link href={hrefDe({ tela: "cronograma", mes: null }, conta.id)} className="font-semibold underline">Cronograma</Link>.
            </p>
          )}
          <div ref={fim} />
        </div>
        {erro && <Erro>{erro}</Erro>}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void enviar(texto);
          }}
        >
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">
            <span className="sr-only">Mensagem para o agente</span>
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!enviando && !esperando) void enviar(texto); } }}
              rows={2}
              maxLength={2000}
              placeholder="Ex.: um carrossel com 5 dicas de organização, sexta às 18h"
              className={`${CAMPO} py-2`}
            />
          </label>
          <Botao type="submit" disabled={enviando || esperando || !texto.trim()}>{enviando ? "Enviando…" : "Enviar"}</Botao>
        </form>
      </div>
    </Cartao>
  );
}
