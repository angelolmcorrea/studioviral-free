import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { validarSenhaNova } from "../lib/formularios";
import { CAMPO, Botao, Cartao, Erro, Titulo, mensagemDe } from "../componentes/ui";

export function FormTrocarSenha({ login, aoTrocar, aoIniciar }: { login: string; aoTrocar: () => void; aoIniciar?: () => void }) {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [repetida, setRepetida] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const problema = validarSenhaNova(nova, atual, repetida);
    if (problema) return setErro(problema);
    setEnviando(true);
    setErro(null);
    aoIniciar?.();
    try {
      await api.trocarSenha(atual, nova);
      setAtual("");
      setNova("");
      setRepetida("");
      aoTrocar();
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <input type="text" autoComplete="username" value={login} readOnly hidden />
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Senha atual
        <input type="password" value={atual} onChange={(e) => setAtual(e.target.value)} autoComplete="current-password" required className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Nova senha
        <input type="password" value={nova} onChange={(e) => setNova(e.target.value)} autoComplete="new-password" required className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Repita a nova senha
        <input type="password" value={repetida} onChange={(e) => setRepetida(e.target.value)} autoComplete="new-password" required className={CAMPO} />
      </label>
      <p className="text-xs text-suave">Mínimo de 16 caracteres. Trocar a senha encerra as suas outras sessões.</p>
      {erro && <Erro>{erro}</Erro>}
      <Botao type="submit" disabled={enviando}>{enviando ? "Trocando…" : "Trocar senha"}</Botao>
    </form>
  );
}

// Tela cheia, sem menu: é tudo que um usuário com senha provisória enxerga.
export function TrocarSenhaObrigatoria({ nome, login, aoTrocar, aoSair }: { nome: string; login: string; aoTrocar: () => void; aoSair: () => void }) {
  return (
    <main className="mx-auto mt-16 max-w-sm px-4 pb-10 sm:mt-24">
      <h1 className="m-0 mb-3 text-[clamp(34px,9vw,52px)] leading-[1.05] font-normal tracking-[-0.035em]">Troque a senha</h1>
      <p className="mb-7 text-base text-apoio">Olá, {nome}. A senha que você recebeu é provisória: defina a sua para continuar.</p>
      <div className="rounded-[24px] border border-filete bg-cartao shadow-cartao p-[22px]">
        <FormTrocarSenha login={login} aoTrocar={aoTrocar} />
      </div>
      <button type="button" onClick={aoSair} className="mt-4 min-h-11 px-2 text-xs underline">Sair</button>
    </main>
  );
}

export function TelaMinhaSenha({ login }: { login: string }) {
  const [feito, setFeito] = useState(false);
  return (
    <div className="flex max-w-md min-w-0 flex-col gap-7">
      <Titulo className="mb-0" sobre="Configuração" texto="Mude a senha do seu usuário.">Minha senha</Titulo>
      <Cartao>
        <FormTrocarSenha login={login} aoTrocar={() => setFeito(true)} aoIniciar={() => setFeito(false)} />
        {feito && <p role="status" className="mt-4 text-sm text-ok">Senha trocada. As outras sessões foram encerradas.</p>}
      </Cartao>
    </div>
  );
}
