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

const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + detail}`); if (!ok) failures.push(name); };
try {
  const cpu = run(EXAMPLE, "cpu");
  const gpu = run(asGpu, "gpu");
  const expected = cpu.Spinner.Speed * TICKS / 60;
  check("state", Math.abs(cpu.Spinner.Spun - expected) < 0.01 && cpu.Spinner.started && cpu.Spinner.sgCpuMoved === 1,
    `Spun ${cpu.Spinner.Spun}, expected ${expected}`);
  check("shared", cpu.Follower.Seen === cpu.Spinner.Spun, `Follower.Seen ${cpu.Follower.Seen}, Spinner.Spun ${cpu.Spinner.Spun}`);
  const phase = TICKS / 60 / cpu.Comet.Period, speed = Math.abs(Math.cos(phase * 2 * Math.PI));
  check("mixed", Math.abs(cpu.Comet.Phase - phase) < 1e-3 && Math.abs(cpu.Comet.Speed - speed) < 1e-3 && cpu.Comet.sgCpuStarted === 1 && cpu.Comet.sgCpuMoved === 1,
    `Phase ${cpu.Comet.Phase} (expected ${phase}), Speed ${cpu.Comet.Speed} (expected ${speed})`);
  const echo = run(path.join(HERE, "echo"), "echo", "Echo").Echo;
  check("echo", echo.GpuTicks === TICKS && echo.Seen >= TICKS - 12 && echo.Seen < TICKS && echo.GpuSaw === echo.Seen,
    `GpuTicks ${echo.GpuTicks}, Seen ${echo.Seen}, GpuSaw ${echo.GpuSaw}`);
  check("same", cpu.Spinner.Spun === gpu.Spinner.Spun && cpu.Bouncer.Phase === gpu.Bouncer.Phase,
    `Spun ${cpu.Spinner.Spun} / ${gpu.Spinner.Spun}, Phase ${cpu.Bouncer.Phase} / ${gpu.Bouncer.Phase}`);
} catch (e) {
  console.log(String(e.message || e));
  failures.push("run");
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(", ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
