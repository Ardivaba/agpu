import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../../..");
const target = path.join(native, "tests/out/cave-traversal-resume");
if (fs.existsSync(target)) throw new Error(`Preserve the existing workspace before resuming: ${target}`);
fs.mkdirSync(target, { recursive: true });
for (const entry of fs.readdirSync(here, { withFileTypes: true })) {
  if (entry.isFile() && /\.(mjs|gs)$/.test(entry.name) && entry.name !== "resume.mjs")
    fs.copyFileSync(path.join(here, entry.name), path.join(target, entry.name));
  if (entry.isDirectory()) {
    const code = path.join(target, entry.name, "Code");
    fs.mkdirSync(code, { recursive: true });
    for (const name of fs.readdirSync(path.join(native, "examples/island-gs/Code")))
      if (/\.(gs|glsl)$/.test(name)) fs.copyFileSync(path.join(native, "examples/island-gs/Code", name), path.join(code, name));
    for (const name of fs.readdirSync(path.join(here, entry.name, "Code")))
      fs.copyFileSync(path.join(here, entry.name, "Code", name), path.join(code, name));
  }
}
console.log(`Restored source-only candidates to ${target}. No compilation or GPU work performed.`);
