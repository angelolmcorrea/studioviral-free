import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import { CLIQUE_MIN_MS } from "../src/lib/confirmacao.js";

const USUARIO = { login: "usuario", senha: "senha-de-teste-do-painel" }; // apps/api/test/helpers.ts
// PNG 1x1 válido.
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Usuário").fill(USUARIO.login);
  await page.getByLabel("Senha").fill(USUARIO.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Bom dia|Boa tarde|Boa noite/);
}

// O conteúdo do <details> já está no DOM fechado; abre pelo summary do próprio "Perfil".
async function abrirPerfil(page: Page) {
  await page.goto("/contas");
  const p = page.getByTestId("perfil-lojaexemplo");
  await p.locator("xpath=ancestor::details[1]").locator("summary").click();
  await expect(p).toBeVisible();
  return p;
}

test("contraste ruim desabilita salvar; perfil completo some o aviso", async ({ page }) => {
  await entrar(page);
  const p = await abrirPerfil(page);
  await expect(p).toContainText("Falta:");
  await p.getByLabel("Hex Texto").fill("#eeeeee");
  await expect(p).toContainText("reprova");
  await expect(p.getByRole("button", { name: "Salvar identidade e ficha" })).toBeDisabled();
  await p.getByLabel("Hex Texto").fill("#111111");
  for (const [rot, v] of [["Público", "PMEs"], ["Tom de voz", "Direto"], ["Assuntos proibidos", "Política"], ["Chamada (CTA) padrão", "WhatsApp"]] as const) {
    await p.getByLabel(rot).fill(v);
  }
  await p.getByRole("button", { name: "Salvar identidade e ficha" }).click();
  await expect(p.getByRole("status")).toHaveText("Perfil salvo");
  const arq = path.join(os.tmpdir(), "logo-e2e.png");
  await writeFile(arq, PNG_1X1);
  await p.getByLabel("Enviar Logo").setInputFiles(arq);
  await expect(p.getByRole("img", { name: "Logo" })).toBeVisible();
  await expect(p).not.toContainText("Falta:");
});

test("carregar .md lista o documento; remover pede confirmação em dois cliques", async ({ page }) => {
  await entrar(page);
  const p = await abrirPerfil(page);
  const arq = path.join(os.tmpdir(), "GUIA-e2e.md");
  await writeFile(arq, "# Guia de teste");
  await p.getByLabel("Carregar documento").setInputFiles(arq);
  await expect(p).toContainText("GUIA-e2e");
  await p.getByRole("button", { name: "Remover GUIA-e2e" }).click();
  const confirmar = p.getByRole("button", { name: "Confirmar remoção de GUIA-e2e" });
  await expect(confirmar).toHaveText("Confirmar remoção?");
  await page.waitForTimeout(CLIQUE_MIN_MS + 100); // segundo clique antes disso é ignorado como duplo clique
  await confirmar.click();
  await expect(p.getByRole("status")).toHaveText("Documento removido");
  await expect(p).not.toContainText("GUIA-e2e");
});

test("fundo: enviar e remover com confirmação", async ({ page }) => {
  await entrar(page);
  const p = await abrirPerfil(page);
  const arq = path.join(os.tmpdir(), "fundo-e2e.png");
  await writeFile(arq, PNG_1X1);
  await p.getByLabel("Enviar fundo").setInputFiles(arq);
  await expect(p).toContainText("Fundos (1/60)");
  await p.getByRole("button", { name: "Remover fundo" }).click();
  await expect(p.getByRole("button", { name: "Confirmar remoção do fundo" })).toBeVisible();
  await page.waitForTimeout(CLIQUE_MIN_MS + 100);
  await p.getByRole("button", { name: "Confirmar remoção do fundo" }).click();
  await expect(p).toContainText("Fundos (0/60)");
});
