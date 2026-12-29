import { test } from "node:test";
import assert from "node:assert/strict";
import { lerRespostaChat } from "../src/chat/parser.js";

const BLOCO = (j: string) => "```pedido_pronto\n" + j + "\n```";

test("resposta sem bloco: só texto", () => {
  assert.deepEqual(lerRespostaChat("Qual dia e hora?"), { texto: "Qual dia e hora?", pedido: null });
});

test("bloco válido vira pedido e sai do texto", () => {
  const j = '{"formato":"carrossel","dia":"2030-03-05","hora":"15:30","tema":"Golpe do boleto"}';
  const r = lerRespostaChat(`Combinado: carrossel na terça às 15h30.\n${BLOCO(j)}`);
  assert.equal(r.texto, "Combinado: carrossel na terça às 15h30.");
  assert.deepEqual(r.pedido, { formato: "carrossel", dia: "2030-03-05", hora: "15:30", tema: "Golpe do boleto" });
});

test("saída com CRLF também é lida", () => {
  const j = '{"formato":"carrossel","dia":"2030-03-05","hora":"15:30","tema":"Golpe do boleto"}';
  const r = lerRespostaChat(`Combinado.\r\n\`\`\`pedido_pronto\r\n${j}\r\n\`\`\`\r\n`);
  assert.equal(r.texto, "Combinado.");
  assert.deepEqual(r.pedido, { formato: "carrossel", dia: "2030-03-05", hora: "15:30", tema: "Golpe do boleto" });
});

test("vale o último bloco quando há mais de um", () => {
  const a = '{"formato":"carrossel","dia":"2030-03-05","hora":"10:00","tema":"primeiro tema"}';
  const b = '{"formato":"carrossel","dia":"2030-03-06","hora":"11:00","tema":"segundo tema"}';
  assert.equal(lerRespostaChat(`${BLOCO(a)}\ntexto\n${BLOCO(b)}`).pedido?.tema, "segundo tema");
});

test("JSON quebrado, campo faltando ou de tipo errado: pedido null, texto mantido", () => {
  assert.equal(lerRespostaChat(`ok\n${BLOCO("{nao é json")}`).pedido, null);
  assert.equal(lerRespostaChat(`ok\n${BLOCO('{"formato":"carrossel","dia":"2030-03-05","hora":"15:30"}')}`).pedido, null);
  assert.equal(lerRespostaChat(`ok\n${BLOCO('{"formato":"stories","dia":"2030-03-05","hora":"15:30","tema":"abc"}')}`).pedido, null);
  assert.equal(lerRespostaChat(`ok\n${BLOCO('{"formato":"carrossel","dia":"05/03","hora":"15:30","tema":"abc"}')}`).pedido, null);
  assert.equal(lerRespostaChat(`ok\n${BLOCO('{"formato":"carrossel","dia":"2030-03-05","hora":"15:30","tema":"ab"}')}`).pedido, null);
  assert.equal(lerRespostaChat(`ok\n${BLOCO('{"formato":"carrossel","dia":"2030-03-05","hora":"15:30","tema":"abc"}')}`).texto, "ok");
});

test("só o bloco, sem texto: texto padrão para o painel", () => {
  const j = '{"formato":"carrossel","dia":"2030-03-05","hora":"15:30","tema":"Golpe do boleto"}';
  const r = lerRespostaChat(BLOCO(j));
  assert.ok(r.pedido);
  assert.match(r.texto, /confira o pedido/i);
});

test("saída vazia: texto vazio e pedido null (o chamador trata como falha)", () => {
  assert.deepEqual(lerRespostaChat("   \n "), { texto: "", pedido: null });
});
