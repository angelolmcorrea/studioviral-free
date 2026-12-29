import { expect, test, type Page } from "@playwright/test";

const USUARIO = { login: "usuario", senha: "senha-de-teste-do-painel" }; // apps/api/test/helpers.ts

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Usuário").fill(USUARIO.login);
  await page.getByLabel("Senha").fill(USUARIO.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
}

// Dia de SP (AAAA-MM-DD) daqui a n dias.
function diaSP(n: number): string {
  const d = new Date(Date.now() + n * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

test("clicar no dia agenda uma peça avulsa que aparece no cronograma", async ({ page }) => {
  await entrar(page);
  const alvo = diaSP(2);
  await page.goto(`/cronograma?conta=lojaexemplo&mes=${alvo.slice(0, 7)}`);
  await page.getByTestId(`agendar-${alvo}`).click();
  const painel = page.getByTestId("painel-agendar");
  await expect(painel).toBeVisible();
  await painel.getByLabel("Hora (Brasília)").fill("15:30");
  await painel.getByLabel("Tema ou briefing").fill("Golpe do falso boleto da NF-e");
  await painel.getByRole("button", { name: "Agendar" }).click();
  await expect(painel).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Pedido criado" })).toContainText("às 15:30");
  const item = page.locator(`[data-dia="${alvo}"] [data-testid^="item-"]`).filter({ hasText: "Avulsa" });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("15:30");
  await expect(item).toContainText("Golpe do falso boleto da NF-e"); // avulsa mostra o tema pedido (rotuloDoItem, c816eb2)
  await item.click();
  await expect(page.getByTestId("painel-lateral")).toContainText("Golpe do falso boleto da NF-e");
});

test("tema curto é recusado antes de ir para a API", async ({ page }) => {
  await entrar(page);
  let chamouApi = false;
  page.on("request", (r) => { if (r.url().includes("/api/pedidos-avulsos")) chamouApi = true; });
  const alvo = diaSP(2);
  await page.goto(`/cronograma?conta=lojaexemplo&mes=${alvo.slice(0, 7)}`);
  await page.getByTestId(`agendar-${alvo}`).click();
  const painel = page.getByTestId("painel-agendar");
  await painel.getByLabel("Tema ou briefing").fill("ab");
  await painel.getByRole("button", { name: "Agendar" }).click();
  await expect(painel.getByRole("alert")).toContainText("tema");
  expect(chamouApi).toBe(false);
});

test("dia passado não tem botão de agendar", async ({ page }) => {
  await entrar(page);
  const ontem = diaSP(-1);
  await page.goto(`/cronograma?conta=lojaexemplo&mes=${ontem.slice(0, 7)}`);
  await expect(page.locator(`[data-dia="${ontem}"]`)).toBeVisible();
  await expect(page.getByTestId(`agendar-${ontem}`)).toHaveCount(0);
});

test("o + do dia importa um vídeo pronto, com o horário do dia já preenchido", async ({ page }) => {
  await entrar(page);
  const alvo = diaSP(3);
  await page.goto(`/cronograma?conta=outraconta&mes=${alvo.slice(0, 7)}`);
  await page.getByTestId(`agendar-${alvo}`).click();
  const painel = page.getByTestId("painel-agendar");
  await painel.getByText("Vídeo pronto").click();
  await expect(painel.getByLabel("Horário (opcional)")).toHaveValue(`${alvo}T12:00`);
  await painel.getByLabel("Horário (opcional)").fill(`${alvo}T16:45`);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom", "latin1"), Buffer.alloc(64, 3)]);
  await painel.getByLabel("Arquivo MP4").setInputFiles({ name: "apresentacao.mp4", mimeType: "video/mp4", buffer: mp4 });
  await painel.getByLabel("Título").fill("Apresentação");
  await painel.getByLabel("Legenda").fill("Legenda da apresentação");
  await painel.getByRole("button", { name: "Importar" }).click();
  await expect(painel.getByRole("status")).toContainText("Peça criada");
  const item = page.locator(`[data-dia="${alvo}"] [data-testid^="item-"]`).filter({ hasText: "16:45" });
  await expect(item).toHaveCount(1);
});
