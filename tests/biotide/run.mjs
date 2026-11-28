#!/usr/bin/env node
// Native field regression, independent of tone mapping, glow brightness and screenshots.
// node tests/biotide/run.mjs [wet|pier|land|teleport|inactive]
// The ONLY production source replaced in the fixture is the explicitly controlled IslandPlayer test double.
// This is a correctness test; its field reduction and readback are excluded from production performance claims.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const island = path.join(native, "examples/island-gs");
const out = path.join(here, "out");
const fixture = path.join(out, "fixture");
const tools = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const requested = process.argv.slice(2);
const scenarios = ["wet", "pier", "land", "teleport", "inactive"];
if (requested.some(name => !scenarios.includes(name))) throw new Error(`Choose: ${scenarios.join(", ")}`);
fs.mkdirSync(fixture, { recursive: true });
fs.cpSync(path.join(island, "Code"), path.join(fixture, "Code"), { recursive: true });
for (const file of ["IslandPlayer.gs", "TideProbe.gs"])
  fs.copyFileSync(path.join(here, "Code", file), path.join(fixture, "Code", file));
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60, particles: { capacity: 4096 } } }));
const texture = file => path.resolve(island, file).replaceAll("\\", "/");
const terrain = { type: "Terrain",
  SandAlbedo: texture("../island/textures/terrain_albedo.png"), SandNormal: texture("../island/textures/terrain_normal.png"),
  GroundAlbedo: texture("../island/textures/ground_albedo.png"), GroundNormal: texture("../island/textures/ground_normal.png"),
  CaveRockAlbedo: texture("models/cave/shelter_albedo.png"), CaveRockNormal: texture("models/cave/shelter_normal.png") };
for (const value of Object.values(terrain).slice(1)) if (!fs.existsSync(value)) throw new Error(`Prepare island textures first: ${value}`);

function assert(ok, message) { if (!ok) throw new Error(message); }
function execute(name) {
  const scenario = Math.min(scenarios.indexOf(name), 3);
  const scene = { schema: 1, camera: { position: [105, 6, 60], target: [105, 0, 50], fov: 65 },
    entities: [{ id: 1, components: [{ type: "Weather" }] }, { id: 2, components: [terrain] },
      { id: 3, components: [{ type: "Ocean" }] }, { id: 4, components: [{ type: "IslandPlayer", Scenario: name === "inactive" ? 0 : scenario }] },
      { id: 5, components: [{ type: "BioTide", Active: name !== "inactive", NaturalExcitation: false, Gain: 1 }] },
      { id: 6, components: [{ type: "TideProbe" }] }] };
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
  const frames = name === "wet" ? 540 : 180;
  const dump = path.join(out, `${name}.json`);
  const result = spawnSync(player, [fixture, "--headless", "--validation", "--tools", tools, "--frames", String(frames), "--dt", "0.0166666667",
    "--width", "64", "--height", "36", "--input", "0:49:down;1:49:up", "--dump-components", dump],
    { windowsHide: true, encoding: "utf8", timeout: 300000, env: { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools } });
  const log = (result.stdout || "") + (result.stderr || "");
  fs.writeFileSync(path.join(out, `${name}.log`), log);
  const stats = /SGPU_RESULT (\{.*\})/.exec(log);
  assert(result.status === 0 && stats && !JSON.parse(stats[1]).validation_errors && !/\[error\]|\berror:/i.test(log), `${name}: native failure (${result.status})\n${log}`);
  const data = JSON.parse(fs.readFileSync(dump, "utf8"));
  const probe = data.find(x => x.type === "TideProbe");
  const tide = data.find(x => x.type === "BioTide");
  assert(probe?.Recorded >= frames - 1 && tide, `${name}: actual field probe did not run.`);
  assert(probe.InvalidFrames === 0 && probe.LandLeakFrames === 0, `${name}: field must remain finite and absent on dry land.`);
  const rows = probe.History.slice(0, probe.Recorded);
  const diagnostics = probe.Diagnostics.slice(0, probe.Recorded);
  const peakFast = Math.max(...rows.map(r => r[0]));
  const peakMemory = Math.max(...rows.map(r => r[1]));
  if (name !== "wet") {
    assert(peakFast === 0 && peakMemory === 0, `${name}: forbidden source deposited wake energy (${peakFast}, ${peakMemory}).`);
    assert(diagnostics.every(r => r[0] === 0), `${name}: WakeStrength must stay zero.`);
    if (name === "inactive") assert(tide.Steps === 0, "Disabled tide must not advance its simulation.");
    console.log(`PASS ${name}: zero deposited energy, finite field, validation clean.`);
    return;
  }
  assert(peakFast > 1 && peakMemory > 0.3, "Wet movement must excite both flash and memory.");
  assert(rows.slice(0, 29).every(r => r[0] === 0 && r[1] === 0), "Still water must start unexcited when natural stimulation is disabled.");
  assert(diagnostics.slice(125).every(r => r[0] === 0), "Stopping must switch off the disturbance source.");
  const first = rows[150], last = rows[450];
  assert(first[1] > .1 && last[1] > .02, "Wake memory must remain measurable after the source stops.");
  for (let frame = 180; frame <= 480; frame += 30)
    assert(rows[frame][0] <= rows[frame - 30][0] * 1.004 && rows[frame][1] <= rows[frame - 30][1] * 1.004,
      `Wake must decay monotonically after source removal (frame ${frame}).`);
  const memoryRatio = last[1] / first[1], flashRatio = last[0] / first[0];
  assert(memoryRatio > .25 && memoryRatio < .55 && flashRatio < memoryRatio * .5,
    `Flash must fade faster than memory, with the simulation advancing every frame (${flashRatio}, ${memoryRatio}).`);
  const drift = [last[2] - first[2], last[3] - first[3]];
  const current = diagnostics[150].slice(1, 3);
  assert(Math.hypot(...drift) > .12 && drift[0] * current[0] + drift[1] * current[1] > .005,
    `Persistent wake must advect along the actual coastal current (${JSON.stringify({ drift, current })}).`);
  assert(tide.Steps >= frames - 1 && Math.abs(diagnostics[450][3] - diagnostics[150][3] - 300) <= 1,
    "Ping-pong publication must advance once per render frame.");
  console.log(`PASS wet: ${JSON.stringify({ peakFast, peakMemory, memoryRatio, flashRatio, drift, current })}; finite field, dry-land mask and validation clean.`);
}
for (const name of requested.length ? requested : scenarios) execute(name);
