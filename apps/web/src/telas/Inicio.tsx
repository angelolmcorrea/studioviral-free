import { useState } from "react";
import { api } from "../lib/api";
import { diaSP, somarDias } from "../lib/datas";
import { falhas24h, periodoDe, workerOffline, proximaGeracao, rotuloGeracao, saudacao, subtituloInicio } from "../lib/inicio";
import type { Conta, Sistema } from "../lib/tipos";
import { Icone } from "../componentes/Icone";
import { Titulo } from "../componentes/ui";
import { useCarga, type Carga } from "../componentes/CartaoNumeros";
import type { DadosNumeros } from "../componentes/CartaoAlcance";
import { ProximosPosts } from "../componentes/ProximosPosts";
import { PrecisaAtencao } from "../componentes/PrecisaAtencao";
import { WorkerPC } from "../componentes/WorkerPC";
import { ChatPedido } from "../componentes/ChatPedido";
import { UltimasPecas } from "../componentes/UltimasPecas";
import { DIAS, SeletorPeriodo } from "../componentes/Numeros";
import { CartaoSeguidores } from "../componentes/CartaoSeguidores";
import { CartaoAlcance } from "../componentes/CartaoAlcance";
import { CartaoEngajamento } from "../componentes/CartaoEngajamento";

function BotaoAtualizar({ aoClicar }: { aoClicar: () => void }) {
  return (
    <button type="button" onClick={aoClicar} className="flex min-h-11 items-center gap-2 rounded-full border border-vidro-borda bg-vidro-forte px-4 text-[13px] font-semibold hover:bg-cartao">
      <Icone nome="refresh-cw" tamanho={14} />
      Atualizar agora
    </button>
  );
}

export function Inicio({ conta, contas, sistema, sistemaErro, nome, diaInicial, aoAtualizar }: { conta: string | null; contas: Conta[]; sistema: Sistema | null; sistemaErro: string | null; nome: string; diaInicial: string | null; aoAtualizar: () => void }) {
  const agora = new Date();
  const [tentativa, setTentativa] = useState(0);
  const [dias, setDias] = useState<(typeof DIAS)[number]>(7);
  const nomeConta = contas.find((c) => c.id === conta)?.nome ?? "Todas as contas";

  const contaAtual = contas.find((c) => c.id === conta) ?? null;
  const hoje = diaSP(agora);
  // Buscas feitas UMA vez aqui e repassadas: números do período (Seguidores e Alcance) e cronograma de -14 a +14 dias
  // (cabeçalho, Próximos posts, Atenção, Últimas peças). Cada bloco filtra o que precisa e falha sozinho.
  const { de, ate } = periodoDe(hoje, dias);
  const numeros = useCarga<DadosNumeros | null>(
    () => (contaAtual ? Promise.all([api.resumo(contaAtual.id, dias), api.diario(contaAtual.id, de, ate)]).then(([resumo, diario]) => ({ resumo, diario })) : Promise.resolve(null)),
    `${contaAtual?.id ?? ""}|${dias}|${tentativa}|${hoje}`,
  );
  const cronograma = useCarga(
    () => (contaAtual ? api.cronograma(somarDias(hoje, -14), somarDias(hoje, 14), contaAtual.id) : Promise.resolve([])),
    `${contaAtual?.id ?? ""}|${tentativa}|${hoje}`,
  );
  const itens = cronograma.dado;
  const geracao = contaAtual && itens ? proximaGeracao(itens, contaAtual, agora) : null;
  const falhas = contaAtual && sistema ? falhas24h(sistema.eventos, contaAtual.id, agora) : null;
  const subtitulo = subtituloInicio(falhas, geracao ? rotuloGeracao(geracao, agora) : null);

  const chat = contaAtual !== null && contaAtual.modo !== "desligado";

  return (
    <div className="painel flex min-w-0 flex-col gap-4 rounded-[26px] p-4 leading-[normal] sm:p-6 md:rounded-[34px]">
      <div className="grid items-center gap-5 pb-1 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.95fr)]">
        <div className="flex min-w-0 flex-col items-start gap-4 px-1">
          <Titulo sobre={nomeConta} texto={subtitulo || undefined} className="mb-0">
            {saudacao(agora)}, {nome}
          </Titulo>
          <div className="flex flex-wrap items-center gap-2">
            <SeletorPeriodo dias={dias} aoMudar={setDias} />
            <BotaoAtualizar aoClicar={() => { setTentativa((t) => t + 1); aoAtualizar(); }} />
          </div>
        </div>
        {contaAtual && <PrecisaAtencao conta={conta} contaAtual={contaAtual} sistema={sistema} carga={cronograma} />}
      </div>

      {contaAtual?.modo === "ensaio" && (
        <div className="flex items-start gap-3 rounded-[20px] border border-vidro-borda bg-vidro px-4 py-3.5">
          <span aria-hidden="true" className="mt-[7px] h-2 w-2 flex-none rounded-full bg-alerta" />
          <p className="m-0 min-w-0 text-sm leading-normal text-apoio">
            <strong className="font-semibold text-tinta">Modo ensaio.</strong> As peças de {contaAtual.nome} são geradas e aparecem aqui, mas não publicam. Para publicar, troque o modo em Contas. Os números abaixo são da conta inteira.
          </p>
        </div>
      )}

      {contaAtual ? (
        <>
          <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <CartaoAlcance conta={contaAtual} dias={dias} carga={numeros as Carga<DadosNumeros>} className="lg:col-span-2" />
            <CartaoSeguidores conta={contaAtual} dias={dias} carga={numeros as Carga<DadosNumeros>} cronograma={cronograma} />
            <ProximosPosts conta={conta} contaAtual={contaAtual} carga={cronograma} className={chat ? "" : "xl:col-span-2"} />
            {chat && <ChatPedido conta={contaAtual} diaInicial={diaInicial} agenteOffline={workerOffline(sistema)} />}
            <div className="flex min-w-0 flex-col gap-3 *:grow">
              <CartaoEngajamento conta={contaAtual} dias={dias} versao={tentativa} />
              <WorkerPC sistema={sistema} sistemaErro={sistemaErro} />
            </div>
          </div>
          <UltimasPecas conta={conta} contaAtual={contaAtual} carga={cronograma} />
        </>
      ) : (
        <p className="m-0 text-sm text-suave">Nenhuma conta cadastrada.</p>
      )}
    </div>
  );
}
