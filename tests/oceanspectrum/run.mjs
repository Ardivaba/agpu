#!/usr/bin/env node
// Full-resolution GPU equivalence: production shared wave setup versus the pre-optimization scalar reference.
// node tests/oceanspectrum/run.mjs [--prepare] [--frames=24]
// Requires .toolchain and build/sgpu-player.exe. --prepare writes/compiles the fixture without GPU work.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const island = path.join(repo, "examples/island-gs");
const out = path.join(here, "out"), fixture = path.join(out, "fixture"), code = path.join(fixture, "Code");
const toolDir = path.join(repo, ".toolchain");
const frames = Number(process.argv.find(x => x.startsWith("--frames="))?.split("=")[1] || 24);
if (!Number.isInteger(frames) || frames < 1 || frames > 600) throw new Error("Frames must be an integer from1 to600.");
fs.mkdirSync(code, { recursive: true });
const ocean = fs.readFileSync(path.join(island, "Code/Ocean.gs"), "utf8");
const marker = "\t// ---- the surface";
if (!ocean.includes(marker)) throw new Error("Ocean kernel section marker moved; update this fixture extraction.");
// Copy the actual production kernels unchanged. Exclude unrelated draw helpers and their asset dependencies.
fs.writeFileSync(path.join(code, "Ocean.gs"), ocean.slice(0, ocean.indexOf(marker)) + "}\n");
for (const file of ["OceanReference.gs", "SpectrumProbe.gs", "SpectrumSeed.gs"]) fs.copyFileSync(path.join(here, "Code", file), path.join(code, file));
const isl = fs.readFileSync(path.join(island, "Code/Isl.gs"), "utf8");
const hash = /public static float Hash11\([^\n]+/.exec(isl)?.[0];
if (!hash) throw new Error("Production Hash11 definition moved.");
fs.writeFileSync(path.join(code, "Weather.gs"), `using static Sandbox.Gpu.Glsl;
public struct Env { public float WindStrength; public float Now; }
[Order(-20)] public sealed class Weather : GpuComponent {
 [Property] public float Strength {get;set;} = 3f;
 public static Env Read() { Env e = new Env(); e.WindStrength=Scene.First<Weather>().Strength; e.Now=Time.Now; return e; }
}
public static class Isl { ${hash} }
`);
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60 } }));
function scene(wind) {
  return { schema: 1, camera: { position: [0, 2, 4], target: [0, 0, 0], fov: 60 },
    entities: [{ id: 1, components: [{ type: "Weather", Strength: wind }] }, { id: 2, components: [{ type: "Ocean" }] },
      { id: 3, components: [{ type: "OceanReference" }] }, { id: 4, components: [{ type: "SpectrumProbe" }] }, { id: 5, components: [{ type: "SpectrumSeed" }] }] };
}
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene(3)));
const compiled = spawnSync(path.join(repo, "build/gsharp/gsc.exe"), [code, "--out", path.join(out, "compiled"), "--project", fixture], { encoding: "utf8", windowsHide: true });
if (compiled.status !== 0) throw new Error((compiled.stdout || "") + (compiled.stderr || ""));
if (process.argv.includes("--prepare")) { console.log(`Prepared and CPU-compiled: ${fixture}`); process.exit(0); }

const results = [];
for (const wind of [3, 11, 15]) {
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene(wind)));
  const prefix = path.join(out, `wind-${wind}`), dump = `${prefix}.json`;
  const run = spawnSync(process.env.SGPU_TEST_PLAYER || path.join(repo, "build/sgpu-player.exe"),
    [fixture, "--headless", "--validation", "--tools", toolDir, "--width", "64", "--height", "36", "--dt", "0.0166666667", "--frames", String(frames), "--dump-components", dump],
    { encoding: "utf8", windowsHide: true, timeout: 240000, env: { ...process.env, VK_ADD_LAYER_PATH: path.join(toolDir, "vvl") } });
  const log = (run.stdout || "") + (run.stderr || ""); fs.writeFileSync(`${prefix}.log`, log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log), stats = match && JSON.parse(match[1]);
  if (run.error || run.status !== 0 || !stats || stats.validation_errors !== 0 || /\[error\]|\berror:/i.test(log)) throw new Error(`Native spectrum test failed: ${run.error || log.slice(-12000)}`);
  const probe = JSON.parse(fs.readFileSync(dump, "utf8")).find(x => x.type === "SpectrumProbe");
  if (!probe || probe.ComparedFrames !== frames) throw new Error("Probe did not compare every requested frame.");
  const reduce = (values, op) => values.reduce((sum, row) => sum.map((v, i) => op(v, row[i])), [0, 0, 0, 0]);
  const item = { wind, frames, texelsPerCascade: 512 * 512, validationErrors: stats.validation_errors,
    swellMax: reduce(probe.LargestSwell, Math.max), chopMax: reduce(probe.LargestChop, Math.max),
    swellSignal: reduce(probe.SignalSwell, Math.max), chopSignal: reduce(probe.SignalChop, Math.max),
    finalFoamAtOrigin: [probe.FinalSwellFoam, probe.FinalChopFoam],
    swellRms: reduce(probe.SquaredSwell, (a, b) => a + b).map(x => Math.sqrt(x / (frames * 512 * 512))),
    chopRms: reduce(probe.SquaredChop, (a, b) => a + b).map(x => Math.sqrt(x / (frames * 512 * 512))) };
  if (item.swellSignal[1] < .01 || item.chopSignal[1] < .001) throw new Error("Empty or inactive wave images cannot pass the equivalence check.");
  if (item.swellSignal[3] < .5 || item.chopSignal[3] < .5 || item.finalFoamAtOrigin.some(x => !(x > 0 && x < .15)))
    throw new Error("Both cascades must retain and decay the seeded foam history.");
  for (const values of [item.swellMax, item.chopMax]) if (values.some((x, i) => !Number.isFinite(x) || x > (i === 3 ? .0002 : .00002)))
    throw new Error(`Shared setup changed cascade beyond floating-point tolerance: ${JSON.stringify(item)}`);
  results.push(item); console.log(JSON.stringify(item));
}
fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(results, null, 2) + "\n");
console.log("PASS: all texels, both cascades, displacement and persistent foam match the independent GPU reference.");
