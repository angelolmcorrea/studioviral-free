import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } }); // primeira visita

test("primeira visita: pede para seguir, libera depois dos dois cliques e não volta a aparecer", async ({ page, context }) => {
  // Não sai para a internet: as duas redes respondem uma página vazia.
  await context.route(/^https:\/\/(x|www\.instagram)\.com\//, (r) => r.fulfill({ contentType: "text/html", body: "ok" }));
  await page.goto("/");
  const entrar = page.getByRole("button", { name: "Entrar no StudioViral" });
  await expect(entrar).toBeDisabled();
  await expect(page.getByLabel("Senha")).toHaveCount(0);
  await expect(page.getByText("não confere se você seguiu", { exact: false })).toBeVisible();

  const x = page.getByRole("link", { name: /Seguir no X/ });
  await expect(x).toHaveAttribute("href", "https://x.com/playerdev420");
  await x.click();
  await expect(entrar).toBeDisabled();
  const insta = page.getByRole("link", { name: /Seguir no Instagram/ });
  await expect(insta).toHaveAttribute("href", "https://www.instagram.com/correainfo/");
  await insta.click();
  await expect(entrar).toBeEnabled();
  await entrar.click();
  await expect(page.getByLabel("Senha")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Senha")).toBeVisible();
  await expect(entrar).toHaveCount(0);
});

test("a tela de seguir cabe no celular", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Entrar no StudioViral" })).toBeInViewport();
  const { rolagem, janela } = await page.evaluate(() => ({ rolagem: document.documentElement.scrollWidth, janela: document.documentElement.clientWidth }));
  expect(rolagem).toBeLessThanOrEqual(janela);
});
