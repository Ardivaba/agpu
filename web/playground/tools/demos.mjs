// Writes src/demos.json: the files of the demos that are not the exported project (the page swaps them into the
// running engine: ?demo=primes). Run by tools/fixtures.mjs and tools/web/playground.mjs, or by hand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export function readProject(dir) {
  const files = { "scene.json": fs.readFileSync(path.join(dir, "scene.json"), "utf8") };
  for (const f of fs.readdirSync(path.join(dir, "Code")).sort()) if (f.endsWith(".gs")) files["Code/" + f] = fs.readFileSync(path.join(dir, "Code", f), "utf8");
  return files;
}
// [demolition] BlastSensor.gs as a GpuComponent, a CpuComponent and a MixedComponent, made from the one source by the
// example's own tool, and levels.json (what tools/make-scenes.mjs wrote)
function demolition() {
  const dir = path.resolve(root, "../../examples/demolition");
  const gpu = fs.readFileSync(path.join(dir, "Code/BlastSensor.gs"), "utf8").replace(/: (Cpu|Gpu)Component/, ": GpuComponent");
  const swap = (text, from, to) => { if (!text.includes(from)) throw new Error(`demolition: BlastSensor.gs no longer has: ${from}`); return text.split(from).join(to); };
  const read = (name) => fs.readFileSync(path.join(dir, "variants", name), "utf8");
  // the variants folder is written by `node examples/demolition/tools/make-variants.mjs`; it must match the source
  const sensor = { gpu, cpu: swap(gpu, ": GpuComponent", ": CpuComponent"), mixed: read("BlastSensor.mixed.gs") };
  if (read("BlastSensor.gpu.gs") !== gpu) throw new Error("demolition: variants/ is older than Code/BlastSensor.gs: run node examples/demolition/tools/make-variants.mjs");
  return { sensor, levels: JSON.parse(fs.readFileSync(path.join(dir, "levels.json"), "utf8")).levels };
}
export function writeDemos() {
  const demos = { primes: { files: readProject(path.join(root, "primes")) } };
  // [demolition] the third demo is an export of its own (examples/demolition, see tools/web/playground.mjs):
  // the page only needs the three builds of its blast logic (the switch in its panel) and the list of levels
  demos.demolition = demolition();
  const text = JSON.stringify(demos);
  const file = path.join(root, "src/demos.json");
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text);
  return demos;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { writeDemos(); console.log("src/demos.json"); }
