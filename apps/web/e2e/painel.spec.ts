import { expect, test, type Page } from "@playwright/test";

const USUARIO = { login: "usuario", senha: "senha-de-teste-do-painel" }; // apps/api/test/helpers.ts
const TITULO = "Visita pediu o Wi-Fi?"; // CONCLUSAO em apps/api/test/helpers.ts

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

test("login errado avisa; login certo abre o Início com o worker e a conta", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Usuário").fill(USUARIO.login);
  await page.getByLabel("Senha").fill("errada");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toContainText("incorretos");
  await entrar(page);
  await expect(page.getByText("Modo ensaio.", { exact: true })).toBeVisible();
  await expect(page.getByText("Worker offline")).toBeVisible();
});

test("cronograma: abre a peça pelo painel lateral e mostra as ações de peça programada", async ({ page }) => {
  await entrar(page);
  // A peça fica ~170 min à frente: abre o mês dela (perto da virada do mês ela já é do mês seguinte).
  await page.goto(`/cronograma?conta=outraconta&mes=${diaSP(170 / 1440).slice(0, 7)}`);
  const item = page.getByRole("button", { name: TITULO });
  await item.click();
  const lateral = page.getByTestId("painel-lateral");
  await expect(lateral).toContainText("Programado");
  await lateral.getByRole("link", { name: "Abrir peça" }).click();
  await expect(page).toHaveURL(/\/peca\/[0-9a-f-]{36}\?conta=outraconta$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(TITULO);
  await expect(page.getByText("Legenda de teste.")).toBeVisible();
  for (const nome of ["Vetar", "Publicar agora", "Reprogramar", "Gerar de novo"]) {
    await expect(page.getByRole("button", { name: nome })).toBeVisible();
  }
  // Vetar pede confirmação no próprio botão e muda o estado. O segundo clique a menos de 500 ms do primeiro
  // é ignorado de propósito (duplo clique não confirma), então espera antes de confirmar.
  await page.getByRole("button", { name: "Vetar" }).click();
  const confirmar = page.getByRole("button", { name: "Confirmar: vetar esta peça?" });
  await expect(confirmar).toBeVisible();
  await page.waitForTimeout(600);
  await confirmar.click();
  await expect(page.getByText("Vetado")).toBeVisible();
});

test("cronograma pelo teclado: Tab até uma vaga e Enter abre o painel lateral sem arrastar", async ({ page }) => {
  await entrar(page);
  // Mês de amanhã: sempre há vaga futura nele (a de hoje pode já ter passado das 19:00).
  await page.goto(`/cronograma?conta=outraconta&mes=${diaSP(1).slice(0, 7)}`);
  await expect(page.locator('[data-estado="vaga"]').first()).toBeVisible();

  // Só teclado: Tab até o foco cair numa vaga (com limite, para não rodar para sempre).
  let focado: string | null = null;
  for (let n = 0; n < 200 && focado === null; n++) {
    await page.keyboard.press("Tab");
    focado = await page.evaluate(() => {
      const el = document.activeElement;
      return el?.getAttribute("data-estado") === "vaga" ? el.getAttribute("data-testid") : null;
    });
  }
  expect(focado, "o Tab não chegou a nenhuma vaga").not.toBeNull();
  const vaga = page.getByTestId(focado!);
  const dia = await vaga.evaluate((el) => el.closest("[data-dia]")!.getAttribute("data-dia"));

  await page.keyboard.press("Enter");
  const lateral = page.getByTestId("painel-lateral");
  await expect(lateral).toContainText("Vaga (sem peça ainda)");
  await expect(lateral).toContainText("19:00");
  // Enter não levantou a vaga: nada em arrasto e ela segue no mesmo dia, com o anel de selecionada.
  await expect(page.locator('[aria-pressed="true"][aria-roledescription="draggable"]')).toHaveCount(0);
  await expect(page.locator(`[data-dia="${dia}"] [data-testid="${focado}"]`)).toHaveClass(/ring-2/);
});

test("arrastar uma vaga do Outra Conta para outro dia mantém a hora", async ({ page }) => {
  await entrar(page);
  const origem = diaSP(2);
  await page.goto(`/cronograma?conta=outraconta&mes=${origem.slice(0, 7)}`);
  const vaga = page.locator(`[data-dia="${origem}"] [data-estado="vaga"]`).first();
  // Espera a grade carregar antes de procurar o destino: antes disso nenhuma célula existe.
  await expect(vaga).toContainText("19:00");
  let destino = diaSP(3);
  if ((await page.locator(`[data-dia="${destino}"]`).count()) === 0) destino = diaSP(1);
  const id = await vaga.getAttribute("data-testid");

  // Em 1280 px a grade (mín. 720 px) rola de lado e o sábado pode estar fora da área visível: rola até ele antes.
  const celulaDestino = page.locator(`[data-dia="${destino}"]`);
  await celulaDestino.scrollIntoViewIfNeeded();
  const de = (await vaga.boundingBox())!;
  const para = (await celulaDestino.boundingBox())!;
  await page.mouse.move(de.x + de.width / 2, de.y + de.height / 2);
  await page.mouse.down();
  await page.mouse.move(de.x + de.width / 2 + 12, de.y + de.height / 2 + 12);
  await page.mouse.move(para.x + para.width / 2, para.y + para.height / 2, { steps: 12 });
  await page.mouse.up();

  const movido = page.locator(`[data-dia="${destino}"] [data-testid="${id}"]`);
  await expect(movido).toBeVisible();
  await expect(movido).toContainText("19:00");
  await page.reload();
  await expect(page.locator(`[data-dia="${destino}"] [data-testid="${id}"]`)).toBeVisible();
});

test("no celular a barra vira topo e a página não rola de lado", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page);
  for (const rota of ["/", "/cronograma", "/contas", "/analytics?conta=outraconta"]) {
    await page.goto(rota);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const { rolagem, janela } = await page.evaluate(() => ({ rolagem: document.documentElement.scrollWidth, janela: document.documentElement.clientWidth }));
    expect(rolagem, `rolagem horizontal em ${rota}`).toBeLessThanOrEqual(janela);
  }
});

test("Contas: o menu de modo oferece os quatro modos e a grade é editável", async ({ page }) => {
  await entrar(page);
  await page.goto("/contas?conta=lojaexemplo");
  // As opções contam só o menu de modo: o Perfil da conta tem <select> de fontes com <option> próprios.
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(0); // menu fechado
  await page.getByRole("button", { name: /^Ensaio/ }).click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(4);
  await expect(page.getByRole("listbox").getByRole("option", { name: /^Ensaio/ })).toBeVisible();
  await expect(page.getByRole("listbox").getByRole("option", { name: /^Desligado/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(0);
  await expect(page.getByText("Grade travada", { exact: false })).toHaveCount(0);
  await page.locator("summary", { hasText: "Grade" }).click(); // a grade fica recolhida
  await expect(page.getByRole("button", { name: "Novo slot" })).toBeVisible();
});

test("Contas: trocar o modo do Outra Conta para veto e voltar para direto", async ({ page }) => {
  await entrar(page);
  await page.goto("/contas?conta=outraconta");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(0); // menu fechado: opções não aparecem
  let atual = /^Direto/;
  for (const [rotulo, modo, curto] of [[/^Veto/, "veto", "Veto"], [/^Direto/, "direto", "Direto"]] as const) {
    await page.getByRole("button", { name: atual }).click();
    await page.getByRole("listbox").getByRole("option", { name: rotulo }).click();
    await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(0);
    await expect(page.getByText(`Mudar para ${curto}?`)).toBeVisible();
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(page.getByText(`@outraconta_1 · ${modo}`)).toBeVisible();
    atual = rotulo;
  }
});

test("Contas: desativar um slot do Outra Conta tira a vaga do cronograma; reativar devolve", async ({ page }) => {
  await entrar(page);
  // Próximo domingo a pelo menos 5 dias (longe do dia que o teste de arrastar mexe).
  let alvo = 5;
  while (new Date(`${diaSP(alvo)}T12:00:00Z`).getUTCDay() !== 0) alvo++;
  const dia = diaSP(alvo);
  const vagaDomingo = page.locator(`[data-dia="${dia}"] [data-estado="vaga"]`);

  await page.goto(`/cronograma?conta=outraconta&mes=${dia.slice(0, 7)}`);
  await expect(vagaDomingo).toHaveCount(1);

  await page.goto("/contas?conta=outraconta");
  await page.locator("summary", { hasText: "Grade" }).click(); // a grade fica recolhida
  const linha = page.locator("li", { hasText: "Domingo 19:00" });
  await linha.getByRole("button", { name: "Desativar" }).click();
  await page.waitForTimeout(600);
  await linha.getByRole("button", { name: "Confirmar: desativar?" }).click();
  await expect(page.getByText("Slot desativado.", { exact: false })).toBeVisible();

  await page.goto(`/cronograma?conta=outraconta&mes=${dia.slice(0, 7)}`);
  await expect(page.locator(`[data-dia="${dia}"]`)).toBeVisible();
  await expect(vagaDomingo).toHaveCount(0);

  await page.goto("/contas?conta=outraconta");
  await page.locator("summary", { hasText: "Grade" }).click();
  await page.locator("li", { hasText: "Domingo 19:00" }).getByRole("button", { name: "Reativar" }).click();
  await expect(page.getByText("Slot reativado.", { exact: false })).toBeVisible();
  await page.goto(`/cronograma?conta=outraconta&mes=${dia.slice(0, 7)}`);
  await expect(vagaDomingo).toHaveCount(1);
});

test("Analytics e Sistema abrem", async ({ page }) => {
  await entrar(page);
  await page.goto("/analytics");
  await page.getByRole("main").getByRole("link", { name: "Outra Conta" }).click(); // a barra lateral também tem um link com esse nome
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Analytics");
  await expect(page.getByText("Sem dados diários neste período.")).toBeVisible();
  await page.goto("/sistema");
  await expect(page.getByRole("heading", { name: "Fila de pedidos (últimos 50)" })).toBeVisible();
  await expect(page.getByText("modo veto → direto", { exact: false }).first()).toBeVisible(); // evento do teste de Contas
});

test("no celular o menu fica recolhido e o conteúdo começa na primeira tela", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page);
  const titulo = page.getByRole("heading", { level: 1 });
  expect((await titulo.boundingBox())!.y).toBeLessThan(200);
  await expect(page.getByRole("navigation", { name: "Telas" }).getByRole("link", { name: "Cronograma", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("navigation", { name: "Telas" }).getByRole("link", { name: "Cronograma", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Cronograma");
  await expect(page.getByRole("button", { name: "Menu" })).toHaveAttribute("aria-expanded", "false");
});

test("Esc fecha o painel lateral e devolve o foco ao item", async ({ page }) => {
  await entrar(page);
  await page.goto(`/cronograma?conta=outraconta&mes=${diaSP(1).slice(0, 7)}`);
  const vaga = page.locator('[data-estado="vaga"]').first();
  await expect(vaga).toBeVisible();
  const id = await vaga.getAttribute("data-testid");
  await vaga.focus();
  await page.keyboard.press("Enter");
  const lateral = page.getByTestId("painel-lateral");
  await expect(lateral).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(lateral).toHaveCount(0);
  await expect(page.getByTestId(id!)).toBeFocused();
});
