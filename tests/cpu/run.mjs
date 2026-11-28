#!/usr/bin/env node
// CPU components (src/components/comp_cpu.c): examples/cpu-components run headless, and again with every CPU
// component turned into a GPU one, as the same source allows. Output in tests/cpu/out/.
//
//   node tests/cpu/run.mjs
//
// state     after 150 ticks the CPU Spinner (GPU#) has turned Speed * time, and its record on the GPU says so
// shared    the GPU Follower read the CPU Spinner's field through the usual accessor
// same      the CPU and the GPU runs agree: Spinner.Spun and the Bouncer's phase to the bit, the frames but for edges
// mixed     Comet (a MixedComponent): its CPU side moved it and wrote Speed, which is in the record the GPU shades from
// both      a CPU and a GPU component on one entity both move it (per-part transform write-back)
// tables    static readonly uint / float / Vector3 arrays in a CpuComponent and a MixedComponent
// echo      tests/cpu/echo: a GPU-owned field reaches the CPU side (a few frames late), a [Cpu] field the GPU side (fresh)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const TOOLS = path.join(NATIVE, ".toolchain");
const EXAMPLE = path.join(NATIVE, "examples", "cpu-components");
const TICKS = 150;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

function run(project, name, mustHave = "Spinner") {
  const dump = path.join(OUT, name + ".json");
  const r = spawnSync(PLAYER, [project, "--tools", TOOLS, "--headless", "--frames", String(TICKS), "--width", "640", "--height", "360",
    "--screenshot", path.join(OUT, name + ".png"), "--dump-components", dump, "--validation"], { encoding: "utf8" });
  const out = (r.stdout || "") + (r.stderr || "");
  const result = /SGPU_RESULT (\{.*\})/.exec(out);
  if (!result || !fs.existsSync(dump)) throw new Error(`${name}: the player failed\n${out}`);
  const stats = JSON.parse(result[1]);
  if (stats.validation_errors) throw new Error(`${name}: ${stats.validation_errors} Vulkan validation error(s)\n${out}`);
  if (/didn't build|error:/.test(out.replace(/physics[^\n]*\n/g, ""))) throw new Error(`${name}: errors in the log\n${out}`);
  const types = Object.fromEntries(JSON.parse(fs.readFileSync(dump, "utf8")).map(c => [c.type, c]));
  if (!types[mustHave]) throw new Error(`${name}: no ${mustHave} in the component dump\n${out}`);
  return types;
}

// the same project with the components on the GPU: the base class and the "//@ cpu" line are the only differences
const asGpu = path.join(OUT, "as-gpu");
fs.cpSync(path.join(EXAMPLE, "Code"), path.join(asGpu, "Code"), { recursive: true });
{
  const scene = JSON.parse(fs.readFileSync(path.join(EXAMPLE, "scene.json"), "utf8"));
  scene.entities = scene.entities.filter(e => !(e.components || []).some(c => c.type === "Comet"));
  fs.writeFileSync(path.join(asGpu, "scene.json"), JSON.stringify(scene));
}
for (const f of fs.readdirSync(path.join(asGpu, "Code"))) {
  const p = path.join(asGpu, "Code", f);
  if (f === "Comet.gs") { fs.rmSync(p); continue; }   // a MixedComponent has no all-GPU twin
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/: CpuComponent\b/g, ": GpuComponent").replace(/^\/\/@ cpu\r?\n/m, ""));
}

// one entity moved by a CPU component (Spinner: rotation) and a GPU component (Bouncer: position) at once, and a GPU
// probe on it that records the transform it sees
const both = path.join(OUT, "both");
fs.cpSync(path.join(EXAMPLE, "Code"), path.join(both, "Code"), { recursive: true });
{
  const scene = JSON.parse(fs.readFileSync(path.join(EXAMPLE, "scene.json"), "utf8"));
  const spinner = scene.entities.find(e => (e.components || []).some(c => c.type === "Spinner"));
  spinner.components.push({ type: "Bouncer", Height: 60, Period: 1 }, { type: "Probe" });
  fs.writeFileSync(path.join(both, "scene.json"), JSON.stringify(scene));
  fs.writeFileSync(path.join(both, "Code", "Probe.gs"), `public sealed class Probe : GpuComponent
{
	[State] public Vector3 Pos;
	[State] public Rotation Rot;
	protected override void OnFixedUpdate() { Pos = WorldPosition; Rot = WorldRotation; }
}
`);
}

const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + detail}`); if (!ok) failures.push(name); };
try {
  const cpu = run(EXAMPLE, "cpu");
  const gpu = run(asGpu, "gpu");
  const expected = cpu.Spinner.Speed * TICKS / 60;
  check("state", Math.abs(cpu.Spinner.Spun - expected) < 0.01 && cpu.Spinner.started && cpu.Spinner.sgCpuMoved === 2,
    `Spun ${cpu.Spinner.Spun}, expected ${expected}`);
  check("shared", cpu.Follower.Seen === cpu.Spinner.Spun, `Follower.Seen ${cpu.Follower.Seen}, Spinner.Spun ${cpu.Spinner.Spun}`);
  const phase = TICKS / 60 / cpu.Comet.Period, speed = Math.abs(Math.cos(phase * 2 * Math.PI));
  check("mixed", Math.abs(cpu.Comet.Phase - phase) < 1e-3 && Math.abs(cpu.Comet.Speed - speed) < 1e-3 && cpu.Comet.sgCpuStarted === 1 && cpu.Comet.sgCpuMoved === 1,
    `Phase ${cpu.Comet.Phase} (expected ${phase}), Speed ${cpu.Comet.Speed} (expected ${speed})`);
  const echo = run(path.join(HERE, "echo"), "echo", "Echo").Echo;
  check("echo", echo.GpuTicks === TICKS && echo.Seen >= TICKS - 12 && echo.Seen < TICKS && echo.GpuSaw === echo.Seen,
    `GpuTicks ${echo.GpuTicks}, Seen ${echo.Seen}, GpuSaw ${echo.GpuSaw}`);
  // static readonly tables (uint / float / Vector3 arrays) in a CpuComponent and in both halves of a MixedComponent: gsc
  // writes them as GLSL array constructors, which the C++ back end takes as brace lists (comp_cpu.c cpu_prepare)
  const tables = run(path.join(HERE, "tables"), "tables", "Tables");
  const t = tables.Tables, m = tables.MixedTables;
  const v59 = v => v && v[0] === 5 && v[1] === 7 && v[2] === 9;
  check("tables", t && t.PrimeSum === 26 && Math.abs(t.StepSum - 3.75) < 1e-6 && v59(t.PointSum) && [3, 5, 7, 11].includes(t.Picked) &&
    m && m.GpuPrimeSum === 26 && m.CpuPrimeSum === 26 && Math.abs(m.CpuStepSum - 3.75) < 1e-6 && v59(m.CpuPointSum),
    JSON.stringify({ t, m }));
  // sgCpuMoved is a mask of the parts the CPU wrote (1 position, 2 rotation, 4 scale): the Spinner's rotation is applied,
  // the position stays the Bouncer's
  const b2 = run(both, "both", "Probe");
  const off = b2.Probe.Pos.map((v, i) => v - b2.Bouncer.Home[i]), dist = Math.hypot(...off);
  check("both", b2.Spinner.sgCpuMoved === 2 && dist > 5 && Math.abs(b2.Probe.Rot[3]) < 0.999 && Math.abs(b2.Spinner.Spun - expected) < 0.01,
    `sgCpuMoved ${b2.Spinner.sgCpuMoved}, the entity is ${dist.toFixed(2)} in from the Bouncer's Home, rotation ${JSON.stringify(b2.Probe.Rot)}`);
  check("same", cpu.Spinner.Spun === gpu.Spinner.Spun && cpu.Bouncer.Phase === gpu.Bouncer.Phase,
    `Spun ${cpu.Spinner.Spun} / ${gpu.Spinner.Spun}, Phase ${cpu.Bouncer.Phase} / ${gpu.Bouncer.Phase}`);
} catch (e) {
  console.log(String(e.message || e));
  failures.push("run");
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(", ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
