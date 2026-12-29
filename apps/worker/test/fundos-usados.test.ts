import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fundosRecentes, gravarEstadoFundos, lerEstadoFundos, registrarFundos, type EstadoFundos } from "../src/motor/fundos-usados.js";
import { pastaTemp } from "./tmp.js";

const D = (s: string) => new Date(`${s}T12:00:00-03:00`);
const est = (...u: [string, string, string][]): EstadoFundos => ({ usos: u.map(([fundo, data, pedido]) => ({ fundo, data, pedido })) });

test("fundosRecentes devolve só os usados nos últimos 7 dias", () => {
  const e = est(["leao_01.png", "2026-11-10", "a"], ["xadrez_01.png", "2026-11-14", "b"]);
  assert.deepEqual(fundosRecentes(e, D("2026-11-19"), 7), ["xadrez_01.png"]);
});

test("registrarFundos não duplica o mesmo pedido e poda 60 dias", () => {
  let e = est(["velho.png", "2026-09-01", "v"]);
  e = registrarFundos(e, ["leao_01.png"], D("2026-11-19"), "p1");
  e = registrarFundos(e, ["leao_01.png"], D("2026-11-19"), "p1");
  assert.deepEqual(e.usos, [{ fundo: "leao_01.png", data: "2026-11-19", pedido: "p1" }]);
});

test("lerEstadoFundos descarta uso com data inválida", async () => {
  const d = await pastaTemp("estado");
  await mkdir(path.join(d, "fundos"), { recursive: true });
  await writeFile(path.join(d, "fundos", "c.json"), JSON.stringify({ usos: [{ fundo: "a.png", data: "zzz", pedido: "1" }, { fundo: "b.png", data: "2026-11-19", pedido: "2" }] }));
  assert.deepEqual((await lerEstadoFundos(d, "c")).usos.map((u) => u.fundo), ["b.png"]);
});
