import { useState } from "react";
import { api } from "../lib/api";
import { rotuloHeranca, rotuloFormatoDesign } from "../lib/designs";
import { useDesigns } from "../lib/useDesigns";
import type { Conta, DadosDesign, Design } from "../lib/tipos";
import { Botao, Cartao, Erro, Titulo, mensagemDe } from "../componentes/ui";
import { MiniaturaDesign } from "../componentes/MiniaturaDesign";
import { FormDesign } from "../componentes/FormDesign";
import { useConfirmacao } from "../componentes/useConfirmacao";

const NOVO: DadosDesign = {
  nome: "", descricao: "", motor: "carrossel", formato: "carrossel", instrucoesMd: "", contasPermitidas: null,
  cores: "conta", fontes: "conta", exige: [],
};
const dadosDe = (d: Design): DadosDesign => ({
  nome: d.nome, descricao: d.descricao, motor: d.motor, formato: d.formato, instrucoesMd: d.instrucoesMd,
  contasPermitidas: d.contasPermitidas, cores: d.cores, fontes: d.fontes, exige: d.exige,
});

export function TelaDesigns({ contas }: { contas: Conta[] }) {
  const dsg = useDesigns();
  const [editando, setEditando] = useState<Design | "novo" | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const conf = useConfirmacao<string>();
  const nomeConta = (id: string) => contas.find((c) => c.id === id)?.nome ?? id;

  const executar = async (acao: () => Promise<unknown>, ok: string): Promise<boolean> => {
    if (ocupado) return false;
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      await acao();
      setAviso(ok);
      dsg.recarregar();
      return true;
    } catch (e) {
      setErro(mensagemDe(e));
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const salvar = async (d: DadosDesign) => {
    const alvo = editando;
    if (!alvo) return;
    const ok = await executar(
      () => (alvo === "novo" ? api.criarDesign(d) : api.editarDesign(alvo.id, d)),
      alvo === "novo" ? "Design criado; a miniatura é gerada em segundo plano." : "Design salvo.",
    );
    if (ok) setEditando(null);
  };

  const visiveis = dsg.designs.filter((d) => !d.arquivado);

  return (
    <div className="flex min-w-0 flex-col gap-7">
      <Titulo
        className="mb-0"
        sobre="Biblioteca"
        texto="Modelos de produção. Cada postagem usa um; o padrão da conta vale quando nada é escolhido."
        acao={editando === null ? <Botao onClick={() => { setEditando("novo"); setErro(null); setAviso(null); }}>Novo design</Botao> : undefined}
      >
        Designs
      </Titulo>
      {aviso && <p role="status" className="m-0 text-sm text-ok">{aviso}</p>}
      {erro && <Erro>{erro}</Erro>}
      {dsg.erro && <Erro>Não foi possível carregar os designs: {dsg.erro}</Erro>}
      {editando !== null && (
        <FormDesign
          key={editando === "novo" ? "novo" : editando.id}
          inicial={editando === "novo" ? NOVO : dadosDe(editando)}
          contas={contas}
          rotulo={editando === "novo" ? "Novo design" : `Editar ${editando.nome}`}
          ocupado={ocupado}
          aoEnviar={(d) => void salvar(d)}
          aoCancelar={() => { setEditando(null); setErro(null); }}
        />
      )}
      {!dsg.carregado && !dsg.erro && <p className="m-0 text-suave">Carregando…</p>}
      {dsg.carregado && visiveis.length === 0 && <p className="m-0 text-apoio">Nenhum design na biblioteca.</p>}
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-4 p-0">
        {visiveis.map((d) => {
          const padraoDe = dsg.padroes.filter((p) => p.designId === d.id).map((p) => `${nomeConta(p.contaId)} (${p.formato})`);
          const gerando = d.miniaturaEstado === "pendente" || d.miniaturaEstado === "gerando";
          return (
            <li key={d.id} className="min-w-0">
              <Cartao className="flex h-full flex-col gap-3 !p-3">
                <MiniaturaDesign design={d} />
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="m-0 text-[15px] font-semibold [overflow-wrap:anywhere]">{d.nome}</h2>
                  <p className="m-0 text-xs text-suave">
                    {rotuloFormatoDesign(d)}
                  </p>
                  <p className="m-0 text-xs text-suave">{rotuloHeranca(d)}</p>
                  {padraoDe.length > 0 && <p className="m-0 text-xs font-semibold text-tinta">Padrão de {padraoDe.join(", ")}</p>}
                  <p className="m-0 text-xs text-suave">{d.contasPermitidas === null ? "Todas as contas" : d.contasPermitidas.map(nomeConta).join(", ")}</p>
                  {d.descricao && <p className="m-0 text-sm text-apoio [overflow-wrap:anywhere]">{d.descricao}</p>}
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Botao variante="secundario" disabled={ocupado} onClick={() => { setEditando(d); setErro(null); setAviso(null); }}>Editar</Botao>
                  <Botao variante="secundario" disabled={ocupado || gerando} aria-label="Regerar miniatura" onClick={() => void executar(() => api.regerarMiniatura(d.id), "Miniatura na fila.")}>
                    Regerar
                  </Botao>
                  <Botao
                    variante="perigo"
                    disabled={ocupado}
                    onClick={() => { if (conf.clicar(d.id)) void executar(() => api.arquivarDesign(d.id), "Design arquivado."); }}
                  >
                    {conf.armada === d.id ? "Confirmar arquivar" : "Arquivar"}
                  </Botao>
                </div>
              </Cartao>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
