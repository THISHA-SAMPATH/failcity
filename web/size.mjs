// Adds up every script of the built site, the ones loaded later included.
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const limit = 300_000;
const folder = new URL("dist/assets/", import.meta.url);
const scripts = readdirSync(folder).filter((f) => f.endsWith(".js"));
const total = scripts.reduce((sum, f) => sum + gzipSync(readFileSync(new URL(f, folder))).length, 0);
console.log(`${String(total)} of ${String(limit)} bytes of compressed scripts`);
process.exit(scripts.length > 0 && total <= limit ? 0 : 1);
