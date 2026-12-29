import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { dataCurta } from "../lib/datas";
import { rotuloWorker } from "../lib/inicio";
import type { Conta, Evento, Sistema } from "../lib/tipos";
import { Botao, CABECALHO_TABELA, Carregando, Cartao, Chip, Erro, Titulo, mensagemDe } from "../componentes/ui";
import { haQuanto } from "../componentes/Esqueleto";

type Filtro = "todos" | "problemas";
const TOM_NIVEL: Record<Evento["nivel"], "neutro" | "alerta" | "erro"> = { info: "neutro", aviso: "alerta", erro: "erro" };
const ROTULO_NIVEL: Record<Evento["nivel"], string> = { info: "Info", aviso: "Aviso", erro: "Erro" };
const ROTULO_PEDIDO: Record<string, string> = {
  pendente: "Na fila", em_execucao: "Gerando", concluido: "Concluído", falhou: "Falhou", cancelado: "Cancelado",
};

export function TelaSistema({ contas }: { contas: Conta[] }) {
  const [s, setS] = useState<Sistema | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const nomeConta = (id: string | null) => contas.find((c) => c.id === id)?.nome ?? id ?? "—";

  const carregar = useCallback(() => {
    setErro(null);
    api.sistema().then(setS, (e: unknown) => setErro(mensagemDe(e)));
  }, []);
  useEffect(carregar, [carregar]);

  if (erro && !s) return <div className="flex flex-col items-start gap-3"><Erro>{erro}</Erro><Botao onClick={carregar}>Tentar de novo</Botao></div>;
  if (!s) return <Carregando />;
  const agora = Date.now();
  const eventos = filtro === "todos" ? s.eventos : s.eventos.filter((e) => e.nivel !== "info");

  return (
    <div className="flex min-w-0 flex-col gap-7">
      <Titulo className="mb-0" sobre="Configuração" texto="Estado do worker do PC, do relógio da API, da fila e dos últimos eventos." acao={<Botao variante="secundario" onClick={carregar}>Atualizar</Botao>}>Sistema</Titulo>
      {erro && <Erro>{erro}</Erro>}

      <div className="grid gap-4 md:grid-cols-2">
        <Cartao titulo="Worker do PC" acao={<Chip tom={s.worker.online ? "ok" : "erro"}>{rotuloWorker(s)}</Chip>}>
          <p className="m-0 text-sm text-apoio">Último sinal {haQuanto(s.worker.vistoEm, agora)}{s.worker.versao ? ` · versão ${s.worker.versao}` : ""}.</p>
        </Cartao>
        <Cartao titulo="Relógio da API" acao={<Chip tom={s.relogio.online && !s.relogio.falhando ? "ok" : "erro"}>{!s.relogio.online ? "Parado" : s.relogio.falhando ? "Com erro" : "Rodando"}</Chip>}>
          <p className="m-0 text-sm text-apoio">Última volta {haQuanto(s.relogio.ultimaVolta, agora)}.</p>
          {s.relogio.ultimoErro && <p className="mt-2 text-sm text-erro">{s.relogio.ultimoErro}</p>}
        </Cartao>
      </div>

      <Cartao titulo="Fila de pedidos (últimos 50)">
        {s.pedidos.length === 0 ? <p className="text-sm text-suave">Nenhum pedido.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className={CABECALHO_TABELA}>
                <tr><th className="py-2 pr-3 font-semibold">Horário do post</th><th className="pr-3 font-semibold">Conta</th><th className="pr-3 font-semibold">Slot</th><th className="pr-3 font-semibold">Estado</th><th className="pr-3 font-semibold">Tent.</th><th className="font-semibold">Erro</th></tr>
              </thead>
              <tbody className="divide-y divide-filete border-t border-filete">
                {s.pedidos.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 pr-3 whitespace-nowrap">{dataCurta(p.horario)}</td>
                    <td className="pr-3">{nomeConta(p.contaId)}</td>
                    <td className="pr-3">{p.chave}</td>
                    <td className="pr-3"><Chip tom={p.estado === "falhou" ? "erro" : p.estado === "concluido" ? "ok" : p.estado === "cancelado" ? "neutro" : "alerta"}>{ROTULO_PEDIDO[p.estado] ?? p.estado}</Chip></td>
                    <td className="pr-3">{p.tentativas}</td>
                    <td className="text-erro">{p.erro ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Cartao>

      <Cartao
        titulo="Eventos (últimos 100)"
        acao={
          <div className="flex gap-0.5 rounded-full border border-filete bg-feriado p-1" role="group" aria-label="Filtro de eventos">
            {(["todos", "problemas"] as const).map((f) => (
              <button key={f} type="button" aria-pressed={filtro === f} onClick={() => setFiltro(f)}
                className={`min-h-10 cursor-pointer rounded-full border-0 px-3.5 text-sm font-semibold ${filtro === f ? "bg-cartao text-tinta shadow-[0_1px_2px_rgba(15,17,21,0.12)]" : "bg-transparent text-apoio"}`}>
                {f === "todos" ? "Todos" : "Avisos e erros"}
              </button>
            ))}
          </div>
        }
      >
        {eventos.length === 0 ? <p className="text-sm text-suave">Nenhum evento.</p> : (
          <ul className="m-0 flex list-none flex-col divide-y divide-filete border-t border-filete p-0 text-sm">
            {eventos.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <span className="w-28 shrink-0 text-apoio">{dataCurta(e.em)}</span>
                <span className="w-14 shrink-0"><Chip tom={TOM_NIVEL[e.nivel]}>{ROTULO_NIVEL[e.nivel]}</Chip></span>
                <span className="min-w-0 flex-1">{e.contaId ? `${nomeConta(e.contaId)} · ` : ""}{e.mensagem}</span>
              </li>
            ))}
          </ul>
        )}
      </Cartao>
    </div>
  );
}
