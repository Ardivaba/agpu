#!/usr/bin/env node
// Actual RGBA32F profile bake/filter: numerical and lifecycle proof, not a timing benchmark.
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url"; import { spawnSync } from "node:child_process";
const here = path.dirname(fileURLToPath(import.meta.url)), native = path.resolve(here, "../.."), out = path.join(here, "out");
const prepareOnly = process.argv.includes("--prepare-only"), tools = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const source = fs.readFileSync(path.join(native, "examples/island-gs/Code/CaveShelter.gs"), "utf8").replace(/\}\s*$/, `
  public static float AuditAnalytic(Vector3 p) => ShapeDistance(p);
  public static float AuditCached(Vector3 p) => RenderShapeDistance(p);
}\n`);
const first = { id: 1, position: [18, 10.2, 31], components: [{ type: "CaveShelter" }] };
const second = { id: 2, position: [-30, 3, 20], components: [{ type: "CaveShelter", Direction: [.6, -.8], Width: 10.7, Height: 6.2, Depth: 4.8 }] };
const disabled = structuredClone(first); disabled.components[0].CacheRenderProfile = false;
for (const [name, entities, expectedBakes] of [["enabled", [first], 1], ["disabled", [disabled], 0], ["multiple", [first, second], 1], ["absent", [], 0]]) {
  const fixture = path.join(out, name), code = path.join(fixture, "Code"); fs.mkdirSync(code, { recursive: true });
  fs.writeFileSync(path.join(code, "CaveShelter.gs"), source);
  fs.writeFileSync(path.join(code, "Isl.gs"), "using static Sandbox.Gpu.Glsl; public static class Isl { public static Vector3 FromSbox(Vector3 p) => sgFromSbox(p); }");
  fs.copyFileSync(path.join(here, "Code/ProfileProbe.gs"), path.join(code, "ProfileProbe.gs"));
  fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60 } }));
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify({ schema: 1, entities: [...entities, { id: 3, components: [{ type: "ProfileProbe" }] }] }));
  if (prepareOnly) continue;
  const dump = path.join(out, `${name}.json`), r = spawnSync(player, [fixture, "--headless", "--validation", "--tools", tools,
    "--cache", path.join(native, "tests/lighting/out/shared-spv"), "--frames", "3", "--dt", ".0166666667", "--width", "64", "--height", "36", "--dump-components", dump],
    { windowsHide: true, encoding: "utf8", timeout: 240000, env: { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools } });
  const log = (r.stdout || "") + (r.stderr || ""); fs.writeFileSync(path.join(out, `${name}.log`), log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log);
  if (r.error || r.status !== 0 || !match || JSON.parse(match[1]).validation_errors || /\[error\]|\berror:/i.test(log)) throw Error(`${name}: ${log}`);
  const data = JSON.parse(fs.readFileSync(dump, "utf8")), probe = data.find(c => c.type === "ProfileProbe"), caves = data.filter(c => c.type === "CaveShelter");
  if (probe.Samples !== 2097152 || probe.Failures || probe.OutsideMismatches || probe.SignificantSignChanges || probe.BeforeBakeError !== 0 || probe.BeforeBakeReady
    || probe.NormalSamples < 100000 || caves.reduce((n, c) => n + c.ProfileBakes, 0) !== expectedBakes || caves.some(c => c.ProfileBakeCount !== 0)) throw Error(`${name}: ${JSON.stringify(probe)}`);
  const percentile = (histogram, step) => { const goal = histogram.reduce((a, b) => a + b, 0) * .99; let total = 0; for (let i = 0; i < histogram.length; i++) if ((total += histogram[i]) >= goal) return (i + 1) * step; };
  console.log(name, JSON.stringify({ samples: probe.Samples, maxDistanceMetres: probe.MaxErrorNanometres * 1e-9, p99DistanceUpperMetres: percentile(probe.ErrorHistogram, 1e-5),
    normals: probe.NormalSamples, maxNormalDegrees: probe.MaxNormalMicrodegrees * 1e-6, p99NormalUpperDegrees: percentile(probe.NormalHistogram, .01), bakes: expectedBakes }));
}
console.log(prepareOnly ? `Prepared ${out}; no GPU run.` : "PASS: cached render profile stays within 1mm/1degree, analytic fallbacks and single shared bake verified; validation0.");
