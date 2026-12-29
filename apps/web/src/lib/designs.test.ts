import { test } from "node:test";
import assert from "node:assert/strict";
import { conferirArquivoMd, decodificarMd, MD_MAX_BYTES, bytesUtf8, designEfetivo, escolhaDaOcorrencia, miniaturaUrl, opcoesDoSeletor, rotuloMiniatura, rotuloHeranca, rotuloFormatoDesign } from "./designs.js";
import type { Design, PadraoDesign } from "./tipos.js";

const d = (id: string, formato: "reel" | "carrossel", contas: string[] | null = null, extra: Partial<Design> = {}): Design => ({
  id, nome: id, descricao: "", motor: "carrossel", formato, instrucoesMd: "",
  cores: "design", fontes: "design", exige: [], contasPermitidas: contas, miniaturaEstado: "pronta", miniaturaMotivo: null, arquivado: false, atualizadoEm: "2026-11-14T10:00:00.000Z", ...extra,
});
const padroes: PadraoDesign[] = [{ contaId: "a", formato: "reel", designId: "r1" }, { contaId: "a", formato: "carrossel", designId: "c1" }];
const todos = [d("r1", "reel"), d("r2", "reel", ["a"]), d("r3", "reel", ["b"]), d("c1", "carrossel"), d("r4", "reel", null, { arquivado: true })];

test("opcoesDoSeletor: só o formato e a conta certos, sem arquivados, padrão primeiro", () => {
  assert.deepEqual(opcoesDoSeletor(todos, padroes, "a", "reel").map((o) => o.design.id), ["r1", "r2"]);
  assert.equal(opcoesDoSeletor(todos, padroes, "a", "reel")[0]!.padrao, true);
});

test("designEfetivo: escolha válida vence; ausente ou inválida cai no padrão", () => {
  assert.equal(designEfetivo(todos, padroes, "a", "reel", "r2")?.id, "r2");
  assert.equal(designEfetivo(todos, padroes, "a", "reel", null)?.id, "r1");
  assert.equal(designEfetivo(todos, padroes, "a", "reel", "r3")?.id, "r1"); // de outra conta
  assert.equal(designEfetivo(todos, padroes, "a", "reel", "r4")?.id, "r1"); // arquivado
  assert.equal(designEfetivo(todos, padroes, "a", "reel", "c1")?.id, "r1"); // outro formato
});

test("miniaturaUrl muda com atualizadoEm (invalida o cache)", () => {
  assert.notEqual(miniaturaUrl(d("x", "reel")), miniaturaUrl(d("x", "reel", null, { atualizadoEm: "2026-11-14T11:00:00.000Z" })));
});

test("rotuloMiniatura descreve cada estado", () => {
  assert.match(rotuloMiniatura(d("x", "reel", null, { miniaturaEstado: "pendente" })), /gerando/i);
  assert.match(rotuloMiniatura(d("x", "reel", null, { miniaturaEstado: "falhou", miniaturaMotivo: "chrome" })), /chrome/);
  assert.equal(rotuloMiniatura(d("x", "reel")), "");
});

test("escolhaDaOcorrencia: padrao com slot com design grava o id do padrao; sem design do slot grava null; outro design passa direto", () => {
  assert.equal(escolhaDaOcorrencia(null, "r2", "r1"), "r1");
  assert.equal(escolhaDaOcorrencia(null, null, "r1"), null);
  assert.equal(escolhaDaOcorrencia(null, undefined, "r1"), null);
  assert.equal(escolhaDaOcorrencia(null, "r2", undefined), null);
  assert.equal(escolhaDaOcorrencia("r2", "r3", "r1"), "r2");
});

test("conferirArquivoMd: extensão e tamanho", () => {
  assert.equal(conferirArquivoMd({ name: "a.md", size: 10 }), null);
  assert.equal(conferirArquivoMd({ name: "A.MARKDOWN", size: 10 }), null);
  assert.equal(conferirArquivoMd({ name: "a.txt", size: MD_MAX_BYTES }), null);
  assert.match(conferirArquivoMd({ name: "a.exe", size: 10 }) ?? "", /\.md/);
  assert.match(conferirArquivoMd({ name: "a.md", size: MD_MAX_BYTES + 1 }) ?? "", /32 KB/);
});

test("decodificarMd: UTF-8 válido passa, inválido e NUL são recusados, BOM sai", () => {
  const enc = new TextEncoder();
  assert.deepEqual(decodificarMd(enc.encode("# Título ção")), { texto: "# Título ção" });
  assert.deepEqual(decodificarMd(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), { texto: "a" });
  assert.match((decodificarMd(new Uint8Array([0x61, 0xff, 0xfe])) as { erro: string }).erro, /UTF-8/);
  assert.match((decodificarMd(enc.encode("a\u0000b")) as { erro: string }).erro, /inválido/);
});

test("bytesUtf8 conta bytes, não caracteres", () => {
  assert.equal(bytesUtf8("ação"), 6);
});

test("rotuloFormatoDesign", () => {
  assert.equal(rotuloFormatoDesign(d("a", "reel")), "Reel");
  assert.equal(rotuloFormatoDesign(d("c", "carrossel")), "Carrossel");
});

test("rotuloHeranca resume o que o design herda e exige da conta", () => {
  assert.equal(rotuloHeranca(d("a", "reel")), "Visual próprio");
  assert.equal(rotuloHeranca(d("b", "reel", null, { cores: "conta", exige: ["avatar"] })), "Cores da conta · exige avatar");
  assert.equal(rotuloHeranca(d("c", "reel", null, { cores: "so_destaque" })), "Só o destaque da conta");
  assert.equal(rotuloHeranca(d("e", "reel", null, { cores: "so_destaque", exige: ["logo", "fundos"] })), "Só o destaque da conta · exige logo e fundos");
  assert.equal(rotuloHeranca(d("f", "reel", null, { fontes: "conta" })), "Visual próprio · fonte da conta");
});
