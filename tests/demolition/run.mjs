#!/usr/bin/env node
// examples/demolition, headless, in the real player. Output in tests/demolition/out/.
//
//   node tests/demolition/run.mjs [--big] [--quick]
//
// stands     every level, untouched for 20 s: no piece moves more than 5 cm, no weld breaks, everything is asleep
// collapses  the chimney's east charge goes off: pieces are broken, and within 15 s most of the chimney is down
// modes      the blast logic (BlastSensor) on the GPU, on the CPU and as a MixedComponent, same level and same keys:
//            every piece's Impulse, Twist, Damage, Broken and Work (pulses worked out), six ticks into the blast. GPU and CPU run the same source and
//            must agree to float tolerance; the Mixed build measures from where physics has the piece (a report from
//            its GPU side) instead of where it stood at the start, so it may differ by what the pieces had moved
// numbers    frame time per mode (wall clock per frame of a headless run: GPU and CPU work together)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const TOOLS = path.join(NATIVE, ".toolchain");
const EXAMPLE = path.join(NATIVE, "examples", "demolition");
const BIG = process.argv.includes("--big"), QUICK = process.argv.includes("--quick");
const LEVELS = ["chimney", "bridge", "tower", "factory"].map((n) => n + (BIG ? "-big" : ""));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

function run(project, scene, name, frames, input = "") {
  const dump = path.join(OUT, name + ".json");
  const t0 = Date.now();
  const r = spawnSync(PLAYER, [project, "--tools", TOOLS, "--scene", scene, "--headless", "--frames", String(frames), "--dt", "0.0166667", "--width", "640", "--height", "360",
    ...(input ? ["--input", input] : []), "--screenshot", path.join(OUT, name + ".png"), "--dump-components", dump], { encoding: "utf8", env: { ...process.env, SGPU_GPU_FRAMES: "1" } });
  const out = (r.stdout || "") + (r.stderr || "");
  const result = /SGPU_RESULT (\{.*\})/.exec(out);
  if (!result || !fs.existsSync(dump)) throw new Error(`${name}: the player failed\n${out}`);
  if (/didn't build|error:/.test(out.replace(/physics[^\n]*\n/g, ""))) throw new Error(`${name}: errors in the log\n${out}`);
  const all = JSON.parse(fs.readFileSync(dump, "utf8"));
  const of = (type) => all.filter((c) => c.type === type);
  const gpu = [...out.matchAll(/SGPU_FRAMES \{[^}]*"mean_ms":([\d.]+)/g)].map((m) => +m[1]);
  return { game: of("Demolition")[0], bodies: of("BlastBody"), sensors: new Map(of("BlastSensor").map((c) => [c.entity, c])), seconds: (Date.now() - t0) / 1000, gpu, frames };
}

const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? (ok ? "   " : ": ") + detail : ""}`); if (!ok) failures.push(name); };
try {
  for (const level of QUICK ? LEVELS.slice(0, 1) : LEVELS) {
    const r = run(EXAMPLE, level, "stands-" + level, 1200);
    const far = Math.max(...r.bodies.map((b) => b.Moved)), fast = Math.max(...r.bodies.map((b) => b.Speed));
    check(`stands ${level}`, far < 0.05 && fast < 0.01 && r.game.WeldsHolding === r.game.Welds && r.game.Moving === 0 && r.game.Fired === 0,
      `${r.bodies.length} pieces, ${r.game.Welds} welds, 20 s: furthest ${(far * 100).toFixed(1)} cm, fastest ${fast.toFixed(3)} m/s, welds holding ${r.game.WeldsHolding}`);
  }
  {
    const r = run(EXAMPLE, LEVELS[0], "collapses", 960, "60:32:1;64:32:0");
    const g = r.game;
    check("collapses", g.Fired === 1 && g.BrokenPieces > 0 && g.Down > g.Pieces * 0.5,
      `broken ${g.BrokenPieces}, down ${g.Down} of ${g.Pieces}, outside the zone ${g.Outside}, against protected ${g.Touched}, score ${g.Score}`);
  }
  // the three sides of the blast logic
  const { variants } = await import(pathToFileURL(path.join(EXAMPLE, "tools", "make-variants.mjs")).href);
  const sources = variants(fs.readFileSync(path.join(EXAMPLE, "Code", "BlastSensor.gs"), "utf8").replace(/: (Cpu|Gpu)Component/, ": GpuComponent"));
  const runs = {};
  for (const mode of ["gpu", "cpu", "mixed"]) {
    const dir = path.join(OUT, "as-" + mode);
    fs.cpSync(EXAMPLE, dir, { recursive: true, filter: (p) => !/[\\/](out|\.sgpu|tools|variants)$/.test(p) });
    fs.writeFileSync(path.join(dir, "Code", "BlastSensor.gs"), sources[mode]);
    runs[mode] = run(dir, LEVELS[0], "blast-" + mode, 36, "30:32:1;34:32:0");
    runs[mode + "-long"] = QUICK ? null : run(dir, LEVELS[0], "run-" + mode, 600, "120:32:1;124:32:0");
  }
  // near: only the pieces b (a Mixed run) reports within `near` metres of where they stood (0 = all of them)
  const compare = (a, b, near = 0) => {
    let worst = 0, hit = 0, seen = 0, broken = [0, 0];
    for (const [id, s] of a.sensors) {
      const t = b.sensors.get(id);
      if (!t) return { worst: Infinity };
      broken[0] += s.Broken; broken[1] += t.Broken;
      if (near && !(t.Reported === 1 && Math.hypot(...t.BodyAt.map((v, i) => v - t.Home[i])) * 0.0254 < near)) continue;
      const la = Math.hypot(...s.Impulse), scale = Math.max(1, la);
      if (la > 0) hit++;
      seen++;
      worst = Math.max(worst, Math.hypot(...s.Impulse.map((v, i) => v - t.Impulse[i])) / scale, Math.hypot(...s.Twist.map((v, i) => v - t.Twist[i])) / Math.max(1, Math.hypot(...s.Twist)),
        Math.abs(s.Damage - t.Damage) / Math.max(1, s.Damage), s.Work === t.Work ? 0 : 1);
    }
    return { worst, hit, seen, broken };
  };
  const gc = compare(runs.gpu, runs.cpu), gm = compare(runs.gpu, runs.mixed, 0.002);
  check("modes gpu = cpu", gc.hit > 50 && gc.worst < 1e-4 && gc.broken[0] === gc.broken[1] && gc.broken[0] > 0,
    `${gc.hit} pieces in the blast, largest relative difference ${gc.worst.toExponential(1)}, broken ${gc.broken[0]} / ${gc.broken[1]}`);
  check("modes gpu ~ mixed", gm.hit > 50 && gm.worst < 0.1 && Math.abs(gm.broken[0] - gm.broken[1]) <= 2,
    `the ${gm.seen} pieces that had not moved 2 mm yet: largest relative difference ${gm.worst.toExponential(1)}; broken ${gm.broken[0]} / ${gm.broken[1]}`);
  const mixed = [...runs.mixed.sensors.values()];
  // the blast logic does nothing while nothing explodes: no pulses before the detonation, none after the last suction
  const idle = runs.gpu, quiet = QUICK ? null : runs["gpu-long"];
  check("no work without a blast", gc.hit > 0 && [...idle.sensors.values()].some((s) => s.Work > 0) && (!quiet || [...quiet.sensors.values()].every((s) => s.Work === 0)),
    `pulses in the tick dumped mid-blast: ${[...idle.sensors.values()].reduce((a, s) => a + s.Work, 0)}; 8 s after it: ${quiet ? [...quiet.sensors.values()].reduce((a, s) => a + s.Work, 0) : "not run"}`);
  check("mixed reads physics", mixed.every((s) => s.Reported === 1 || s.Broken === 1) && mixed.some((s) => Math.hypot(...s.BodyAt) > 0),
    `Reported on ${mixed.filter((s) => s.Reported === 1).length} of ${mixed.length}`);
  if (!QUICK) {
    console.log("\nnumbers (this machine, headless, 640x360; ms per frame = wall clock of the whole run / frames, GPU ms = the engine's timestamps):");
    for (const mode of ["gpu", "cpu", "mixed"]) {
      const r = runs[mode + "-long"], g = r.gpu;
      console.log(`  ${mode.padEnd(6)} ${r.bodies.length} pieces, ${r.frames} frames: ${(r.seconds * 1000 / r.frames).toFixed(1)} ms per frame (with start-up), GPU ms per frame by 2 s: ${g.map((x) => x.toFixed(1)).join(" ")}`);
    }
  }
} catch (e) {
  console.log(String(e.message || e));
  failures.push("run");
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(", ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
