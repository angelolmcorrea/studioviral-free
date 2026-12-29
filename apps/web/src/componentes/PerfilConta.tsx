import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { ASSET_MAX_BYTES, avaliarContraste, DOC_MAX_BYTES, ASSINATURA_MAX, FICHA_MAX, FONTES, rotuloFaltando, tamanhoLegivel } from "../lib/perfil";
import type { FichaConta, IdentidadeConta, PerfilConta as Perfil } from "../lib/tipos";
import { Botao, CAMPO, Erro, mensagemDe } from "./ui";
import { useConfirmacao } from "./useConfirmacao";

const ID_VAZIA: IdentidadeConta = { corFundo: "#ffffff", corTexto: "#111111", corDestaque: "#c0392b", corDestaque2: "#1f5fa8", corNeutro: "#888888", fonteTitulo: "Archivo", fonteCorpo: "Archivo" };
const FICHA_VAZIA: FichaConta = { publico: "", tom: "", proibido: "", cta: "", idioma: "pt-BR" };
const CORES: Array<[keyof IdentidadeConta, string]> = [
  ["corFundo", "Fundo"], ["corTexto", "Texto"], ["corDestaque", "Destaque"], ["corDestaque2", "Destaque 2"], ["corNeutro", "Neutro (texto de apoio)"],
];
const CAMPOS_FICHA: Array<[Exclude<keyof FichaConta, "assinatura">, string]> = [
  ["publico", "Público"], ["tom", "Tom de voz"], ["proibido", "Assuntos proibidos"], ["cta", "Chamada (CTA) padrão"], ["idioma", "Idioma e registro"],
];
// Botão secundário que abre o seletor; o input fica escondido (sr-only), como em FormDesign.
function BotaoArquivo({ rotulo, aria, accept, multiple, disabled, aoEscolher }: {
  rotulo: string; aria: string; accept: string; multiple?: boolean; disabled: boolean; aoEscolher: (f: FileList | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Botao variante="secundario" disabled={disabled} onClick={() => ref.current?.click()}>{rotulo}</Botao>
      <input ref={ref} type="file" accept={accept} multiple={multiple} disabled={disabled} className="sr-only" tabIndex={-1} aria-label={aria}
        onChange={(e) => aoEscolher(e.target.files)} />
    </>
  );
}

const SUB = "m-0 mb-2 text-sm font-semibold";

export function PerfilConta({ contaId }: { contaId: string }) {
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [ident, setIdent] = useState<IdentidadeConta>(ID_VAZIA);
  const [ficha, setFicha] = useState<FichaConta>(FICHA_VAZIA);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const conf = useConfirmacao<string>();
  const pedirConfirmacao = (alvo: string, fn: () => Promise<unknown>, ok: string) => {
    if (!conf.clicar(alvo)) return;
    conf.desarmar();
    void acao(fn, ok);
  };

  const carregar = async () => {
    try {
      const p = await api.perfil(contaId);
      setPerfil(p);
      setIdent(p.identidade ?? ID_VAZIA);
      setFicha(p.ficha ?? FICHA_VAZIA);
    } catch (e) { setErro(mensagemDe(e)); }
  };
  useEffect(() => { void carregar(); }, [contaId]);

  const acao = async (fn: () => Promise<unknown>, ok: string) => {
    setOcupado(true); setErro(null); setAviso(null);
    try { await fn(); await carregar(); setAviso(ok); } catch (e) { setErro(mensagemDe(e)); } finally { setOcupado(false); }
  };

  const pares = avaliarContraste(ident);
  const podeSalvar = pares.every((p) => p.ok) && Object.values(ficha).every((v) => v.trim().length > 0);

  const carregarMd = async (arquivos: FileList | null) => {
    if (!arquivos) return;
    for (const f of Array.from(arquivos)) {
      if (f.size > DOC_MAX_BYTES) { setErro(`${f.name} passa de 64 KB`); return; }
    }
    await acao(async () => {
      const base = perfil?.documentos.length ?? 0;
      for (const [i, f] of Array.from(arquivos).entries()) await api.criarDocumento(contaId, f.name.replace(/\.md$/i, ""), await f.text(), base + i);
    }, "Documento carregado");
  };

  const enviarImagem = async (tipo: "logo" | "avatar" | "fundo", arquivos: FileList | null) => {
    const f = arquivos?.[0];
    if (!f) return;
    if (f.size > ASSET_MAX_BYTES) { setErro("imagem acima de 5 MB"); return; }
    await acao(() => api.enviarAsset(contaId, tipo, f), "Imagem enviada");
  };

  if (!perfil) return erro ? <Erro>{erro}</Erro> : <p className="text-sm text-suave">Carregando...</p>;
  const logo = perfil.assets.find((a) => a.tipo === "logo");
  const avatar = perfil.assets.find((a) => a.tipo === "avatar");
  const fundos = perfil.assets.filter((a) => a.tipo === "fundo");

  return (
    <div className="flex flex-col gap-6" data-testid={`perfil-${contaId}`}>
      {!perfil.completo && <p className="m-0 text-sm text-alerta-texto">{rotuloFaltando(perfil.faltando)}</p>}

      <section>
        <h3 className={SUB}>Identidade</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {CORES.map(([k, rot]) => (
            <label key={k} className="flex flex-col gap-1 text-xs">
              {rot}
              <input type="color" aria-label={`Cor ${rot}`} value={ident[k]} disabled={ocupado} className="h-11 w-full cursor-pointer rounded-xl border border-borda"
                onChange={(e) => setIdent({ ...ident, [k]: e.target.value })} />
              <input type="text" aria-label={`Hex ${rot}`} value={ident[k]} disabled={ocupado} className={`${CAMPO} text-xs`}
                onChange={(e) => setIdent({ ...ident, [k]: e.target.value })} />
            </label>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {(["fonteTitulo", "fonteCorpo"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1 text-xs">
              {k === "fonteTitulo" ? "Fonte do título" : "Fonte do corpo"}
              <select value={ident[k]} disabled={ocupado} className={CAMPO} onChange={(e) => setIdent({ ...ident, [k]: e.target.value })}>
                {FONTES.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </label>
          ))}
        </div>
        <div className="mt-3 rounded-xl p-4" style={{ background: ident.corFundo, color: ident.corTexto }} aria-label="Amostra">
          <p className="m-0 text-xl font-bold" style={{ fontFamily: ident.fonteTitulo }}>Título de exemplo <span style={{ color: ident.corDestaque }}>com destaque</span></p>
          <p className="m-0 mt-1 text-sm" style={{ fontFamily: ident.fonteCorpo }}>Texto do corpo. <span style={{ color: ident.corDestaque2 }}>Destaque 2</span> · <span style={{ color: ident.corNeutro }}>neutro</span></p>
        </div>
        <ul className="m-0 mt-2 list-none p-0 text-xs">
          {pares.map((p) => (
            <li key={p.nome} className={p.ok ? "text-suave" : "text-erro"}>{p.nome}: {p.razao.toFixed(2)}:1 (mínimo {p.minimo}:1){p.ok ? "" : " — reprova"}</li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className={SUB}>Ficha de conteúdo</h3>
        <p className="m-0 mb-2 text-xs text-suave">Entra em todo pedido da conta, em qualquer design.</p>
        {CAMPOS_FICHA.map(([k, rot]) => (
          <label key={k} className="mb-3 flex flex-col gap-1 text-xs">
            {rot}
            <textarea value={ficha[k]} maxLength={FICHA_MAX} rows={2} disabled={ocupado} className={`${CAMPO} py-2`}
              onChange={(e) => setFicha({ ...ficha, [k]: e.target.value })} />
            <span className="text-apoio">{ficha[k].length}/{FICHA_MAX}</span>
          </label>
        ))}
        <label className="mb-3 flex flex-col gap-1 text-xs">
          Assinatura do rodapé (opcional)
          <input value={ficha.assinatura ?? ""} maxLength={ASSINATURA_MAX} disabled={ocupado} className={CAMPO}
            onChange={(e) => setFicha({ ...ficha, assinatura: e.target.value })} />
          <span className="text-apoio">{(ficha.assinatura ?? "").length}/{ASSINATURA_MAX} · sem ela, o rodapé mostra o @ da conta</span>
        </label>
        <Botao disabled={ocupado || !podeSalvar} onClick={() => void acao(() => api.salvarPerfil(contaId, ident, ficha), "Perfil salvo")}>Salvar identidade e ficha</Botao>
      </section>

      <section>
        <h3 className={SUB}>Documentos</h3>
        <ul className="m-0 mb-2 list-none p-0">
          {perfil.documentos.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 border-b border-filete py-2 text-sm">
              <span className="[overflow-wrap:anywhere]">{d.titulo} <span className="text-xs text-suave">({tamanhoLegivel(d.bytes)})</span></span>
              <Botao variante="perigo" disabled={ocupado} aria-label={conf.armada === `doc:${d.id}` ? `Confirmar remoção de ${d.titulo}` : `Remover ${d.titulo}`}
                onClick={() => pedirConfirmacao(`doc:${d.id}`, () => api.removerDocumento(contaId, d.id), "Documento removido")}>
                {conf.armada === `doc:${d.id}` ? "Confirmar remoção?" : "Remover"}
              </Botao>
            </li>
          ))}
        </ul>
        <BotaoArquivo rotulo="Carregar .md" aria="Carregar documento" accept=".md,text/markdown" multiple disabled={ocupado} aoEscolher={(f) => void carregarMd(f)} />
      </section>

      <section>
        <h3 className={SUB}>Imagens</h3>
        {([["logo", "Logo", logo], ["avatar", "Avatar", avatar]] as const).map(([tipo, rot, a]) => (
          <div key={tipo} className="mb-3 flex items-center gap-3 text-sm">
            <span className="w-16">{rot}</span>
            {a ? <img src={api.urlAsset(contaId, a.id)} alt={rot} className="h-12 w-12 rounded border border-borda object-contain" /> : <span className="text-xs text-suave">nenhum</span>}
            <BotaoArquivo rotulo={a ? "Trocar" : "Enviar"} aria={`Enviar ${rot}`} accept="image/png,image/jpeg,image/webp" disabled={ocupado} aoEscolher={(f) => void enviarImagem(tipo, f)} />
          </div>
        ))}
        <p className="m-0 mb-2 text-sm">Fundos ({fundos.length}/60)</p>
        <div className="mb-2 flex flex-wrap gap-2">
          {fundos.map((f) => (
            <button key={f.id} type="button" disabled={ocupado} aria-label={conf.armada === `fundo:${f.id}` ? "Confirmar remoção do fundo" : "Remover fundo"}
              className={`relative rounded border p-0 ${conf.armada === `fundo:${f.id}` ? "border-erro" : "border-borda"}`}
              onClick={() => pedirConfirmacao(`fundo:${f.id}`, () => api.removerAsset(contaId, f.id), "Fundo removido")}>
              <img src={api.urlAsset(contaId, f.id)} alt="Fundo" className="block h-14 w-14 object-cover" />
              {conf.armada === `fundo:${f.id}` && <span className="absolute inset-0 flex items-center justify-center bg-cartao/90 text-xs font-semibold text-erro">Remover?</span>}
            </button>
          ))}
        </div>
        <BotaoArquivo rotulo="Enviar fundo" aria="Enviar fundo" accept="image/png,image/jpeg,image/webp" disabled={ocupado} aoEscolher={(f) => void enviarImagem("fundo", f)} />
      </section>

      {aviso && <p role="status" className="m-0 text-sm text-ok">{aviso}</p>}
      {erro && <Erro>{erro}</Erro>}
    </div>
  );
}
