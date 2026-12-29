import { defineConfig, devices } from "@playwright/test";

const PORTA = process.env.PORTA_E2E ?? "4180";
const URL_BASE = `http://127.0.0.1:${PORTA}`;

// Em série: os testes gravam no mesmo banco de teste.
export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/limpeza.ts",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  expect: { timeout: 15_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: URL_BASE,
    // A tela "siga para liberar" já vista; o seguir.spec.ts começa sem isto.
    storageState: { cookies: [], origins: [{ origin: URL_BASE, localStorage: [{ name: "sv:seguir", value: "x,instagram" }] }] },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    // Navegador já instalado nesta máquina, se a revisão do pacote não estiver baixada (ver PW_CHROMIUM no README).
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: "pnpm build && pnpm --filter @studioviral/api exec tsx ../web/e2e/servidor.ts",
    url: `${URL_BASE}/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { PORTA_E2E: PORTA },
  },
});
