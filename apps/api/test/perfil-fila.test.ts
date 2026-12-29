import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encerrar, novoApp, pedidoPronto, resetar, semear } from "./helpers.js";
import { pegarPedido } from "../src/fila/fila.js";
import { criarDocumento, gravarPerfil } from "../src/db/perfil.js";

const IDENT = { corFundo: "#ffffff", corTexto: "#111111", corDestaque: "#c0392b", corDestaque2: "#1f5fa8", corNeutro: "#888888", fonteTitulo: "Archivo" as const, fonteCorpo: "Archivo" as const };
const FICHA = { publico: "PMEs", tom: "Direto", proibido: "Política", cta: "WhatsApp", idioma: "pt-BR" };

const app = await novoApp();
after(() => encerrar(app));
beforeEach(async () => { await resetar(); await semear(); });

test("pedido pego traz perfil (vazio e depois preenchido)", async () => {
  await pedidoPronto({ chave: "Seg-0800" });
  const p1 = await pegarPedido(new Date());
  assert.deepEqual(p1!.perfil, { identidade: null, ficha: null, documentos: [], assets: [], completo: false });

  await resetar(); await semear();
  await gravarPerfil("lojaexemplo", IDENT, FICHA);
  await criarDocumento("lojaexemplo", { titulo: "Guia", conteudoMd: "# Guia" });
  await pedidoPronto({ chave: "Seg-0800" });
  const p = await pegarPedido(new Date());
  assert.equal(p!.perfil.ficha!.tom, "Direto");
  assert.deepEqual(p!.perfil.documentos, [{ titulo: "Guia", conteudoMd: "# Guia" }]);
});
