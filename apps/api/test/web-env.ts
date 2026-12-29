import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Um "dist" mínimo do painel para o teste do servidor estático.
const dir = mkdtempSync(path.join(tmpdir(), "studioviral-web-"));
writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>painel-de-teste</title>");
mkdirSync(path.join(dir, "assets"));
writeFileSync(path.join(dir, "assets", "app-abc123.js"), "console.log(1)");
writeFileSync(path.join(dir, ".env"), "SEGREDO=1");
writeFileSync(path.join(dir, "robots.txt"), "User-agent: *");
process.env.WEB_DIST_DIR = dir;
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
