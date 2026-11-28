// Deterministic visual review: node examples/island-gs/tools/capture.mjs <label> [--storm] [--hd] [--bench] [view ...]
// View 0 arrival, 1 camp, 2 lookout, 3 lagoon, 4 grove, 5 trail, 6 pier, 7 cave, 8 paintings.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(project, "../..");
const label = process.argv[2] || "review";
if (!/^[a-z0-9_-]+$/i.test(label)) throw new Error("Label must contain only letters, numbers, _ or -.");
const storm = process.argv.includes("--storm");
const hd = process.argv.includes("--hd");
const bench = process.argv.includes("--bench");
const requested = process.argv.slice(3).filter(arg => !["--storm", "--hd", "--bench"].includes(arg));
const views = bench ? [2] : requested.length ? requested.map(Number) : [0, 1, 2, 3, 4, 5, 6, 7, 8];
const names = ["arrival", "camp", "lookout", "lagoon", "grove", "trail", "pier", "cave", "paintings"];
const out = path.join(repo, "tests/out/island-art");
fs.mkdirSync(out, { recursive: true });
for (const view of views) {
  if (!Number.isInteger(view) || view < 0 || view > 8) throw new Error("View must be 0..8.");
  const prefix = path.join(out, `${label}-${bench ? "bench" : names[view]}`);
  const input = [storm ? "0:51:1;1:51:0" : "", ...Array.from({ length: view }, (_, i) => `${2 + i * 2}:86:1;${3 + i * 2}:86:0`), bench ? "6:37:1;84:37:0;85:40:1;88:40:0" : ""].filter(Boolean).join(";");
  const args = [project, "--tools", path.join(repo, ".toolchain"), "--headless", "--validation",
    "--frames", storm ? "1800" : bench ? "110" : "24", "--width", hd ? "1920" : "1280", "--height", hd ? "1080" : "720", "--screenshot", `${prefix}.png`,
    "--gpu-times", `${prefix}-times.txt`];
  if (input) args.push("--input", input);
  const run = spawnSync(path.join(repo, "build/sgpu-player.exe"), args, {
    windowsHide: true, encoding: "utf8", timeout: 300000,
    env: { ...process.env, VK_ADD_LAYER_PATH: path.join(repo, ".toolchain/vvl") }
  });
  const log = (run.stdout || "") + (run.stderr || "");
  fs.writeFileSync(`${prefix}.log`, log);
  const result = /SGPU_RESULT (\{.*\})/.exec(log);
  const stats = result ? JSON.parse(result[1]) : null;
  if (run.error || run.status !== 0 || /\[error\]|\berror:/i.test(log) || !stats || stats.validation_errors !== 0 || !fs.existsSync(`${prefix}.png`)) {
    console.error(log.slice(-12000));
    throw run.error || new Error(`${names[view]} failed (exit ${run.status}).`);
  }
  console.log(`${names[view]}: ${JSON.stringify(stats)}\n${prefix}.png`);
}
