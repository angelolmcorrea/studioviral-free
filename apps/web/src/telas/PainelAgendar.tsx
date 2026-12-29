import { Icone } from "../componentes/Icone";
import { useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { chaveParaEnvio, validarAvulso } from "../lib/avulso";
import { dataLonga, instanteSP } from "../lib/datas";
import { Link } from "../lib/navegacao";
import { hrefDe } from "../lib/rotas";
import type { Conta } from "../lib/tipos";
import { Botao, CAMPO, Erro, mensagemDe } from "../componentes/ui";
import { SeletorDesign } from "../componentes/SeletorDesign";
import { useDesigns } from "../lib/useDesigns";
import { FormImportarVideo } from "../componentes/FormImportarVideo";

export function PainelAgendar({ dia, contas, contaInicial, aoCriar, aoImportar, aoFechar }: {
  dia: string; contas: Conta[]; contaInicial: string | null; aoCriar: (criada: { conta: string; dia: string; hora: string }) => void;
  aoImportar: () => void | Promise<void>; aoFechar: () => void;
}) {
  const ligadas = useMemo(() => contas.filter((c) => c.ativa && c.modo !== "desligado"), [contas]);
  const [contaId, setContaId] = useState<string>(contaInicial && ligadas.some((c) => c.id === contaInicial) ? contaInicial : (ligadas[0]?.id ?? ""));
  // "gerar" = pedido para o worker criar a peça; "importar" = vídeo pronto, publicado como reel.
  const [modo, setModo] = useState<"gerar" | "importar">("gerar");
  const [hora, setHora] = useState("12:00");
  const [briefing, setBriefing] = useState("");
  const dsg = useDesigns();
  const [designId, setDesignId] = useState<string | null>(null); // null = padrão da conta
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Reenviar os mesmos dados (clique duplo, timeout) usa a mesma chave e devolve a mesma peça;
  // mudar conta, hora ou tema depois de uma tentativa troca a chave.
  const envio = useRef<{ assinatura: string; chave: string } | null>(null);
  const conta = ligadas.find((c) => c.id === contaId);

  const enviar = async () => {
    if (!conta) return setErro("Nenhuma conta ligada para receber o pedido.");
    const msg = validarAvulso({ dia, hora, briefing }, conta, new Date());
    if (msg) return setErro(msg);
    setOcupado(true);
    setErro(null);
    envio.current = chaveParaEnvio(envio.current, JSON.stringify([conta.id, dia, hora, briefing.trim(), designId]));
    try {
      await api.criarAvulso({ contaId: conta.id, formato: "carrossel", horario: instanteSP(dia, hora).toISOString(), briefing: briefing.trim(), chave: envio.current.chave, designId });
      aoCriar({ conta: conta.id, dia, hora });
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <aside data-testid="painel-agendar" aria-label="Agendar postagem" className="flex flex-col gap-4 rounded-[24px] border border-filete bg-cartao shadow-cartao p-[22px]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="m-0 text-xl font-normal tracking-[-0.02em]">Agendar postagem</h2>
          <p className="m-0 text-sm text-apoio">{dataLonga(dia)}</p>
        </div>
        <button type="button" onClick={aoFechar} aria-label="Fechar" className="flex h-11 w-11 items-center justify-center rounded-full border border-borda text-tinta hover:border-suave"><Icone nome="x" tamanho={16} /></button>
      </div>
      {ligadas.length === 0 ? (
        <p className="text-sm text-apoio">Nenhuma conta ligada. Ligue uma em Contas para agendar.</p>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Conta
            <select value={contaId} onChange={(e) => { setContaId(e.target.value); setDesignId(null); }} className={CAMPO}>
              {ligadas.map((c) => <option key={c.id} value={c.id}>{c.nome} (@{c.handle})</option>)}
            </select>
          </label>
          <fieldset className="flex gap-2 border-0 p-0">
            <legend className="mb-1 text-sm font-semibold">Origem</legend>
            {(["gerar", "importar"] as const).map((m) => (
              <label key={m} className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full border px-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-foco focus-within:ring-offset-2 focus-within:ring-offset-cartao ${modo === m ? "border-acao bg-acao text-acao-texto" : "border-borda bg-cartao text-tinta"}`}>
                <input type="radio" name="origem" value={m} checked={modo === m} onChange={() => { setModo(m); setErro(null); }} className="sr-only" />
                {m === "gerar" ? "Gerar carrossel" : "Vídeo pronto"}
              </label>
            ))}
          </fieldset>
          {modo === "importar" ? (
            conta && <FormImportarVideo key={conta.id} contaId={conta.id} horarioInicial={`${dia}T12:00`} aoCriar={aoImportar} />
          ) : (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void enviar();
          }}
        >
          {conta && dsg.carregado && (
            <SeletorDesign designs={dsg.designs} padroes={dsg.padroes} conta={conta.id} formato="carrossel" valor={designId} aoMudar={setDesignId} />
          )}
          {dsg.erro && <Erro>Não foi possível carregar os designs: {dsg.erro}</Erro>}
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Hora (Brasília)
            <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} required className={CAMPO} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Tema ou briefing
            <textarea
              value={briefing}
              onChange={(e) => setBriefing(e.target.value)}
              maxLength={2000}
              rows={4}
              required
              placeholder="Ex.: 5 dicas para organizar a semana, com um exemplo em cada"
              className={`${CAMPO} py-2`}
            />
          </label>
          {conta && (
            <p className="m-0 text-xs text-suave">
              {conta.modo === "ensaio" ? "Conta em ensaio: a peça é gerada mas não publica." : "A peça é gerada e publica no horário."} A geração começa até 3 h antes.
            </p>
          )}
          {erro && <Erro>{erro}</Erro>}
          <Botao type="submit" disabled={ocupado}>{ocupado ? "Criando…" : "Agendar"}</Botao>
          <Link href={hrefDe({ tela: "inicio", dia }, contaId)} className="flex min-h-11 items-center justify-center rounded-full border border-borda px-3 text-sm font-semibold text-tinta hover:border-suave">
            Conversar com o agente
          </Link>
        </form>
          )}
        </>
      )}
    </aside>
  );
}
