import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gerarMiniatura, MINIATURA_MAX_BYTES } from "../src/motor/miniatura.js";
import { pastaTemp } from "./tmp.js";

const MOTOR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "motor");
const P = { id: "a", nome: "Carrossel editorial", motor: "carrossel", formato: "carrossel" } as const;

test("devolve o PNG fixo do carrossel editorial", async () => {
  const png = await gerarMiniatura(P, MOTOR);
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("sem o arquivo, com motor desconhecido ou grande demais: erro legível", async () => {
  const dir = await pastaTemp("min");
  await assert.rejects(gerarMiniatura(P, dir), /miniatura não encontrada/);
  await assert.rejects(gerarMiniatura({ ...P, motor: "outro" as never }, MOTOR), /sem miniatura para o motor outro/);
  await mkdir(path.join(dir, "carrossel"));
  await writeFile(path.join(dir, "carrossel", "miniatura-editorial.png"), Buffer.alloc(MINIATURA_MAX_BYTES + 1));
  await assert.rejects(gerarMiniatura(P, dir), /2 MB/);
});
