import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

// Fotos do Wikimedia Commons para os slides que pedem imagem (capa, impacto e final), pela API pública.
// Só entra licença que permite uso comercial e edição (domínio público, CC0, CC BY, CC BY-SA), sempre com crédito.

export interface ImagemBaixada { arquivo: string; credito: string }
export interface Candidata { titulo: string; url: string; mime: string; largura: number; altura: number; licenca: string; autor: string }

const API = "https://commons.wikimedia.org/w/api.php";
const HOST_IMAGEM = "upload.wikimedia.org";
const AGENTE = "StudioViralFree/0.1 (gerador de carrossel)";
const MIN_LADO = 600;
const LARGURA_BAIXADA = 1600;
const MAX_BYTES = 6 * 1024 * 1024;
const POR_SLIDE = 3;
const TERMOS_POR_SLIDE = 2;
const FALHAS_SEGUIDAS = 2;
const AUTOR_MAX = 60;

export function licencaPermitida(l: string): boolean {
  const t = l.trim().toLowerCase().replace(/[-_]+/g, " ");
  if (/^(public domain|pd\b|cc0|cc zero)/.test(t)) return true;
  // CC BY e CC BY-SA passam; NC (não comercial) e ND (sem derivados) nunca.
  return /^cc by( sa)?( \d|$)/.test(t);
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

// Metadado do Commons vem em HTML: tira as marcas, decodifica entidades e corta em fronteira de palavra.
export function textoSimples(bruto: string, max: number): string {
  let t = bruto
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#(\d{1,7})|([a-z]{2,6}));/gi, (m, dec?: string, nome?: string) => {
      if (nome) return ENTIDADES[nome.toLowerCase()] ?? m;
      const cp = Number(dec);
      return cp > 31 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
    })
    .replace(/[\p{Cc}<>{}]/gu, " ").replace(/\s+/g, " ").trim();
  if (t.length > max) {
    const corte = t.slice(0, max + 1);
    const fim = corte.lastIndexOf(" ");
    t = (fim > 0 ? corte.slice(0, fim) : t.slice(0, max)).trim();
  }
  return t;
}

export function creditoDe(c: Pick<Candidata, "autor" | "licenca">): string {
  const autor = /unknown author/i.test(c.autor) ? "" : textoSimples(c.autor, AUTOR_MAX);
  return `${autor || "autor desconhecido"} (${textoSimples(c.licenca, 30)}), Wikimedia Commons`;
}

interface PaginaApi {
  title?: string; index?: number;
  imageinfo?: Array<{ width?: number; height?: number; mime?: string; url?: string; thumburl?: string; extmetadata?: Record<string, { value?: unknown }> }>;
}

export function lerCandidatas(json: unknown): Candidata[] {
  const paginas = Object.values((json as { query?: { pages?: Record<string, PaginaApi> } } | null)?.query?.pages ?? {});
  const r: Candidata[] = [];
  for (const p of paginas.sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) {
    const i = p.imageinfo?.[0];
    const url = i?.thumburl ?? i?.url;
    if (!p.title || !i || !url || (i.mime !== "image/jpeg" && i.mime !== "image/png")) continue;
    const meta = (k: string) => String(i.extmetadata?.[k]?.value ?? "");
    const c = { titulo: p.title, url, mime: i.mime, largura: i.width ?? 0, altura: i.height ?? 0, licenca: meta("LicenseShortName"), autor: meta("Artist") };
    if (Math.min(c.largura, c.altura) < MIN_LADO || !licencaPermitida(c.licenca)) continue;
    r.push(c);
  }
  return r;
}

const extensaoReal = (b: Buffer): "jpg" | "png" | null => {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  return null;
};

export type Buscador = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; redirect: "error" }) => Promise<Response>;

export interface DepsCommons {
  buscar?: Buscador; // padrão: fetch
  imagensDir: string; // <peça>/imagens
  slide: number; // índice do slide: entra no nome do arquivo
  termos: string[];
  signal: AbortSignal;
  timeoutMs: number;
  restanteMs?: () => number; // orçamento global de imagens da peça
}

// Baixa até 3 fotos para o slide. Rede fora, busca vazia ou tempo esgotado = o que já baixou: o slide sai sem foto,
// a peça não falha. Duas falhas seguidas (rede ou Commons ocupado) desistem do slide.
export async function baixarImagensCommons(d: DepsCommons): Promise<ImagemBaixada[]> {
  const buscar: Buscador = d.buscar ?? fetch;
  let seguidas = 0;
  const resta = () => (d.restanteMs ? d.restanteMs() : d.timeoutMs);
  const pode = () => !d.signal.aborted && seguidas < FALHAS_SEGUIDAS && resta() > 0;
  const pedir = async <T>(url: string, ler: (r: Response) => Promise<T>): Promise<T | null> => {
    try {
      const r = await buscar(url, {
        headers: { "User-Agent": AGENTE }, redirect: "error",
        signal: AbortSignal.any([d.signal, AbortSignal.timeout(Math.max(1, Math.min(d.timeoutMs, resta())))]),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const v = await ler(r);
      seguidas = 0;
      return v;
    } catch {
      seguidas++;
      return null;
    }
  };
  const vistas = new Set<string>();
  const saida: ImagemBaixada[] = [];
  for (const termo of d.termos.slice(0, TERMOS_POR_SLIDE)) {
    if (saida.length >= POR_SLIDE || !pode()) break;
    const q = new URLSearchParams({
      action: "query", format: "json", generator: "search", gsrnamespace: "6", gsrlimit: "10", gsrsearch: `${termo} filetype:bitmap`,
      prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: String(LARGURA_BAIXADA), iiextmetadatafilter: "LicenseShortName|Artist",
    });
    const candidatas = lerCandidatas(await pedir(`${API}?${q}`, (r) => r.json()));
    for (const c of candidatas) {
      if (saida.length >= POR_SLIDE || !pode()) break;
      if (vistas.has(c.titulo)) continue;
      vistas.add(c.titulo);
      let url: URL;
      try { url = new URL(c.url); } catch { continue; }
      if (url.protocol !== "https:" || url.hostname !== HOST_IMAGEM) continue;
      const bytes = await pedir(url.href, async (r) => {
        if (Number(r.headers.get("content-length") ?? 0) > MAX_BYTES) { await r.body?.cancel(); return null; }
        return Buffer.from(await r.arrayBuffer());
      });
      if (!bytes || bytes.length > MAX_BYTES) continue;
      const ext = extensaoReal(bytes);
      if (!ext) continue;
      const nome = `s${String(d.slide + 1).padStart(2, "0")}-${saida.length + 1}.${ext}`;
      await mkdir(d.imagensDir, { recursive: true });
      await writeFile(path.join(d.imagensDir, nome), bytes);
      saida.push({ arquivo: `imagens/${nome}`, credito: creditoDe(c) });
    }
  }
  return d.signal.aborted ? [] : saida;
}
