import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { gerarSenha, validarLogin, validarSenhaProvisoria } from "../lib/formularios";
import type { Eu, UsuarioPainel } from "../lib/tipos";
import { CAMPO, Botao, Cartao, Carregando, Chip, Erro, Titulo, mensagemDe } from "../componentes/ui";
import { useConfirmacao } from "../componentes/useConfirmacao";

const quando = (iso: string): string => new Date(iso).toLocaleDateString("pt-BR");

export function TelaUsuarios({ eu }: { eu: Eu }) {
  const [lista, setLista] = useState<UsuarioPainel[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // A senha provisória aparece uma vez, aqui, para quem criou repassar; nunca é guardada em outro lugar.
  const [entregue, setEntregue] = useState<{ login: string; senha: string } | null>(null);
  const conf = useConfirmacao<string>();

  const carregar = useCallback(() => {
    api.usuarios().then(setLista).catch((e: unknown) => setErro(mensagemDe(e)));
  }, []);
  useEffect(carregar, [carregar]);

  const [login, setLogin] = useState("");
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState("");
  // Senha de quem age: exigida para criar, redefinir e remover; limpa depois de cada ação.
  const [suaSenha, setSuaSenha] = useState("");
  const [enviando, setEnviando] = useState(false);
  // Id do usuário com requisição em andamento: trava os botões de todas as linhas.
  const [agindo, setAgindo] = useState<string | null>(null);

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    const problema = validarLogin(login.trim().toLowerCase()) ?? validarSenhaProvisoria(senha) ?? (nome.trim() ? null : "Nome obrigatório.");
    if (problema) return setErro(problema);
    if (!suaSenha) return setErro("Digite a sua senha para confirmar.");
    setEnviando(true);
    setErro(null);
    try {
      const u = await api.criarUsuario(login.trim().toLowerCase(), nome.trim(), senha, suaSenha);
      setEntregue({ login: u.login, senha });
      setLogin("");
      setNome("");
      setSenha("");
      setSuaSenha("");
      carregar();
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setEnviando(false);
    }
  };

  const redefinir = async (u: UsuarioPainel) => {
    if (!suaSenha) return setErro("Digite a sua senha para confirmar.");
    if (!conf.clicar(`redefinir:${u.id}`)) return;
    setErro(null);
    setAgindo(u.id);
    const nova = gerarSenha(); // só depois da confirmação
    try {
      await api.redefinirSenhaDe(u.id, nova, suaSenha);
      conf.desarmar();
      setEntregue({ login: u.login, senha: nova });
      setSuaSenha("");
      carregar();
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setAgindo(null);
    }
  };

  const remover = async (u: UsuarioPainel) => {
    if (!suaSenha) return setErro("Digite a sua senha para confirmar.");
    if (!conf.clicar(`remover:${u.id}`)) return;
    setErro(null);
    setAgindo(u.id);
    try {
      await api.removerUsuario(u.id, suaSenha);
      conf.desarmar();
      setSuaSenha("");
      carregar();
    } catch (x) {
      setErro(mensagemDe(x));
    } finally {
      setAgindo(null);
    }
  };

  if (!lista && !erro) return <Carregando />;
  return (
    <div className="flex min-w-0 flex-col gap-7">
      <Titulo className="mb-0" sobre="Configuração" texto="Quem entra no painel. Todos os usuários têm o mesmo poder.">Usuários</Titulo>
      {erro && <Erro>{erro}</Erro>}
      {entregue && (
        <p role="status" className="rounded-xl border border-ok/40 bg-chip-ok-fundo px-4 py-3.5 text-sm [overflow-wrap:anywhere]">
          Senha provisória de <strong>{entregue.login}</strong>: <code className="font-mono font-semibold">{entregue.senha}</code>. Anote agora: ela não será mostrada de novo. No primeiro acesso o sistema pede a troca.
        </p>
      )}
      <Cartao titulo="Sua senha">
        <form onSubmit={(e) => e.preventDefault()}>
          <input type="text" autoComplete="username" value={eu.login} readOnly hidden />
          <label className="flex max-w-md flex-col gap-1 text-sm font-semibold">
            Sua senha
            <input type="password" value={suaSenha} onChange={(e) => setSuaSenha(e.target.value)} autoComplete="current-password" className={CAMPO} />
          </label>
        </form>
        <p className="mt-2 text-sm text-suave">Pedimos a sua senha para confirmar ações que dão ou tiram acesso.</p>
      </Cartao>
      <Cartao titulo="Usuários do painel">
        <ul className="m-0 flex list-none flex-col divide-y divide-filete border-t border-filete p-0">
          {(lista ?? []).map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <strong>{u.login}</strong> · {u.nome} · criado em {quando(u.criadoEm)}
                {u.trocarSenha && <Chip tom="alerta" className="ml-2">aguardando troca de senha</Chip>}
                {u.id === eu.id && <span className="ml-2 text-suave">(você)</span>}
              </span>
              {u.id !== eu.id && (
                <span className="flex flex-wrap gap-2">
                  <Botao variante="secundario" disabled={agindo !== null} aria-label={conf.armada === `redefinir:${u.id}` ? `Confirmar redefinição de ${u.login}` : `Redefinir senha de ${u.login}`} onClick={() => void redefinir(u)}>
                    {conf.armada === `redefinir:${u.id}` ? "Confirmar redefinição?" : "Redefinir senha"}
                  </Botao>
                  <Botao variante="perigo" disabled={agindo !== null} aria-label={conf.armada === `remover:${u.id}` ? `Confirmar remoção de ${u.login}` : `Remover ${u.login}`} onClick={() => void remover(u)}>
                    {conf.armada === `remover:${u.id}` ? "Confirmar remoção?" : "Remover"}
                  </Botao>
                </span>
              )}
            </li>
          ))}
        </ul>
      </Cartao>
      <Cartao titulo="Novo usuário">
        <form onSubmit={criar} className="flex max-w-md flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Login
            <input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="off" required className={CAMPO} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Nome
            <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="off" required className={CAMPO} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Senha provisória
            <input value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="off" required className={`${CAMPO} font-mono`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Botao variante="secundario" onClick={() => setSenha(gerarSenha())}>Gerar senha</Botao>
            <Botao type="submit" disabled={enviando}>{enviando ? "Criando…" : "Criar usuário"}</Botao>
          </div>
        </form>
      </Cartao>
    </div>
  );
}
