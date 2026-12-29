import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Cópia de apps/api/src/lib/perfil-regras.ts (FONTES_PERMITIDAS). fontes.test.ts reprova divergência.
export const FONTES_PERMITIDAS = ["Archivo", "Montserrat", "Oswald", "Playfair Display", "Fredoka", "Bebas Neue"] as const;
export type Fonte = (typeof FONTES_PERMITIDAS)[number];

export interface ArquivoFonte {
  arquivo: string;
  /** "600" ou faixa de fonte variável "100 900". Omitido = 400. */
  peso?: string;
  estilo?: "normal" | "italic";
}

// Arquivos em apps/worker/motor/fontes (cópias; licenças OFL ao lado).
export const ARQUIVOS_FONTES: Record<Fonte, ArquivoFonte[]> = {
  Archivo: [{ arquivo: "archivo-latin-wght.woff2", peso: "100 900" }],
  Montserrat: [
    // Variável (Google Fonts, ofl/montserrat/Montserrat[wght].ttf) para os pesos abaixo de 600.
    { arquivo: "Montserrat-wght.ttf", peso: "100 500" },
    { arquivo: "Montserrat-SemiBold.ttf", peso: "600" },
    { arquivo: "Montserrat-Bold.ttf", peso: "700" },
    { arquivo: "Montserrat-ExtraBold.ttf", peso: "800" },
    { arquivo: "Montserrat-Black.ttf", peso: "900" },
  ],
  Oswald: [{ arquivo: "Oswald.ttf", peso: "200 700" }],
  "Playfair Display": [
    { arquivo: "PlayfairDisplay.ttf", peso: "400 900" },
    { arquivo: "PlayfairDisplay-Italic.ttf", peso: "400 900", estilo: "italic" },
  ],
  Fredoka: [
    { arquivo: "fredoka-600.woff2", peso: "600" },
    { arquivo: "fredoka-700.woff2", peso: "700" },
  ],
  "Bebas Neue": [{ arquivo: "BebasNeue-Regular.ttf", peso: "400" }],
};

const FORMATO: Record<string, string> = { ".ttf": "truetype", ".woff2": "woff2" };

function urlArquivo(caminho: string): string {
  // pathToFileURL codifica espaço e demais caracteres; aspas e parênteses também ficam seguros.
  return pathToFileURL(caminho).href.replace(/'/g, "%27").replace(/"/g, "%22").replace(/\(/g, "%28").replace(/\)/g, "%29");
}

// urlBase: prefixo relativo (ex. "../fontes") no lugar do file:// absoluto, para o HTML servido por http
// (servidor-pasta.ts: o Chrome não carrega file:// de uma página http). nomes: só essas fontes.
export function cssFontFace(dirFontes: string, o: { urlBase?: string; nomes?: readonly Fonte[] } = {}): string {
  const blocos: string[] = [];
  for (const nome of FONTES_PERMITIDAS) {
    if (o.nomes && !o.nomes.includes(nome)) continue;
    for (const f of ARQUIVOS_FONTES[nome]) {
      const caminho = path.resolve(dirFontes, f.arquivo);
      const fmt = FORMATO[path.extname(f.arquivo).toLowerCase()] ?? "truetype";
      const url = o.urlBase !== undefined ? `${o.urlBase}/${encodeURIComponent(f.arquivo)}` : urlArquivo(caminho);
      blocos.push(
        `@font-face{font-family:"${nome}";src:url("${url}") format("${fmt}");font-weight:${f.peso ?? "400"};font-style:${f.estilo ?? "normal"};font-display:block}`,
      );
    }
  }
  return blocos.join("\n");
}

export function arquivosExistem(dirFontes: string, nome: Fonte): boolean {
  return ARQUIVOS_FONTES[nome].every((f) => existsSync(path.resolve(dirFontes, f.arquivo)));
}
