import path from "node:path";
import { fileURLToPath } from "node:url";

const aqui = path.dirname(fileURLToPath(import.meta.url));
process.env.WEB_DIST_DIR = path.resolve(aqui, "..", "dist");
