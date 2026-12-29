import { useCallback, useEffect, useState } from "react";
import { api, aoNaoAutenticado, ApiError } from "./lib/api";
import { contaEfetiva, hrefDe, lerRota } from "./lib/rotas";
import { navegar, useLocalizacao } from "./lib/navegacao";
import type { Conta, Eu } from "./lib/tipos";
import { Botao, Carregando } from "./componentes/ui";
import { Esqueleto, useSistema } from "./componentes/Esqueleto";
import { Seguir } from "./telas/Seguir";
import { abertasSalvas, liberado } from "./lib/seguir";
import { Login } from "./telas/Login";
import { Inicio } from "./telas/Inicio";
import { Cronograma } from "./telas/Cronograma";
import { TelaPeca } from "./telas/Peca";
import { Analytics } from "./telas/Analytics";
import { TelaContas } from "./telas/Contas";
import { TelaDesigns } from "./telas/Designs";
import { TelaSistema } from "./telas/Sistema";
import { TelaUsuarios } from "./telas/Usuarios";
import { TrocarSenhaObrigatoria, TelaMinhaSenha } from "./telas/TrocarSenha";

type Sessao = { tipo: "carregando" } | { tipo: "offline" } | { tipo: "anonimo" } | { tipo: "logado"; eu: Eu; contas: Conta[] };

// Antes de tudo, inclusive do login: a tela que pede para seguir. Vista uma vez, não volta neste navegador.
export function App() {
  const [seguiu, setSeguiu] = useState(() => liberado(abertasSalvas()));
  return seguiu ? <Sistema /> : <Seguir aoContinuar={() => setSeguiu(true)} />;
}

function Sistema() {
  const [sessao, setSessao] = useState<Sessao>({ tipo: "carregando" });

  const carregar = useCallback(() => {
    setSessao({ tipo: "carregando" });
    // /api/me primeiro: com senha provisória o gate responde 403 nas contas.
    api.me()
      .then(async (eu) => ({ eu, contas: eu.trocarSenha ? [] : await api.contas() }))
      .then(({ eu, contas }) => setSessao({ tipo: "logado", eu, contas }))
      .catch((e: unknown) => setSessao(e instanceof ApiError && e.status === 401 ? { tipo: "anonimo" } : { tipo: "offline" }));
  }, []);

  useEffect(() => {
    carregar();
    return aoNaoAutenticado(() => setSessao({ tipo: "anonimo" }));
  }, [carregar]);

  const recarregarContas = useCallback(async () => {
    const contas = await api.contas();
    setSessao((s) => (s.tipo === "logado" ? { ...s, contas } : s));
  }, []);

  const sair = () => api.logout().catch(() => undefined).finally(() => { setSessao({ tipo: "anonimo" }); navegar("/", true); });

  if (sessao.tipo === "carregando") return <Carregando />;
  if (sessao.tipo === "offline") {
    return (
      <div className="mx-auto mt-24 max-w-sm px-4 text-center">
        <p className="mb-4">Sem conexão com o servidor.</p>
        <Botao onClick={carregar}>Tentar de novo</Botao>
      </div>
    );
  }
  if (sessao.tipo === "anonimo") return <Login aoEntrar={carregar} />;
  if (sessao.eu.trocarSenha) return <TrocarSenhaObrigatoria nome={sessao.eu.nome} login={sessao.eu.login} aoTrocar={carregar} aoSair={sair} />;
  return <Painel eu={sessao.eu} contas={sessao.contas} aoMudarContas={recarregarContas} aoSair={sair} />;
}

function Painel({ eu, contas, aoSair, aoMudarContas }: { eu: Eu; contas: Conta[]; aoSair: () => void; aoMudarContas: () => Promise<void> }) {
  const loc = useLocalizacao();
  const { rota, conta: contaUrl } = lerRota(loc.pathname, loc.search);
  // Conta da URL que não existe vira "todas"; o Início sempre tem uma conta (a primeira ativa).
  const conta = contaEfetiva(rota, contaUrl, contas);
  useEffect(() => {
    // Sem empilhar histórico: a URL do Início passa a trazer a conta efetiva.
    if (rota.tela === "inicio" && conta && conta !== contaUrl) navegar(hrefDe(rota, conta), true);
  }, [rota, conta, contaUrl]);
  const { sistema, erro: erroSistema, recarregar: recarregarSistema } = useSistema();

  let tela;
  if (rota.tela === "inicio") tela = <Inicio key={`${conta ?? "todas"}-${rota.dia ?? ""}`} conta={conta} diaInicial={rota.dia ?? null} contas={contas} sistema={sistema} sistemaErro={erroSistema} nome={eu.nome} aoAtualizar={() => { recarregarSistema(); void aoMudarContas(); }} />;
  else if (rota.tela === "cronograma") tela = <Cronograma key={`${conta}-${rota.mes}`} conta={conta} mes={rota.mes} contas={contas} />;
  else if (rota.tela === "peca") tela = <TelaPeca key={rota.id} id={rota.id} contas={contas} conta={conta} />;
  else if (rota.tela === "analytics") tela = <Analytics key={conta ?? "todas"} conta={conta} contas={contas} />;
  else if (rota.tela === "contas") tela = <TelaContas conta={conta} contas={contas} aoMudarContas={aoMudarContas} />;
  else if (rota.tela === "designs") tela = <TelaDesigns contas={contas} />;
  else if (rota.tela === "sistema") tela = <TelaSistema contas={contas} />;
  else if (rota.tela === "usuarios") tela = <TelaUsuarios eu={eu} />;
  else if (rota.tela === "senha") tela = <TelaMinhaSenha login={eu.login} />;
  else tela = <p className="text-apoio">Página não encontrada.</p>;

  return (
    <Esqueleto rota={rota} conta={conta} contas={contas} sistema={sistema} aoSair={aoSair}>
      {tela}
    </Esqueleto>
  );
}
