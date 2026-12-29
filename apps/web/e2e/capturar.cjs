// Captura telas do painel para comparar com a prévia. Uso: node e2e/capturar.cjs <pasta-de-saida>
// Variável BASE muda a URL (padrão http://127.0.0.1:4180). Precisa do servidor visual no ar (pnpm visual:servidor).
const { createRequire } = require("node:module");
const path = require("node:path");
const fs = require("node:fs");

const raiz = path.resolve(__dirname, "..", "..", "..");
const req = createRequire(path.join(raiz, "apps", "web") + path.sep);
const { chromium } = req("@playwright/test");

const BASE = process.env.BASE || "http://127.0.0.1:4180";
const saida = process.argv[2];
if (!saida) {
  console.error("uso: node e2e/capturar.cjs <pasta-de-saida>");
  process.exit(2);
}
fs.mkdirSync(saida, { recursive: true });

const DESKTOP = [
  ["inicio", "/"],
  ["inicio-lojaexemplo", "/?conta=lojaexemplo"],
  ["cronograma", "/cronograma"],
  ["cronograma-lojaexemplo", "/cronograma?conta=lojaexemplo"],
  ["contas", "/contas"],
  ["usuarios", "/usuarios"],
  ["analytics-lojaexemplo", "/analytics?conta=lojaexemplo"],
  ["sistema", "/sistema"],
];
const CELULAR = [
  ["inicio-celular", "/"],
  ["cronograma-celular", "/cronograma"],
];

(async () => {
  try {
    const r = await fetch(`${BASE}/health`);
    if (!r.ok) throw new Error(`status ${r.status}`);
  } catch (e) {
    console.error(`servidor não responde em ${BASE}/health (${e.message}). Suba com: pnpm visual:servidor`);
    process.exit(1);
  }
  const navegador = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  async function rodar(largura, altura, lista) {
    const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
    await ctx.addInitScript(() => localStorage.setItem("sv:seguir", "x,instagram"));
    const pagina = await ctx.newPage();
    await pagina.goto(`${BASE}/`);
    await pagina.getByLabel(/usu[aá]rio|login/i).fill("usuario");
    await pagina.getByLabel(/senha/i).fill("senha-de-teste-do-painel");
    await pagina.getByRole("button", { name: /entrar/i }).click();
    await pagina.waitForLoadState("networkidle");
    for (const [nome, rota] of lista) {
      await pagina.goto(`${BASE}${rota}`);
      await pagina.waitForLoadState("networkidle");
      await pagina.waitForTimeout(600);
      await pagina.screenshot({ path: path.join(saida, `${nome}.png`), fullPage: true });
      console.log(`ok ${nome}.png`);
    }
    await ctx.close();
  }
  try {
    await rodar(1440, 900, DESKTOP);
    await rodar(390, 844, CELULAR);
  } finally {
    await navegador.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
