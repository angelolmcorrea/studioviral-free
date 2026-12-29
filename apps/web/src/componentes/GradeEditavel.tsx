import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { chaveDoSlot, DIAS_SEMANA } from "../lib/contas";
import { designEfetivo } from "../lib/designs";
import type { Conta, DadosSlot, Slot } from "../lib/tipos";
import type { EstadoDesigns } from "../lib/useDesigns";
import { SeletorDesign } from "./SeletorDesign";
import { Botao, Carregando, Erro, mensagemDe } from "./ui";
import { useConfirmacao } from "./useConfirmacao";

const VAZIO: DadosSlot = { diaSemana: 1, hora: "08:00", formato: "carrossel", pilar: "", ativo: true };
const CAMPO = "min-h-11 rounded-full border border-borda bg-cartao px-3 font-normal";

function FormSlot({ inicial, rotulo, aoEnviar, aoCancelar, ocupado }: {
  inicial: DadosSlot; rotulo: string; aoEnviar: (d: DadosSlot) => void; aoCancelar: () => void; ocupado: boolean;
}) {
  const [d, setD] = useState(inicial);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    aoEnviar({ ...d, pilar: d.pilar.trim() });
  };
  return (
    <form onSubmit={enviar} className="flex flex-wrap items-end gap-2 rounded-xl bg-fundo p-3.5">
      <label className="flex flex-col gap-1 text-sm font-semibold">Dia
        <select value={d.diaSemana} onChange={(e) => setD({ ...d, diaSemana: Number(e.target.value) })} className={CAMPO}>
          {DIAS_SEMANA.map((n, i) => <option key={n} value={i}>{n}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">Hora
        <input type="time" value={d.hora} onChange={(e) => setD({ ...d, hora: e.target.value })} required className={CAMPO} />
      </label>
      <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm font-semibold">Pilar
        <input value={d.pilar} onChange={(e) => setD({ ...d, pilar: e.target.value })} required maxLength={80} className={CAMPO} />
      </label>
      <Botao type="submit" disabled={ocupado}>{rotulo}</Botao>
      <Botao variante="secundario" onClick={aoCancelar}>Cancelar</Botao>
      <p className="w-full text-xs text-suave">Chave: {chaveDoSlot(d.diaSemana, d.hora)}. Mudar dia ou hora refaz as vagas futuras deste slot no cronograma; o que já tem peça fica onde está. Os slots geram carrossel; para publicar um Reel, use Importar vídeo.</p>
    </form>
  );
}

export function GradeEditavel({ conta, dsg }: { conta: Conta; dsg: EstadoDesigns }) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [editando, setEditando] = useState<string | "novo" | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [designEditando, setDesignEditando] = useState<string | null>(null); // id do slot com o seletor aberto
  const conf = useConfirmacao<string>(); // id do slot a desativar

  const carregar = useCallback(() => {
    api.slots(conta.id).then(setSlots, (e: unknown) => setErro(mensagemDe(e)));
  }, [conta.id]);
  useEffect(carregar, [carregar]);

  const rodar = async (f: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      await f();
      setEditando(null);
      setDesignEditando(null);
      conf.desarmar();
      setAviso(ok);
      carregar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  };

  if (!slots) return erro ? <Erro>{erro}</Erro> : <Carregando />;

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-filete">
        {slots.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 py-2">
            {editando === s.id ? (
              <FormSlot inicial={s} rotulo="Salvar" ocupado={ocupado} aoCancelar={() => setEditando(null)}
                aoEnviar={(d) => void rodar(() => api.editarSlot(s.id, { diaSemana: d.diaSemana, hora: d.hora, formato: d.formato, pilar: d.pilar }), "Slot salvo. Vagas do cronograma atualizadas.")} />
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className={`w-32 font-semibold ${s.ativo ? "" : "text-suave line-through"}`}>{DIAS_SEMANA[s.diaSemana]} {s.hora}</span>
                <span className="w-20 text-apoio">{s.formato}</span>
                <span className="min-w-32 flex-1 truncate">{s.pilar}</span>
                <Botao variante="secundario" disabled={ocupado || !dsg.carregado} aria-expanded={designEditando === s.id}
                  onClick={() => setDesignEditando(designEditando === s.id ? null : s.id)}>
                  Design: {designEfetivo(dsg.designs, dsg.padroes, conta.id, s.formato, s.designId)?.nome ?? "—"}
                </Botao>
                {!s.ativo && <span className="text-xs font-semibold text-suave">Desativado</span>}
                {(
                  <span className="flex gap-2">
                    <Botao variante="secundario" disabled={ocupado} onClick={() => setEditando(s.id)}>Editar</Botao>
                    {s.ativo ? (
                      <Botao variante="perigo" disabled={ocupado}
                        onClick={() => { if (conf.clicar(s.id)) void rodar(() => api.editarSlot(s.id, { ativo: false }), "Slot desativado. As vagas futuras saíram do cronograma."); }}>
                        {conf.armada === s.id ? "Confirmar: desativar?" : "Desativar"}
                      </Botao>
                    ) : (
                      <Botao variante="secundario" disabled={ocupado} onClick={() => void rodar(() => api.editarSlot(s.id, { ativo: true }), "Slot reativado. As vagas voltaram ao cronograma.")}>Reativar</Botao>
                    )}
                  </span>
                )}
              </div>
            )}
            {designEditando === s.id && editando !== s.id && (
              <div className="rounded-xl bg-fundo p-3.5">
                <SeletorDesign designs={dsg.designs} padroes={dsg.padroes} conta={conta.id} formato={s.formato} valor={s.designId}
                  desabilitado={ocupado} legenda="Design deste slot (vale toda semana)"
                  aoMudar={(id) => void rodar(() => api.designDoSlot(s.id, id), id ? "Design do slot salvo." : "Slot voltou a usar o padrão da conta.")} />
              </div>
            )}
          </li>
        ))}
      </ul>
      {(editando === "novo" ? (
        <FormSlot inicial={VAZIO} rotulo="Criar slot" ocupado={ocupado} aoCancelar={() => setEditando(null)}
          aoEnviar={(d) => void rodar(() => api.criarSlot(conta.id, d), "Slot criado. As vagas já aparecem no cronograma.")} />
      ) : (
        <div><Botao variante="secundario" onClick={() => setEditando("novo")}>Novo slot</Botao></div>
      ))}
      {aviso && <p role="status" className="text-sm text-ok">{aviso}</p>}
      {erro && <Erro>{erro}</Erro>}
    </div>
  );
}
