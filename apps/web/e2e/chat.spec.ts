import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const USUARIO = { login: "usuario", senha: "senha-de-teste-do-painel" };
const TOKEN = "token-de-teste-do-worker"; // apps/api/test/setup.ts; conferir em e2e/servidor.ts

// O servidor limita 30 logins por IP em 15 min e a suíte inteira divide esse teto: só o primeiro teste faz login, os outros reusam a sessão.
let sessao: Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>> | null = null;

async function entrar(page: Page) {
  if (sessao) {
    await page.context().addCookies(sessao);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
    return;
  }
  await page.goto("/");
  await page.getByLabel("Usuário").fill(USUARIO.login);
  await page.getByLabel("Senha").fill(USUARIO.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
  sessao = await page.context().cookies();
}

function diaSP(n: number): string {
  const d = new Date(Date.now() + n * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

// Faz o papel do worker: pega o turno do chat e responde.
async function responderComoWorker(request: APIRequestContext, esperado: string, texto: string, pedido?: unknown) {
  const h = { authorization: `Bearer ${TOKEN}` };
  let turno: { id: number; tentativa: number; historico: { papel: string; texto: string }[] } | null = null;
  for (let i = 0; i < 30 && !turno; i++) {
    const r = await request.post("/api/worker/chat/pegar", { headers: h });
    if (r.status() === 200) turno = (await r.json()).turno;
    else await new Promise((ok) => setTimeout(ok, 500));
  }
  expect(turno, "nenhum turno do chat chegou ao worker").not.toBeNull();
  // O pegar entrega o turno mais antigo: confere que é o desta conversa, não o de outro teste.
  expect(turno!.historico.at(-1)?.texto).toContain(esperado);
  const r = await request.post(`/api/worker/chat/${turno!.id}/responder?tentativa=${turno!.tentativa}`, {
    headers: h, data: pedido ? { texto, pedido } : { texto },
  });
  expect(r.status()).toBe(200);
}

test("chat: a conversa pergunta, devolve o pedido pronto, a pessoa confirma e a avulsa aparece no cronograma", async ({ page, request }) => {
  await entrar(page);
  await page.goto("/?conta=lojaexemplo");
  const chat = page.getByTestId("chat-pedido");
  await chat.getByLabel("Mensagem para o agente").fill("Quero um carrossel sobre golpes com boleto");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await expect(chat.locator('[data-papel="usuario"]')).toContainText("golpes com boleto");
  await expect(chat.getByTestId("digitando")).toBeVisible();

  await responderComoWorker(request, "golpes com boleto", "Para qual dia e hora?");
  await expect(chat.locator('[data-papel="agente"]').last()).toContainText("Para qual dia e hora?", { timeout: 15_000 });

  const dia = diaSP(4); // o agendar.spec.ts já usa +2 na mesma conta: outro dia evita contar a avulsa dele
  await chat.getByLabel("Mensagem para o agente").fill(`${dia} às 15:30`);
  await chat.getByRole("button", { name: "Enviar" }).click();
  await responderComoWorker(request, "15:30", "Combinado.", { formato: "carrossel", dia, hora: "15:30", tema: "Golpe do falso boleto" });
  const cartao = chat.getByTestId("pedido-pronto");
  await expect(cartao).toContainText("Carrossel", { timeout: 15_000 });
  await expect(cartao).toContainText("15:30");
  await cartao.getByRole("button", { name: "Confirmar pedido" }).click();
  await expect(cartao.getByRole("status")).toContainText("Pedido criado");
  // Depois de confirmar, dá para limpar o chat e começar outro pedido.
  await cartao.getByRole("button", { name: "Limpar o chat e fazer outro pedido" }).click();
  await expect(chat.locator('[data-papel="usuario"]')).toHaveCount(0);
  await expect(chat.getByTestId("pedido-pronto")).toHaveCount(0);
  await expect(chat.getByLabel("Mensagem para o agente")).toHaveValue("");

  await page.goto(`/cronograma?conta=lojaexemplo&mes=${dia.slice(0, 7)}`);
  const item = page.locator(`[data-dia="${dia}"] [data-testid^="item-"]`).filter({ hasText: "Avulsa" });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("15:30");
});

test("recarregar a página mantém a conversa; Nova conversa a encerra", async ({ page }) => {
  await entrar(page);
  await page.goto("/?conta=outraconta");
  const chat = page.getByTestId("chat-pedido");
  await chat.getByLabel("Mensagem para o agente").fill("Quero um carrossel sobre frutas do cerrado");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await expect(chat.locator('[data-papel="usuario"]')).toContainText("frutas do cerrado");
  await page.reload();
  await expect(page.getByTestId("chat-pedido").locator('[data-papel="usuario"]')).toContainText("frutas do cerrado");
  await page.getByRole("button", { name: "Nova conversa" }).click();
  await expect(page.getByTestId("chat-pedido").locator('[data-papel="usuario"]')).toHaveCount(0);
});

test("do formulário do calendário, 'Conversar com o agente' abre o Início com o dia no campo", async ({ page }) => {
  await entrar(page);
  const alvo = diaSP(3);
  await page.goto(`/cronograma?conta=lojaexemplo&mes=${alvo.slice(0, 7)}`);
  await page.getByTestId(`agendar-${alvo}`).click();
  await page.getByRole("link", { name: "Conversar com o agente" }).click();
  await expect(page).toHaveURL(new RegExp(`dia=${alvo}`));
  await expect(page.getByTestId("chat-pedido").getByLabel("Mensagem para o agente")).toHaveValue(/Quero agendar uma postagem/);
});

test("com o worker offline o painel mostra 'digitando' e depois o aviso de que o agente não respondeu", async ({ page }) => {
  await entrar(page);
  await page.clock.install();
  await page.goto("/?conta=lojaexemplo");
  const chat = page.getByTestId("chat-pedido");
  // O primeiro teste limpa o chat depois de confirmar o pedido: não há conversa aberta nesta conta.
  await expect(page.getByRole("button", { name: "Nova conversa" })).toHaveCount(0);
  await chat.getByLabel("Mensagem para o agente").fill("Quero um carrossel sobre o golpe do PIX");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await expect(chat.locator('[data-papel="usuario"]')).toContainText("golpe do PIX");
  await expect(chat.getByTestId("digitando")).toBeVisible();
  await expect(chat.getByRole("alert")).toHaveCount(0);
  // Ninguém pega o turno: passa o tempo do limite (120 s) sem esperar de verdade.
  await page.clock.fastForward(130_000);
  await expect(chat.getByRole("alert")).toContainText("O agente não respondeu");
  await expect(chat.getByTestId("digitando")).toHaveCount(0);
});
