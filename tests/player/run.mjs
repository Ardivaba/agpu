// The player program's parts that need no graphics card: node tests/player/run.mjs   (Windows; the compiler of .toolchain)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const zig = path.join(root, ".toolchain", "zig", "zig.exe");
let failed = 0;
for (const name of fs.readdirSync(path.join(root, "tests/player")).filter(f => f.endsWith("_test.c"))) {
  const exe = path.join(root, "build", name.replace(".c", ".exe"));
  const c = spawnSync(zig, ["cc", "-std=c11", "-Iinclude", "-Isrc", "-Ithird_party/stb", "-Ithird_party", "-O1", "-Wno-inconsistent-dllimport", "tests/player/" + name, "-o", exe, "-lole32", "-lshell32", "-lws2_32", "-lbcrypt", "-lgdi32", "-luser32", "-loleaut32", "-luuid"], { cwd: root, encoding: "utf8" });
  if (c.status) { console.error(c.stderr); failed++; continue; }
  const r = spawnSync(exe, process.argv.slice(2), { cwd: root, encoding: "utf8" });
  process.stdout.write(r.stdout); if (r.status) { failed++; console.error(name + " failed: " + r.status + r.stderr); }
}
process.exit(failed ? 1 : 0);
