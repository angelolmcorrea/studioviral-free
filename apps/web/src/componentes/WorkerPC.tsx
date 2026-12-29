import { rotuloWorker, workerOnline } from "../lib/inicio";
import type { Sistema } from "../lib/tipos";
import { CartaoVidro, Pulso } from "./CartaoNumeros";
import { haQuanto } from "./Esqueleto";

export function WorkerPC({ sistema, sistemaErro }: { sistema: Sistema | null; sistemaErro: string | null }) {
  const agora = Date.now();
  const fila = sistema?.pedidos.filter((p) => p.estado === "pendente" || p.estado === "em_execucao").length ?? 0;
  const online = workerOnline(sistema);
  return (
    <CartaoVidro
      rotulo="Worker do PC"
      icone="cpu"
      acao={
        sistema && (
          <span className={`flex items-center gap-1.5 text-[13px] font-semibold ${online ? "text-chip-ok" : "text-erro-texto"}`}>
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${online ? "bg-ok" : "bg-erro"}`} />
            {rotuloWorker(sistema)}
          </span>
        )
      }
    >
      {sistema ? (
        <p className="m-0 text-sm leading-normal text-apoio">
          Último sinal {haQuanto(sistema.worker.vistoEm, agora)} · {fila === 0 ? "fila vazia" : `${fila} ${fila === 1 ? "pedido" : "pedidos"} na fila`}.
        </p>
      ) : sistemaErro ? (
        <p className="m-0 text-sm leading-normal text-erro-texto">Sem sinal do servidor.</p>
      ) : (
        <Pulso className="h-5 w-48" />
      )}
    </CartaoVidro>
  );
}
