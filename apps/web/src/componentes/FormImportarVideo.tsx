import { useRef, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { chaveParaEnvio } from "../lib/avulso";
import { cabecalhosImportacao, validarImportacao } from "../lib/importar-video";
import { CAMPO, Botao, Erro, mensagemDe } from "./ui";

const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

// Envia um MP4 pronto como peça avulsa (conta TikTok ou Instagram), do cartão da conta ou do "+" do Cronograma.
// Sem horário, a peça espera e "Enviar agora" a libera. `horarioInicial` (datetime-local) preenche o campo.
export function FormImportarVideo({ contaId, aoCriar, horarioInicial = "" }: { contaId: string; aoCriar: () => void | Promise<void>; horarioInicial?: string }) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [titulo, setTitulo] = useState("");
  const [legenda, setLegenda] = useState("");
  const [horario, setHorario] = useState(horarioInicial);
  const [progresso, setProgresso] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [criada, setCriada] = useState<{ pecaId: string; comHorario: boolean } | null>(null);
  const [liberando, setLiberando] = useState(false);
  const [geracao, setGeracao] = useState(0); // troca a key do input de arquivo para esvaziá-lo
  const chave = useRef<{ assinatura: string; chave: string } | null>(null);
  const enviando = progresso !== null;

  const recarregar = async () => {
    try {
      await aoCriar();
    } catch {
      // a peça já foi criada; a lista se atualiza na próxima carga
    }
  };

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (enviando) return;
    setErro(null);
    setCriada(null);
    const problema = validarImportacao({ nome: arquivo?.name ?? "", tipo: arquivo?.type ?? "", tamanho: arquivo?.size ?? 0, titulo, legenda, horario });
    if (problema || !arquivo) return setErro(maiuscula(problema ?? "escolha o arquivo MP4") + ".");
    // Mesma chave para o mesmo conteúdo (clique duplo, nova tentativa); conteúdo mudou, chave nova.
    chave.current = chaveParaEnvio(chave.current, [arquivo.name, arquivo.size, arquivo.lastModified, titulo, legenda, horario].join("|"));
    setProgresso(0);
    try {
      const r = await api.importarVideo(contaId, arquivo, cabecalhosImportacao({ titulo, legenda, horario }, chave.current.chave), setProgresso);
      setCriada({ pecaId: r.pecaId, comHorario: horario !== "" });
      // Pronto para um novo envio: campos vazios e chave descartada.
      setArquivo(null);
      setTitulo("");
      setLegenda("");
      setHorario(horarioInicial);
      setGeracao((g) => g + 1);
      chave.current = null;
      await recarregar();
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setProgresso(null);
    }
  };

  const enviarAgora = async () => {
    if (!criada || liberando) return;
    setErro(null);
    setLiberando(true);
    try {
      await api.publicarAgora(criada.pecaId);
      setCriada({ ...criada, comHorario: true });
      await recarregar();
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setLiberando(false);
    }
  };

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex max-w-md flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Arquivo MP4
        <input key={geracao} type="file" accept="video/mp4" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} disabled={enviando} required className={`${CAMPO} py-2`} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Título
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} disabled={enviando} required autoComplete="off" className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Legenda
        <textarea value={legenda} onChange={(e) => setLegenda(e.target.value)} maxLength={2200} rows={4} disabled={enviando} required className={`${CAMPO} py-2`} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Horário (opcional)
        <input type="datetime-local" value={horario} onChange={(e) => setHorario(e.target.value)} disabled={enviando} className={CAMPO} />
      </label>
      <p className="m-0 text-xs text-suave">Sem horário, a peça fica esperando até você usar "Enviar agora".</p>
      {enviando && (
        <div className="flex flex-col gap-1">
          <progress value={progresso} max={1} aria-label="Envio do vídeo" className="w-full" />
          <p role="status" className="m-0 text-xs text-suave">{Math.round((progresso ?? 0) * 100)}%</p>
        </div>
      )}
      {erro && <Erro>{erro}</Erro>}
      <Botao type="submit" className="self-start" disabled={enviando}>{enviando ? "Enviando…" : "Importar"}</Botao>
      {criada && !criada.comHorario && (
        <div role="status" className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-ok">Peça criada e esperando.</span>
          <Botao variante="secundario" disabled={liberando} onClick={() => void enviarAgora()}>{liberando ? "Enviando…" : "Enviar agora"}</Botao>
        </div>
      )}
      {criada && criada.comHorario && <p role="status" className="m-0 text-sm text-ok">Peça criada. Veja no Cronograma.</p>}
    </form>
  );
}
