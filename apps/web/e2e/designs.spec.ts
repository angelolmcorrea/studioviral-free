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

const MD = "# Tom\nFrases curtas e diretas.\n";

// Cria um design (todas as contas) pela tela Designs, carregando o MD de um arquivo.
async function criarDesign(page: Page, nome: string) {
  await page.goto("/designs");
  await page.getByRole("button", { name: "Novo design" }).click();
  const form = page.getByRole("form", { name: "Novo design" });
  await form.getByLabel("Nome", { exact: true }).fill(nome);
  await form.getByLabel("Arquivo de instruções (.md ou .txt)").setInputFiles({ name: "tom.md", mimeType: "text/markdown", buffer: Buffer.from(MD) });
  await expect(form.getByText("Instruções preenchidas com tom.md.")).toBeVisible();
  await expect(form.getByLabel("Instruções em Markdown")).toHaveValue(MD);
  await form.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Design criado" })).toBeVisible();
}

test("cria um design com arquivo .md e ele aparece na biblioteca", async ({ page }) => {
  await entrar(page);
  await page.goto("/designs");
  await expect(page.getByRole("heading", { level: 2, name: "Carrossel editorial" })).toBeVisible();
  await criarDesign(page, "Seco e direto");
  const cartao = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Seco e direto" }) });
  await expect(cartao).toBeVisible();
  await expect(cartao).toContainText("Carrossel");
});

test("miniatura recém-criada mostra o rótulo de estado, sem esperar o worker", async ({ page }) => {
  await entrar(page);
  await criarDesign(page, "Miniatura pendente");
  const cartao = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Miniatura pendente" }) });
  await expect(cartao.getByText("Gerando miniatura...")).toBeVisible();
  await expect(cartao.getByRole("button", { name: "Regerar miniatura" })).toBeDisabled();
});

test("arquivo .md acima de 32 KB é recusado no formulário", async ({ page }) => {
  await entrar(page);
  await page.goto("/designs");
  await page.getByRole("button", { name: "Novo design" }).click();
  await page.getByLabel("Arquivo de instruções (.md ou .txt)").setInputFiles({ name: "grande.md", mimeType: "text/markdown", buffer: Buffer.alloc(32 * 1024 + 1, "a") });
  await expect(page.getByRole("alert").filter({ hasText: "O arquivo passa de 32 KB." })).toBeVisible();
});

test("arquivar um design padrão de conta mostra o 409 em texto", async ({ page }) => {
  await entrar(page);
  await page.goto("/designs");
  const cartao = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Carrossel editorial" }) });
  await cartao.getByRole("button", { name: "Arquivar" }).click();
  const confirmar = cartao.getByRole("button", { name: "Confirmar arquivar" });
  await expect(confirmar).toBeVisible();
  await page.waitForTimeout(600); // segundo clique a menos de 500 ms é ignorado de propósito
  await confirmar.click();
  await expect(page.getByRole("alert")).toContainText("este design é o padrão de uma conta: troque o padrão antes de arquivar");
  await expect(cartao).toBeVisible();
});

test("o design criado é escolhido numa avulsa e aparece no painel da postagem", async ({ page }) => {
  await entrar(page);
  await criarDesign(page, "Design do e2e");
  const alvo = diaSP(3);
  await page.goto(`/cronograma?conta=lojaexemplo&mes=${alvo.slice(0, 7)}`);
  await page.getByTestId(`agendar-${alvo}`).click();
  const painel = page.getByTestId("painel-agendar");
  const seletor = painel.getByRole("group", { name: "Design" });
  await expect(seletor.getByRole("radio", { name: /Carrossel editorial/ })).toBeChecked();
  await seletor.getByText("Design do e2e", { exact: true }).click();
  await expect(seletor.getByRole("radio", { name: /Design do e2e/ })).toBeChecked();
  await painel.getByLabel("Hora (Brasília)").fill("16:40");
  await painel.getByLabel("Tema ou briefing").fill("Teste do design escolhido");
  await painel.getByRole("button", { name: "Agendar" }).click();
  await expect(painel).toBeHidden();
  const item = page.locator(`[data-dia="${alvo}"] [data-testid^="item-"]`).filter({ hasText: "Avulsa" });
  await item.click();
  await expect(page.getByTestId("painel-lateral").getByRole("radio", { name: /Design do e2e/ })).toBeChecked();
});

test("o design criado é escolhido num slot e o nome aparece na grade", async ({ page }) => {
  await entrar(page);
  await criarDesign(page, "Design do slot da grade");
  await page.goto("/contas?conta=lojaexemplo");
  await page.locator("summary", { hasText: "Grade" }).click(); // a grade fica recolhida
  const linha = page.locator("li", { hasText: "Terça 12:00" }); // slot de carrossel da Loja Exemplo na grade de teste
  await linha.getByRole("button", { name: /^Design:/ }).click();
  const seletor = page.getByRole("group", { name: "Design deste slot (vale toda semana)" });
  await seletor.getByText("Design do slot da grade", { exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Design do slot salvo." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Design: Design do slot da grade" }).first()).toBeVisible();
});
