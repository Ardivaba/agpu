#!/usr/bin/env node
// Bound prepared-vs-general float error, including samples within 40 micrometres of cave boundaries.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
const here = path.dirname(fileURLToPath(import.meta.url)), native = path.resolve(here, "../..");
const out = path.join(here, "out"), tools = path.join(native, ".toolchain"), prepareOnly = process.argv.includes("--prepare-only");
const sourceArg = process.argv.find(a => a.startsWith("--source="));
const source = sourceArg ? sourceArg.slice(9) : path.join(native, "examples/island-gs/Code/CaveShelter.gs");
const code = fs.readFileSync(source, "utf8"), player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const first = { id: 1, position: [18, 10.2, 31], components: [{ type: "CaveShelter" }] };
const scaled = { id: 2, position: [-30, 3, 20], components: [{ type: "CaveShelter", Direction: [.6, -.8], Width: 10.7, Height: 6.2, Depth: 4.8, Front: -5, ApproachLength: 11 }] };
// Isolate parameter preparation from the separately tested profile approximation.
if (code.includes("CacheRenderProfile")) for (const entity of [first, scaled]) entity.components[0].CacheRenderProfile = false;
for (const [name, entities, count] of [["absent", [], 0], ["single", [first], 1], ["scaled-rotated", [scaled], 1], ["multiple", [first, scaled], 2]]) {
  const fixture = path.join(out, name), dir = path.join(fixture, "Code"); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "CaveShelter.gs"), code);
  fs.writeFileSync(path.join(dir, "Isl.gs"), "using static Sandbox.Gpu.Glsl; public static class Isl { public static Vector3 FromSbox(Vector3 p) => sgFromSbox(p); }");
  fs.copyFileSync(path.join(here, "Code/PreparedProbe.gs"), path.join(dir, "PreparedProbe.gs"));
  fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60 } }));
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify({ schema: 1, entities: [...entities, { id: 3, components: [{ type: "PreparedProbe" }] }] }));
  if (prepareOnly) continue;
  const dump = path.join(out, `${name}.json`);
  const r = spawnSync(player, [fixture, "--headless", "--validation", "--tools", tools, "--cache", path.join(native, "tests/lighting/out/shared-spv"),
    "--frames", "2", "--dt", ".0166666667", "--width", "64", "--height", "36", "--dump-components", dump],
    { windowsHide: true, encoding: "utf8", timeout: 240000, env: { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools } });
  const log = (r.stdout || "") + (r.stderr || ""); fs.writeFileSync(path.join(out, `${name}.log`), log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log);
  if (r.error || r.status !== 0 || !match || JSON.parse(match[1]).validation_errors || /\[error\]|\berror:/i.test(log)) throw new Error(`${name}: ${log}`);
  const probe = JSON.parse(fs.readFileSync(dump, "utf8")).find(c => c.type === "PreparedProbe");
  if (probe.Samples !== 2097152 || probe.PreparedCount !== count || probe.Failures !== 0 || probe.SignificantSignChanges !== 0) throw new Error(`${name}: ${JSON.stringify(probe)}`);
  console.log(`${name}: ${JSON.stringify(probe)}, validation0`);
}
console.log(prepareOnly ? `Prepared fixtures under ${out}; no GPU run.` : "PASS: prepared/fallback distance error is bounded to 20 micrometres; no classification changes outside that boundary band.");
