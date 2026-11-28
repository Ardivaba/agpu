#!/usr/bin/env node
// Every test of the web's CPU components:
//
//   node web/playground/cpu/test/run.mjs [--web --runtime <dir of a web build>]
//
// unit     the translator and the library on their own (unit.test.mjs)
// parity   the same components natively and through the generated JavaScript (parity.test.mjs; needs the native player)
// web      the real web runtime in headless Chrome (web.test.mjs; needs a web build: node tools/web/build.mjs --out <dir>)
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const runs = [["unit", "unit.test.mjs", []], ["parity", "parity.test.mjs", []]];
if (argv.includes("--web")) runs.push(["web", "web.test.mjs", argv.filter((a) => a !== "--web")]);
let failed = 0;
for (const [name, file, args] of runs) {
  console.log(`\n== ${name}`);
  const r = spawnSync(process.execPath, [path.join(here, file), ...args], { stdio: "inherit" });
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n${failed} of ${runs.length} test files failed` : `\nall ${runs.length} test files passed`);
process.exit(failed ? 1 : 0);
