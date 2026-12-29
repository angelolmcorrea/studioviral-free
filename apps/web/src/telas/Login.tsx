import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { Botao, CAMPO, Erro, mensagemDe } from "../componentes/ui";

export function Login({ aoEntrar }: { aoEntrar: () => void }) {
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      await api.login(login, senha);
      aoEntrar();
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <main className="mx-auto mt-16 max-w-sm px-4 pb-10 sm:mt-24">
      <h1 className="m-0 mb-7 text-[clamp(34px,9vw,52px)] leading-[1.05] font-normal tracking-[-0.035em]">
        StudioViral
      </h1>
      <form onSubmit={enviar} className="flex flex-col gap-4 rounded-[24px] border border-filete bg-cartao shadow-cartao p-[22px]">
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Usuário
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" required className={CAMPO} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Senha
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required className={CAMPO} />
        </label>
        {erro && <Erro>{erro}</Erro>}
        <Botao type="submit" disabled={enviando}>
          {enviando ? "Entrando…" : "Entrar"}
        </Botao>
      </form>
    </main>
  );
}
