import { useEffect, useState } from "react";
import { avisoTikTok, semAvisoTikTok } from "../lib/avisoTikTok";
import { avisoYoutube, semAvisoYoutube } from "../lib/avisoYoutube";
import { api } from "../lib/api";
import { situacaoToken } from "../lib/contas";
import type { Conta, Formato, Modo } from "../lib/tipos";
import { Botao, Cartao, Chip, Erro, Titulo, mensagemDe } from "../componentes/ui";
import { useConfirmacao } from "../componentes/useConfirmacao";
import { GradeEditavel } from "../componentes/GradeEditavel";
import { Icone } from "../componentes/Icone";
import { MenuModo } from "../componentes/MenuModo";
import { FormToken } from "../componentes/FormToken";
import { FormImportarVideo } from "../componentes/FormImportarVideo";
import { FormNovaConta } from "../componentes/FormNovaConta";
import { SeletorDesign } from "../componentes/SeletorDesign";
import { PerfilConta } from "../componentes/PerfilConta";
import { useDesigns } from "../lib/useDesigns";

const ROTULO_SECAO = "m-0 text-xs font-semibold text-suave ";

// Seção que abre e fecha; começa fechada para o cartão não virar uma página infinita.
function Recolhivel({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <details className="group border-t border-filete pt-2.5">
      <summary className={`${ROTULO_SECAO} flex min-h-11 cursor-pointer list-none items-center justify-between`}>
        {titulo}
        <Icone nome="chevron-left" tamanho={16} className="-rotate-90 transition-transform group-open:rotate-90" />
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

function ConexaoTikTok({ conta }: { conta: Conta }) {
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const estado = conta.tiktokEstado ?? "ausente";
  const conectar = async () => {
    setOcupado(true);
    setErro(null);
    try {
      const { url } = await api.conectarTikTok(conta.id);
      window.location.href = url;
    } catch (e) {
      setErro(mensagemDe(e));
      setOcupado(false);
    }
  };
  return (
    <section className="flex flex-col gap-3 border-t border-filete pt-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className={`${ROTULO_SECAO} m-0 flex-1`}>TikTok</h3>
        <Chip tom={estado === "ok" ? "ok" : estado === "invalido" ? "erro" : "neutro"}>
          {estado === "ok" ? "Conectado" : estado === "invalido" ? "Reconectar" : "Não conectado"}
        </Chip>
      </div>
      <Botao variante="secundario" disabled={ocupado} onClick={() => void conectar()}>
        {estado === "ok" ? "Reconectar TikTok" : "Conectar TikTok"}
      </Botao>
      {erro && <Erro>{erro}</Erro>}
    </section>
  );
}

function ConexaoYoutube({ conta, aoMudarContas }: { conta: Conta; aoMudarContas: () => Promise<void> }) {
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const conf = useConfirmacao<string>();
  const estado = conta.youtubeEstado ?? "ausente";
  const conectar = async () => {
    setOcupado(true);
    setErro(null);
    try {
      const { url } = await api.conectarYoutube(conta.id);
      window.location.href = url;
    } catch (e) {
      setErro(mensagemDe(e));
      setOcupado(false);
    }
  };
  const desconectar = async () => {
    if (!conf.clicar("desconectar")) return;
    conf.desarmar();
    setOcupado(true);
    setErro(null);
    try {
      await api.desconectarYoutube(conta.id);
      await aoMudarContas();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };
  return (
    <section className="flex flex-col gap-3 border-t border-filete pt-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className={`${ROTULO_SECAO} m-0 flex-1`}>YouTube</h3>
        <Chip tom={estado === "ok" ? "ok" : estado === "invalido" ? "erro" : "neutro"}>
          {estado === "ok" ? "Conectado" : estado === "invalido" ? "Reconectar" : "Não conectado"}
        </Chip>
      </div>
      {estado === "ok" && conta.youtubeCanalNome && <p className="m-0 text-sm text-suave [overflow-wrap:anywhere]">Canal: {conta.youtubeCanalNome}</p>}
      <Botao variante="secundario" disabled={ocupado} onClick={() => void conectar()}>
        {estado === "ok" ? "Reconectar YouTube" : "Conectar YouTube"}
      </Botao>
      {estado !== "ausente" && (
        <>
          <Botao variante="secundario" disabled={ocupado} onClick={() => void desconectar()}>
            {conf.armada === "desconectar" ? "Confirmar: desconectar YouTube" : "Desconectar YouTube"}
          </Botao>
          <p className="m-0 text-xs text-suave">Desconectar apaga o acesso do StudioViral ao canal e o revoga no Google. Os vídeos já publicados continuam no canal.</p>
        </>
      )}
      {erro && <Erro>{erro}</Erro>}
    </section>
  );
}

function CartaoConta({ conta, aoMudarContas }: { conta: Conta; aoMudarContas: () => Promise<void> }) {
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const ehTikTok = conta.plataforma === "tiktok";
  const token = situacaoToken(conta, new Date());
  const dsg = useDesigns();

  const trocarPadrao = async (formato: Formato, designId: string) => {
    if (ocupado) return;
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      await api.padraoDaConta(conta.id, formato, designId);
      setAviso("Design padrão trocado.");
      dsg.recarregar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  const escolher = async (m: Modo) => {
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      const r = await api.alterarModo(conta.id, m);
      setAviso(r.cancelados ? `Modo trocado; ${r.cancelados} pedido(s) cancelado(s).` : "Modo trocado.");
      await aoMudarContas();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Cartao>
      <div className="flex flex-col gap-5">
        <header className="flex flex-wrap items-center gap-3">
          <span aria-hidden="true" className="flex h-11 w-11 flex-none items-center justify-center rounded-full relative bg-feriado text-[17px] font-bold text-apoio">
            {conta.nome.charAt(0)}
            <span className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-cartao" style={{ background: conta.cor }} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-base font-medium [overflow-wrap:anywhere]">{conta.nome}</h2>
            <p className="m-0 text-sm text-suave [overflow-wrap:anywhere]">{ehTikTok ? `TikTok · ${conta.handle}` : `@${conta.handle}`}</p>
          </div>
          {!ehTikTok && <Chip tom={token.nivel}>{token.texto}</Chip>}
        </header>
        <div className="flex flex-col gap-2">
          <MenuModo conta={conta} ocupado={ocupado} aoConfirmar={escolher} />
        </div>
        {aviso && <p role="status" className="text-sm text-ok">{aviso}</p>}
        {erro && <Erro>{erro}</Erro>}
        <Recolhivel titulo="Grade">
          <GradeEditavel key={`${conta.id}-${conta.modo}`} conta={conta} dsg={dsg} />
        </Recolhivel>
        <Recolhivel titulo="Design padrão">
          <p className="mb-3 mt-0 text-xs text-suave">Vale para todo carrossel sem design escolhido.</p>
          {dsg.erro && <Erro>Não foi possível carregar os designs: {dsg.erro}</Erro>}
          {dsg.carregado && (
            <div className="mb-3">
              <SeletorDesign designs={dsg.designs} padroes={dsg.padroes} conta={conta.id} formato="carrossel" legenda="Carrossel" desabilitado={ocupado}
                valor={dsg.padroes.find((p) => p.contaId === conta.id && p.formato === "carrossel")?.designId ?? null}
                aoMudar={(id) => { if (id === null) return; void trocarPadrao("carrossel", id); }} />
            </div>
          )}
        </Recolhivel>
        <Recolhivel titulo="Perfil">
          <PerfilConta contaId={conta.id} />
        </Recolhivel>
        {ehTikTok
          ? <ConexaoTikTok conta={conta} />
          : <div className="border-t border-filete pt-5"><FormToken contaId={conta.id} aoImportar={aoMudarContas} /></div>}
        {!ehTikTok && <ConexaoYoutube conta={conta} aoMudarContas={aoMudarContas} />}
        <Recolhivel titulo="Importar vídeo">
          <FormImportarVideo contaId={conta.id} aoCriar={aoMudarContas} />
        </Recolhivel>
      </div>
    </Cartao>
  );
}

export function TelaContas({ conta, contas, aoMudarContas }: { conta: string | null; contas: Conta[]; aoMudarContas: () => Promise<void> }) {
  const visiveis = conta ? contas.filter((c) => c.id === conta) : contas;
  // Lido uma vez ao abrir: o parâmetro sai da URL para recarregar não repetir o aviso.
  const [avisoTt] = useState(() => avisoTikTok(location.search));
  const [avisoYt] = useState(() => avisoYoutube(location.search));
  useEffect(() => {
    let url = location.pathname + location.search;
    if (avisoTt) url = semAvisoTikTok(location.pathname, location.search);
    if (avisoYt) url = semAvisoYoutube(location.pathname, avisoTt ? new URL(url, location.origin).search : location.search);
    if (avisoTt || avisoYt) history.replaceState(null, "", url);
  }, [avisoTt, avisoYt]);
  const aviso = avisoTt ?? avisoYt;
  return (
    <div className="flex min-w-0 flex-col gap-7">
      <Titulo className="mb-0" sobre="Configuração" texto="Modo de publicação, token e grade de horários de cada perfil.">Contas</Titulo>
      {aviso && (aviso.tom === "ok"
        ? <p role="status" className="m-0 rounded-xl border border-ok/40 bg-ok/5 px-3 py-2 text-sm text-ok">{aviso.texto}</p>
        : <Erro>{aviso.texto}</Erro>)}
      {visiveis.map((c) => <CartaoConta key={c.id} conta={c} aoMudarContas={aoMudarContas} />)}
      <FormNovaConta aoCriar={aoMudarContas} />
    </div>
  );
}
