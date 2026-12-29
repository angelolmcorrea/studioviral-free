import { useState, type CSSProperties, type FormEvent } from "react";
import { api } from "../lib/api";
import { validarTokenForm } from "../lib/formularios";
import { CAMPO, Botao, Erro, mensagemDe } from "./ui";

// O token só existe neste estado até o envio; depois do envio (ok ou erro) o campo é limpo.
export function FormToken({ contaId, aoImportar }: { contaId: string; aoImportar: () => Promise<void> }) {
  const [aberto, setAberto] = useState(false);
  const [token, setToken] = useState("");
  const [dias, setDias] = useState("60");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const v = validarTokenForm(token, dias);
    if (v.erro) return setErro(v.erro);
    setEnviando(true);
    setErro(null);
    try {
      const r = await api.importarToken(contaId, v.token, v.dias);
      setAviso(`Token importado; vence em ${new Date(r.expiraEm).toLocaleDateString("pt-BR")}.`);
      setAberto(false);
      setDias("60");
      try {
        await aoImportar();
      } catch {
        setErro("Gravado, mas não consegui recarregar a lista: recarregue a página.");
      }
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setToken("");
      setEnviando(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {aviso && <p role="status" className="text-sm text-ok">{aviso}</p>}
      {erro && <Erro>{erro}</Erro>}
      {!aberto ? (
        <Botao variante="secundario" className="self-start" onClick={() => { setAberto(true); setAviso(null); }}>Importar token</Botao>
      ) : (
        <form onSubmit={enviar} className="flex max-w-md flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Token da Meta
            <input type="text" name="token-meta" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" required style={{ WebkitTextSecurity: "disc" } as CSSProperties} className={`${CAMPO} font-mono`} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Dias para vencer
            <input value={dias} onChange={(e) => setDias(e.target.value)} inputMode="numeric" autoComplete="off" className={CAMPO} />
          </label>
          <p className="text-xs text-suave">60 vale para um token recém-gerado. Se ele já tem idade (por exemplo, gerado há 11 dias), informe 60 menos a idade.</p>
          <div className="flex gap-2">
            <Botao type="submit" disabled={enviando}>{enviando ? "Validando na Meta…" : "Importar"}</Botao>
            <Botao variante="secundario" onClick={() => { setAberto(false); setToken(""); setErro(null); }}>Cancelar</Botao>
          </div>
        </form>
      )}
    </div>
  );
}
