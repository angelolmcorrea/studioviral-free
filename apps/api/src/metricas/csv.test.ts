import { test } from "node:test";
import assert from "node:assert/strict";
import { lerCsv } from "./csv.js";

test("lê o CSV do Export-Csv: BOM, aspas, vírgula e aspas dentro do campo, CRLF", () => {
  const t = '\uFEFF"a","b","c"\r\n"1","x, y","diz ""oi"""\r\n"2","",""\r\n';
  assert.deepEqual(lerCsv(t), {
    cabecalho: ["a", "b", "c"],
    linhas: [{ a: "1", b: "x, y", c: 'diz "oi"' }, { a: "2", b: "", c: "" }],
  });
});

test("aceita campo sem aspas e arquivo sem quebra no fim", () => {
  assert.deepEqual(lerCsv("a,b\n1,2"), { cabecalho: ["a", "b"], linhas: [{ a: "1", b: "2" }] });
});

test("arquivo só com cabeçalho devolve as colunas e nenhuma linha", () => {
  assert.deepEqual(lerCsv('"a","b"\r\n'), { cabecalho: ["a", "b"], linhas: [] });
});

test("linha com número errado de campos e aspas sem fechar são erro", () => {
  assert.throws(() => lerCsv('"a","b"\n"1"\n'), /linha 2/);
  assert.throws(() => lerCsv('"a"\n"1\n'), /aspas/);
});
