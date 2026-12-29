import { Botao } from "./ui";

// Formulário de dia e hora de São Paulo, usado por "Reprogramar" e por "Gerar de novo" quando o horário original não dá mais tempo.
export function FormHorario({ aviso, rotulo, dia, diaMin, hora, setDia, setHora, ocupado, aoEnviar }: {
  aviso?: string; rotulo: string; dia: string; diaMin: string; hora: string;
  setDia: (v: string) => void; setHora: (v: string) => void; ocupado: boolean; aoEnviar: () => void;
}) {
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        aoEnviar();
      }}
    >
      {aviso && <p className="text-sm text-apoio">{aviso}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Dia
          <input type="date" value={dia} min={diaMin} onChange={(e) => setDia(e.target.value)} required className="min-h-11 rounded-xl border border-borda bg-cartao px-3 font-normal" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Hora (Brasília)
          <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} required className="min-h-11 rounded-xl border border-borda bg-cartao px-3 font-normal" />
        </label>
        <Botao type="submit" disabled={ocupado}>{rotulo}</Botao>
      </div>
    </form>
  );
}
