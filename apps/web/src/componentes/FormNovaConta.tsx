import { useState, type CSSProperties, type FormEvent } from "react";
import { api } from "../lib/api";
import { validarContaNova, validarTokenForm } from "../lib/formularios";
import { CAMPO, Botao, Cartao, Erro, mensagemDe } from "./ui";

// Conta só de TikTok: sem token da Meta. Depois de criada, o botão "Conectar TikTok" do cartão faz o OAuth.
function FormNovaContaTikTok({ aoCriar }: { aoCriar: () => Promise<void> }) {
  const [aberto, setAberto] = useState(false);
  const [id, setId] = useState("");
  const [nome, setNome] = useState("");
  const [cor, setCor] = useState("#00A3C4");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const problema = validarContaNova(id, nome, cor);
    if (problema) return setErro(problema);
    setEnviando(true);
    setErro(null);
    try {
      await api.criarContaTikTok({ id, nome: nome.trim(), cor });
      setAviso("Conta TikTok criada, desligada e sem grade. Abra o cartão dela e clique em Conectar TikTok.");
      setAberto(false);
      setId("");
      setNome("");
      try {
        await aoCriar();
      } catch {
        setErro("Gravado, mas não consegui recarregar a lista: recarregue a página.");
      }
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="mt-4 flex flex-col gap-3">
      {aviso && <p role="status" className="text-sm text-ok">{aviso}</p>}
      {erro && <Erro>{erro}</Erro>}
      {!aberto ? (
        <Botao variante="secundario" onClick={() => { setAberto(true); setAviso(null); }}>Adicionar conta só de TikTok</Botao>
      ) : (
        <form onSubmit={enviar} className="flex max-w-md flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Id da conta (a-z, 0-9, hífen)
            <input value={id} onChange={(e) => setId(e.target.value.toLowerCase())} autoComplete="off" required className={CAMPO} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Nome
            <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="off" required className={CAMPO} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Cor
            <input value={cor} onChange={(e) => setCor(e.target.value)} autoComplete="off" className={`${CAMPO} font-mono`} />
          </label>
          <div className="flex gap-2">
            <Botao type="submit" disabled={enviando}>{enviando ? "Criando…" : "Criar conta TikTok"}</Botao>
            <Botao variante="secundario" onClick={() => { setAberto(false); setErro(null); }}>Cancelar</Botao>
          </div>
        </form>
      )}
    </div>
  );
}

export function FormNovaConta({ aoCriar }: { aoCriar: () => Promise<void> }) {
  const [aberto, setAberto] = useState(false);
  const [token, setToken] = useState("");
  const [dias, setDias] = useState("60");
  const [id, setId] = useState("");
  const [nome, setNome] = useState("");
  const [cor, setCor] = useState("#00A3C4");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const t = validarTokenForm(token, dias);
    const problema = t.erro ?? validarContaNova(id, nome, cor);
    if (problema) return setErro(problema);
    setEnviando(true);
    setErro(null);
    try {
      const c = await api.criarConta({ token: t.token, dias: t.dias, id, nome: nome.trim(), cor });
      setAviso(`Conta @${c.handle} criada, desligada e sem grade. Preencha o perfil, monte a grade e só então mude o modo.`);
      setAberto(false);
      setDias("60");
      setId("");
      setNome("");
      try {
        await aoCriar();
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
    <Cartao titulo="Nova conta">
      {aviso && <p role="status" className="mb-3 text-sm text-ok">{aviso}</p>}
      {erro && <div className="mb-3"><Erro>{erro}</Erro></div>}
      {!aberto ? (
        <Botao variante="secundario" onClick={() => { setAberto(true); setAviso(null); }}>Adicionar conta do Instagram</Botao>
      ) : (
        <form onSubmit={enviar} className="flex max-w-md flex-col gap-3">
          <p className="text-xs text-apoio">O handle e o identificador do Instagram vêm da Meta, a partir do token. A conta nasce desligada e sem grade.</p>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Token da Meta
            <input type="text" name="token-meta" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" required style={{ WebkitTextSecurity: "disc" } as CSSProperties} className={`${CAMPO} font-mono`} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Dias para vencer
            <input value={dias} onChange={(e) => setDias(e.target.value)} inputMode="numeric" autoComplete="off" className={CAMPO} />
          </label>
          <p className="text-xs text-suave">60 vale para um token recém-gerado. Se ele já tem idade (por exemplo, gerado há 11 dias), informe 60 menos a idade.</p>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Id da conta (a-z, 0-9, hífen)
            <input value={id} onChange={(e) => setId(e.target.value.toLowerCase())} autoComplete="off" required className={CAMPO} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Nome
            <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="off" required className={CAMPO} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Cor
            <input value={cor} onChange={(e) => setCor(e.target.value)} autoComplete="off" className={`${CAMPO} font-mono`} />
          </label>
          <div className="flex gap-2">
            <Botao type="submit" disabled={enviando}>{enviando ? "Validando na Meta…" : "Criar conta"}</Botao>
            <Botao variante="secundario" onClick={() => { setAberto(false); setToken(""); setErro(null); }}>Cancelar</Botao>
          </div>
        </form>
      )}
      <FormNovaContaTikTok aoCriar={aoCriar} />
    </Cartao>
  );
}
