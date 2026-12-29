import { test } from "node:test";
import assert from "node:assert/strict";
import { redigirUrl } from "../src/lib/log.js";

test("redigirUrl troca o token do link público de mídia e preserva o resto", () => {
  assert.equal(redigirUrl("/api/publico/midia/abc123.jpg"), "/api/publico/midia/[link]");
  assert.equal(redigirUrl("/api/publico/midia/abc123.mp4?x=1"), "/api/publico/midia/[link]?x=1");
  assert.equal(redigirUrl("/api/pecas/1"), "/api/pecas/1");
});

test("redigirUrl mascara code e state do callback OAuth", () => {
  assert.equal(redigirUrl("/api/youtube/callback?code=4/abc&state=xyz&scope=a"), "/api/youtube/callback?code=[oculto]&state=[oculto]&scope=a");
  assert.equal(redigirUrl("/api/tiktok/callback?state=xyz"), "/api/tiktok/callback?state=[oculto]");
});
