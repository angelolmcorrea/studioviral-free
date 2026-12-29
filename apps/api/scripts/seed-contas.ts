// Uso: pnpm --filter @studioviral/api seed
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarSeed, lerSeed } from "../src/db/contas.js";
import { pool } from "../src/db/pool.js";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const seed = lerSeed(path.join(aqui, "..", "seed", "contas.json"));
await aplicarSeed(seed);
await pool.end();
const slots = seed.contas.reduce((n, c) => n + c.slots.length, 0);
console.log(`Seed aplicado: ${seed.contas.length} contas, ${slots} slots.`);
