import { test } from "node:test";
import assert from "node:assert/strict";
import { ordenarPosts } from "./ordenar.js";
import type { PostComNumeros } from "./tipos.js";

const post = (id: string, publicadoEm: string, alcance: number | null): PostComNumeros => ({
  mediaId: id, tipo: "REELS", publicadoEm, permalink: null, legenda: null, pecaId: null, alcance,
  curtidas: null, comentarios: null, salvos: null, compartilhamentos: null, views: null, coletadoEm: null,
});
const ps = [post("a", "2026-11-01T10:00:00Z", 50), post("b", "2026-11-03T10:00:00Z", null), post("c", "2026-11-02T10:00:00Z", 50), post("d", "2026-11-04T10:00:00Z", 10)];

test("ordena por número, nulos sempre no fim, empate pelo mais novo", () => {
  assert.deepEqual(ordenarPosts(ps, "alcance", true).map((p) => p.mediaId), ["c", "a", "d", "b"]);
  assert.deepEqual(ordenarPosts(ps, "alcance", false).map((p) => p.mediaId), ["d", "c", "a", "b"]);
});

test("ordena por data e não altera a lista original", () => {
  assert.deepEqual(ordenarPosts(ps, "publicadoEm", true).map((p) => p.mediaId), ["d", "b", "c", "a"]);
  assert.deepEqual(ps.map((p) => p.mediaId), ["a", "b", "c", "d"]);
});
