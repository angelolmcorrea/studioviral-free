import { expect, test, type Page } from "@playwright/test";

// Os testes deste arquivo (modo serial) dependem uns dos outros (o usuário criado no primeiro é usado nos seguintes) e rodam
// em ordem, com 1 worker (playwright.config.ts: workers 1, fullyParallel false). Nenhum troca a senha do usuario.
// Roda na janela padrão do Playwright (720 px de altura): a lateral rola, então o "Sair" continua alcançável.
test.describe.configure({ mode: "serial" }); // o teste seguinte não roda se o anterior falhar

const ADMIN = { login: "usuario", senha: "senha-de-teste-do-painel" }; // apps/api/test/helpers.ts
const PROVISORIA = "provisoria-do-editor-1";
const DEFINITIVA = "definitiva-do-editor-1";

// Registra POSTs que a validação do navegador deveria barrar; o teste confere no fim que a lista está vazia.
function proibirPosts(page: Page, padrao: RegExp): string[] {
  const indevidos: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && padrao.test(new URL(r.url()).pathname)) indevidos.push(r.url());
  });
  return indevidos;
}

async function entrar(page: Page, login: string, senha: string) {
  await page.goto("/");
  await page.getByLabel("Usuário").fill(login);
  await page.getByLabel("Senha").fill(senha);
  await page.getByRole("button", { name: "Entrar" }).click();
}

test("criar usuário pelo painel: o primeiro login força a troca de senha", async ({ page }) => {
  await entrar(page, ADMIN.login, ADMIN.senha);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
  await page.getByRole("link", { name: "Usuários" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Usuários");
  await page.getByLabel("Sua senha").fill(ADMIN.senha);
  await page.getByLabel("Login").fill("editor1");
  await page.getByLabel("Nome").fill("Editor Um");
  await page.getByLabel("Senha provisória").fill(PROVISORIA);
  await page.getByRole("button", { name: "Criar usuário" }).click();
  await expect(page.getByRole("status")).toContainText("não será mostrada de novo");
  await expect(page.getByText("aguardando troca de senha")).toBeVisible();

  await page.getByRole("button", { name: "Sair" }).click();
  await entrar(page, "editor1", PROVISORIA);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Troque a senha");
  await expect(page.getByRole("link", { name: "Usuários" })).toHaveCount(0); // sem menu enquanto a troca está pendente
  for (const caminho of ["/usuarios", "/contas", "/"]) { // a rota pedida não abre nada: continua a troca; termina em "/" para o resto do teste
    await page.goto(caminho);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Troque a senha");
  }

  await page.getByLabel("Senha atual").fill(PROVISORIA);
  await page.getByLabel("Nova senha", { exact: true }).fill(DEFINITIVA);
  await page.getByLabel("Repita a nova senha").fill(DEFINITIVA);
  await page.getByRole("button", { name: "Trocar senha" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
});

test("Minha senha: senha atual errada mostra o erro e não derruba a sessão", async ({ page }) => {
  await entrar(page, "editor1", DEFINITIVA);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
  await page.getByRole("link", { name: "Minha senha" }).click();
  await page.getByLabel("Senha atual").fill("senha-errada-qualquer-1");
  await page.getByLabel("Nova senha", { exact: true }).fill("outra-definitiva-do-editor");
  await page.getByLabel("Repita a nova senha").fill("outra-definitiva-do-editor");
  await page.getByRole("button", { name: "Trocar senha" }).click();
  await expect(page.getByRole("alert")).toContainText("incorreta");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Minha senha"); // seguiu logado
});

test("o validador do formulário de senha barra senha nova curta sem chamar a API", async ({ page }) => {
  const indevidos = proibirPosts(page, new RegExp("^/api/senha$"));
  await entrar(page, "editor1", DEFINITIVA);
  await page.getByRole("link", { name: "Minha senha" }).click();
  await page.getByLabel("Senha atual").fill(DEFINITIVA);
  await page.getByLabel("Nova senha", { exact: true }).fill("curta");
  await page.getByLabel("Repita a nova senha").fill("curta");
  await page.getByRole("button", { name: "Trocar senha" }).click();
  await expect(page.getByRole("alert")).toContainText("16");
  expect(indevidos).toEqual([]);
});

test("redefinir senha pede confirmação em dois cliques e mostra a provisória uma vez", async ({ page }) => {
  // Cria um usuário descartável (o remover logo abaixo o apaga) e redefine a senha dele.
  await entrar(page, ADMIN.login, ADMIN.senha);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
  await page.getByRole("link", { name: "Usuários" }).click();
  await page.getByLabel("Sua senha").fill(ADMIN.senha);
  await page.getByRole("button", { name: "Redefinir senha de editor1" }).click();
  const confirmar = page.getByRole("button", { name: "Confirmar redefinição de editor1" });
  await expect(confirmar).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0); // nada gerado antes da confirmação
  await page.waitForTimeout(600); // o segundo clique a menos de 500 ms é ignorado de propósito
  await confirmar.click();
  await expect(page.getByRole("status")).toContainText("Senha provisória de editor1");
  await expect(page.getByRole("status")).toHaveCount(1);
  await expect(page.getByText("aguardando troca de senha")).toBeVisible();
});

test("remover usuário pede confirmação em dois cliques; o próprio usuário não tem botão", async ({ page }) => {
  await entrar(page, ADMIN.login, ADMIN.senha);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
  await page.getByRole("link", { name: "Usuários" }).click();
  await expect(page.getByText("editor1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remover usuario" })).toHaveCount(0);
  await page.getByLabel("Sua senha").fill(ADMIN.senha);
  await page.getByRole("button", { name: "Remover editor1" }).click();
  const confirmar = page.getByRole("button", { name: "Confirmar remoção de editor1" });
  await expect(confirmar).toBeVisible();
  await page.waitForTimeout(600); // o segundo clique a menos de 500 ms é ignorado de propósito
  await confirmar.click();
  await expect(page.getByText("editor1")).toHaveCount(0);
});

test("Contas: o formulário de token barra token curto no navegador, sem chamar a Meta", async ({ page }) => {
  const indevidos = proibirPosts(page, new RegExp("^/api/contas/[^/]+/token$"));
  await entrar(page, ADMIN.login, ADMIN.senha);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
  await page.getByRole("link", { name: "Contas", exact: true }).click();
  await page.getByRole("button", { name: "Importar token" }).first().click();
  await expect(page.getByLabel("Token da Meta")).not.toHaveAttribute("type", "password"); // senão o Chrome oferece salvar o token como senha
  await page.getByLabel("Token da Meta").fill("curto");
  await page.getByRole("button", { name: "Importar", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("token parece inválido");
  expect(indevidos).toEqual([]);
});
