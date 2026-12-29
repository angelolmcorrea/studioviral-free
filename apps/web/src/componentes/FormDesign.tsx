import { useId, useRef, useState, type FormEvent } from "react";
import { bytesUtf8, conferirArquivoMd, decodificarMd, MD_MAX_BYTES } from "../lib/designs";
import type { Conta, CoresDesign, DadosDesign, ExigenciaDesign, FontesDesign } from "../lib/tipos";
import { CAMPO, Botao, Erro } from "./ui";

const EXIGENCIAS: Array<{ id: ExigenciaDesign; rotulo: string }> = [{ id: "avatar", rotulo: "Avatar" }, { id: "logo", rotulo: "Logo" }, { id: "fundos", rotulo: "Fundos" }];
const ROTULO = "flex flex-col gap-1 text-sm font-semibold";

export function FormDesign({ inicial, contas, rotulo, ocupado, aoEnviar, aoCancelar }: {
  inicial: DadosDesign; contas: Conta[]; rotulo: string; ocupado: boolean;
  aoEnviar: (d: DadosDesign) => void; aoCancelar: () => void;
}) {
  const [nome, setNome] = useState(inicial.nome);
  const [descricao, setDescricao] = useState(inicial.descricao);
  const [md, setMd] = useState(inicial.instrucoesMd);
  const [todas, setTodas] = useState(inicial.contasPermitidas === null);
  const [marcadas, setMarcadas] = useState<string[]>(inicial.contasPermitidas ?? []);
  const [cores, setCores] = useState<CoresDesign>(inicial.cores);
  const [fontes, setFontes] = useState<FontesDesign>(inicial.fontes);
  const [exige, setExige] = useState<ExigenciaDesign[]>(inicial.exige);
  const [erro, setErro] = useState<string | null>(null);
  const [avisoArquivo, setAvisoArquivo] = useState<string | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const idMd = useId();
  const bytes = bytesUtf8(md);

  const carregarArquivo = async (arq: File | undefined) => {
    if (!arq) return;
    setErro(null);
    setAvisoArquivo(null);
    const problema = conferirArquivoMd(arq);
    if (problema) return setErro(problema);
    const r = decodificarMd(new Uint8Array(await arq.arrayBuffer()));
    if ("erro" in r) return setErro(r.erro);
    setMd(r.texto);
    setAvisoArquivo(`Instruções preenchidas com ${arq.name}.`);
  };

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) return setErro("Informe o nome.");
    if (bytes > MD_MAX_BYTES) return setErro("As instruções passam de 32 KB.");
    if (!todas && marcadas.length === 0) return setErro("Marque ao menos uma conta, ou deixe \"Todas as contas\".");
    setErro(null);
    aoEnviar({
      nome: nome.trim(), descricao: descricao.trim(), motor: "carrossel", formato: "carrossel", instrucoesMd: md,
      contasPermitidas: todas ? null : marcadas, cores, fontes, exige,
    });
  };

  return (
    <form onSubmit={enviar} aria-label={rotulo} className="flex max-w-2xl flex-col gap-3.5 rounded-xl bg-fundo p-3.5">
      <h3 className="m-0 text-base font-medium">{rotulo}</h3>
      <label className={ROTULO}>
        Nome
        <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={60} required autoComplete="off" className={CAMPO} />
      </label>
      <label className={ROTULO}>
        Descrição
        <input value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={300} autoComplete="off" className={CAMPO} />
      </label>
      <div className="grid gap-3.5 sm:grid-cols-2">
        <label className={ROTULO}>
          Cores
          <select value={cores} onChange={(e) => setCores(e.target.value as CoresDesign)} className={CAMPO}>
            <option value="conta">Da conta</option>
            <option value="so_destaque">Só o destaque da conta</option>
            <option value="design">Do design</option>
          </select>
        </label>
        <label className={ROTULO}>
          Fontes
          <select value={fontes} onChange={(e) => setFontes(e.target.value as FontesDesign)} className={CAMPO}>
            <option value="conta">Da conta</option>
            <option value="design">Do design</option>
          </select>
        </label>
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="mb-1 p-0 text-sm font-semibold">A conta precisa ter</legend>
        {EXIGENCIAS.map((x) => (
          <label key={x.id} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={exige.includes(x.id)}
              onChange={(e) => setExige((v) => (e.target.checked ? [...v, x.id] : v.filter((y) => y !== x.id)))} className="h-4 w-4" />
            {x.rotulo}
          </label>
        ))}
      </fieldset>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="mb-1 p-0 text-sm font-semibold">Contas permitidas</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={todas} onChange={(e) => setTodas(e.target.checked)} className="h-4 w-4" />
          Todas as contas
        </label>
        {!todas && contas.map((c) => (
          <label key={c.id} className="flex min-h-11 items-center gap-2 pl-6 text-sm">
            <input type="checkbox" checked={marcadas.includes(c.id)}
              onChange={(e) => setMarcadas((m) => (e.target.checked ? [...m, c.id] : m.filter((x) => x !== c.id)))} className="h-4 w-4" />
            {c.nome} <span className="text-suave">@{c.handle}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1">
        <label htmlFor={idMd} className="text-sm font-semibold">Instruções em Markdown</label>
        <textarea id={idMd} value={md} onChange={(e) => setMd(e.target.value)} rows={12} spellCheck={false}
          aria-describedby={`${idMd}-info`} className={`${CAMPO} py-2 font-mono text-xs leading-relaxed`} />
        <div id={`${idMd}-info`} className="flex flex-wrap items-center justify-between gap-2">
          <span className={`text-xs ${bytes > MD_MAX_BYTES ? "text-erro" : "text-apoio"}`}>{bytes} de {MD_MAX_BYTES} bytes</span>
          <Botao variante="secundario" onClick={() => arquivo.current?.click()}>Carregar arquivo .md</Botao>
          <input ref={arquivo} type="file" accept=".md,.markdown,.txt" className="sr-only" tabIndex={-1} aria-label="Arquivo de instruções (.md ou .txt)"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void carregarArquivo(f); }} />
        </div>
        <p className="m-0 text-sm text-apoio">Este texto é enviado ao agente que produz a peça. Use só conteúdo em que você confia.</p>
        {avisoArquivo && <p role="status" className="m-0 text-sm text-ok">{avisoArquivo}</p>}
      </div>
      {erro && <Erro>{erro}</Erro>}
      <div className="flex flex-wrap gap-2">
        <Botao type="submit" disabled={ocupado}>{ocupado ? "Salvando..." : "Salvar"}</Botao>
        <Botao variante="secundario" onClick={aoCancelar} disabled={ocupado}>Cancelar</Botao>
      </div>
    </form>
  );
}
