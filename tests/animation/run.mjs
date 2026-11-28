#!/usr/bin/env node
// Animation as code (docs/animation.md; shaders/components/sgpu_anim.glsl). Output in tests/animation/out/.
//
//   node tests/animation/run.mjs [compare] [example] [perf]      (no argument: compare + example)
//
// compare   tests/animation/compare: 13 foxes, one operation each (sample, blend, masked layer, additive, mirror,
//           inertial switch, two-bone IK, look-at, chain IK, spring bones, lock root, two-bone with a pole, foot plant),
//           60 frames. The same PoseProbe.gs runs as a GpuComponent and as a CpuComponent: the sum of all bones' world
//           positions and three single bones must agree within TOLERANCE inches; then what each operation must do.
// example   examples/animation-basics, 200 frames: the paw stands on the step the physics ray found, another
//           component read the tail bone of the same frame, sparks flew, the debug data says what Animate did.
// perf      (needs anim-game's converted soldiers, examples/animation-playground/models, git-ignored) the crowd case:
//           1000 characters of 88 joints on the GPU, 100 on the CPU: prints the measured milliseconds.
//
// One player at a time; run it under the team's build lock.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeScene, MODELS } from "./perf/make-scene.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(ROOT, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const TOOLS = path.join(ROOT, ".toolchain");
const TOLERANCE = 0.02;   // inches: the two back ends run the same code, the difference is float noise
const want = process.argv.slice(2).filter(a => !a.startsWith("--"));
const on = name => (want.length ? want.includes(name) : name !== "perf");

fs.mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ": " + detail}`); if (!ok) failures.push(name); };

function play(project, name, frames, extra = [], env = {}) {
  const dump = path.join(OUT, name + ".json");
  const args = [project, "--tools", TOOLS, "--headless", "--frames", String(frames), "--dt", "0.016666", "--width", "960", "--height", "540",
    "--screenshot", path.join(OUT, name + ".png"), "--dump-components", dump, ...extra];
  const r = spawnSync(PLAYER, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 280000 });
  const out = (r.stdout || "") + (r.stderr || "");
  const result = /SGPU_RESULT (\{.*\})/.exec(out);
  if (!result) throw new Error(`${name}: the player failed\n${out.slice(-3000)}`);
  const stats = JSON.parse(result[1]);
  const errors = out.split("\n").filter(l => /\[sgpu error\]|: error:|didn't build/.test(l));
  return { out, stats, errors, components: fs.existsSync(dump) ? JSON.parse(fs.readFileSync(dump, "utf8")) : [] };
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// the scene's metres (+Y up) -> a component's inches (X forward, Y left, Z up)
const toSbox = p => [-p[2] / 0.0254, -p[0] / 0.0254, p[1] / 0.0254];

// ------------------------------------------------------------------ compare
if (on("compare")) {
  const src = path.join(HERE, "compare");
  const scene = JSON.parse(fs.readFileSync(path.join(src, "scene.json"), "utf8"));
  const variant = (name, cpu) => {
    const dir = path.join(OUT, name);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, "Code"), { recursive: true });
    const s = structuredClone(scene);
    for (const m of s.meshes) if (m.gltf) m.gltf = path.resolve(src, m.gltf);
    fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(s));
    let code = fs.readFileSync(path.join(src, "Code", "PoseProbe.gs"), "utf8");
    if (cpu) code = code.replace(": GpuComponent", ": CpuComponent");
    fs.writeFileSync(path.join(dir, "Code", "PoseProbe.gs"), code);
    return dir;
  };
  try {
    const gpu = play(variant("compare-gpu", false), "compare-gpu", 60, ["--validation"]);
    const cpu = play(variant("compare-cpu", true), "compare-cpu", 60, ["--validation"]);
    check("compare: GPU run is clean", !gpu.errors.length && !gpu.stats.validation_errors, gpu.errors.slice(0, 3).join(" | ") + ` validation ${gpu.stats.validation_errors}`);
    check("compare: CPU run is clean", !cpu.errors.length && !cpu.stats.validation_errors, cpu.errors.slice(0, 3).join(" | ") + ` validation ${cpu.stats.validation_errors}`);
    const probes = r => Object.fromEntries(r.components.filter(c => c.type === "PoseProbe").map(c => [c.Mode, c]));
    const G = probes(gpu), C = probes(cpu);
    const names = ["sample", "blend", "layer (bone mask)", "additive", "mirror", "inertial switch", "two-bone IK", "look-at", "chain IK", "spring bones", "lock root", "two-bone IK with pole", "foot plant"];
    check("compare: 13 probes on each back end, 24 joints", Object.keys(G).length === 13 && Object.keys(C).length === 13 && G[0]?.Joints === 24 && C[0]?.Joints === 24,
      `${Object.keys(G).length} / ${Object.keys(C).length}, joints ${G[0]?.Joints} / ${C[0]?.Joints}`);
    let worst = 0;
    for (let m = 0; m < 13; m++) {
      const g = G[m], c = C[m];
      if (!g || !c) { check(`compare: ${names[m]}`, false, "missing"); continue; }
      // the sum is over 24 joints: its tolerance is 24 single ones
      const d = Math.max(dist(g.Sum, c.Sum) / 24, dist(g.Head, c.Head), dist(g.Foot, c.Foot), dist(g.Tail, c.Tail), dist(g.Root, c.Root));
      worst = Math.max(worst, d);
      check(`compare: ${names[m]}: GPU and CPU agree (${d.toFixed(5)} in)`, d <= TOLERANCE && Number.isFinite(d), `differ by ${d} inches`);
    }
    console.log(`     largest GPU / CPU difference over all probes: ${worst.toFixed(6)} inches`);
    // what the operations must do (GPU values; the CPU's are the same within the tolerance)
    const target = m => toSbox(scene.entities.find(e => e.id === 100 + m).position);
    // a probe relative to its own fox, so fox m can be compared with fox 0 (the plain walk at the same time)
    const rel = (m, key) => { const o = toSbox(scene.entities.find(e => e.id === 10 + m).position); return G[m][key].map((v, k) => v - o[k]); };
    const moved = (m, key) => dist(rel(m, key), rel(0, key));
    check("sample: a fox-shaped pose (head high in front, foot low behind)", rel(0, "Head")[2] > 15 && rel(0, "Head")[0] < -5 && rel(0, "Foot")[0] > 5 && rel(0, "Foot")[2] < 12, JSON.stringify(rel(0, "Head")));
    check("blend: the blended pose differs from the walk", moved(1, "Head") > 0.2, moved(1, "Head"));
    check("layer: the head changes, the hind foot does not", moved(2, "Head") > 0.02 && moved(2, "Foot") < 0.02, `head ${moved(2, "Head")} foot ${moved(2, "Foot")}`);
    check("additive: the spine subtree changes, the hind foot does not", moved(3, "Head") > 0.02 && moved(3, "Foot") < 0.02, `head ${moved(3, "Head")} foot ${moved(3, "Foot")}`);
    check("mirror: the left hind foot is where the walk has the right one (it moved)", moved(4, "Foot") > 1, moved(4, "Foot"));
    check("two-bone IK: the foot is on the target", dist(G[6].Foot, target(6)) < 0.05, dist(G[6].Foot, target(6)));
    check("two-bone IK with pole: the foot is on the target", dist(G[11].Foot, target(11)) < 0.05, dist(G[11].Foot, target(11)));
    check("two-bone IK: nothing but the leg moved", moved(6, "Head") < 0.02 && moved(6, "Tail") < 0.02, `head ${moved(6, "Head")}`);
    const nearer = (m, key) => { const o = toSbox(scene.entities.find(e => e.id === 10 + m).position); const before = rel(0, key).map((v, k) => v + o[k]); return dist(before, target(m)) - dist(G[m][key], target(m)); };
    check("look-at: the head turned towards the target", moved(7, "Head") > 0.5 && nearer(7, "Head") > 0, `moved ${moved(7, "Head")}, nearer by ${nearer(7, "Head")}`);
    check("chain IK: the tail tip moved towards the target", nearer(8, "Tail") > 1, nearer(8, "Tail"));
    check("spring bones: the tail left the animated pose, the head did not", moved(9, "Tail") > 0.5 && moved(9, "Head") < 0.02, `tail ${moved(9, "Tail")}`);
    check("foot plant: the foot is lifted by the ground's height (0.08 m)", Math.abs((G[12].Foot[2] - G[0].Foot[2]) - 0.08 / 0.0254) < 0.05, G[12].Foot[2] - G[0].Foot[2]);
    check("clip length: Walk loops over 0.733 s", Math.abs(G[0].Length - 0.7333) < 0.001, G[0].Length);
  } catch (e) { check("compare: runs", false, String(e.message).slice(0, 2000)); }
}

// ------------------------------------------------------------------ example
if (on("example")) {
  try {
    const dbg = path.join(OUT, "example-debug.json");
    const r = play(path.join(ROOT, "examples", "animation-basics"), "example", 200, ["--validation", "--anim-debug", "10:" + dbg]);
    check("example: runs clean", !r.errors.length && !r.stats.validation_errors, r.errors.slice(0, 3).join(" | ") + ` validation ${r.stats.validation_errors}`);
    const fox = r.components.find(c => c.type === "FoxAnimator"), ball = r.components.find(c => c.type === "BoneSparks");
    check("example: both components ran", !!fox && !!ball && fox.Clock > 3.2, JSON.stringify(fox?.Clock));
    if (fox && ball) {
      check("example: the physics ray found the step under the paw (0.1 m)", fox.PawWeight > 0.99 && Math.abs(fox.PawGround[2] - 0.1 / 0.0254) < 0.05, JSON.stringify(fox.PawGround));
      check("example: the paw stands above the step", fox.Paw[2] > fox.PawGround[2] && fox.Paw[2] < fox.PawGround[2] + 12, fox.Paw[2]);
      check("example: another component read this frame's tail bone (no readback)", dist(ball.Tip, fox.TailTip) < 1e-4, `${JSON.stringify(ball.Tip)} vs ${JSON.stringify(fox.TailTip)}`);
      check("example: the tail bone has a velocity", Math.hypot(...ball.TipVelocity) > 1 && Math.hypot(...ball.TipVelocity) < 2000, JSON.stringify(ball.TipVelocity));
      check("example: the ball's contacts threw sparks", ball.Hits >= 1, ball.Hits);
    }
    const d = JSON.parse(fs.readFileSync(dbg, "utf8"));
    const ops = (d.json?.nodes || []).map(n => n.op).join(" ");
    check("debug: the call tree of the last Animate", ops === "Sample Sample Blend Sample Layer Inertial LookAt TwoBone FootPlant Spring Spring Spring Commit", ops);
    const nodes = d.json?.nodes || [];
    check("debug: clips, weights and parents", nodes[0]?.clip === "Walk" && nodes[1]?.clip === "Run" && nodes[3]?.clip === "Survey" && Math.abs(nodes[0].weight + nodes[1].weight - 1) < 1e-5 &&
      nodes[0].parent === 2 && nodes[3].parent === 4 && nodes[12].parent === -1 && nodes[4].args.mask === "b_Neck_04", JSON.stringify(nodes.slice(0, 5)).slice(0, 600));
    check("debug: IK targets", d.json?.ik?.length === 3 && d.json.ik[0].op === "LookAt" && d.json.ik[0].target.length === 3, JSON.stringify(d.json?.ik).slice(0, 300));
    check("debug: 24 world bones and their names", d.bones.length === 24 * 8 && d.skeleton?.joints?.length === 24 && d.skeleton.joints.some(j => j.name === "b_Head_05"), `${d.bones.length} ${d.skeleton?.joints?.length}`);
    // bones are the scene's metres: the head bone is where the component saw it
    const hj = (d.skeleton?.joints || []).findIndex(j => j.name === "b_Head_05");
    if (fox) check("debug: the bones agree with what the component saw", dist(toSbox(d.bones.slice(hj * 8, hj * 8 + 3)), fox.Head) < 0.01, `${toSbox(d.bones.slice(hj * 8, hj * 8 + 3))} vs ${fox.Head}`);
    console.log(`     debug readbacks: json ${d.ms.json} ms, bones ${d.ms.bones} ms`);
  } catch (e) { check("example: runs", false, String(e.message).slice(0, 2000)); }
}

// ------------------------------------------------------------------ perf
if (on("perf")) {
  if (!fs.existsSync(path.join(MODELS, "soldiers", "ScifiSoldier_01.glb"))) console.log("skip perf: no examples/animation-playground/models (anim-game's converted content)");
  else try {
    const scopes = out => Object.fromEntries([...out.matchAll(/SGPU_PROFILE (\{.*\})/g)].map(m => JSON.parse(m[1])).map(j => [j.scope, j.mean_ms]));
    const gpuDir = path.join(OUT, "perf-gpu"), cpuDir = path.join(OUT, "perf-cpu");
    makeScene(gpuDir, 1000, false);
    const g = play(gpuDir, "perf-gpu", 120, [], { SGPU_GPU_PROFILE: "1" });
    const gs = scopes(g.out);
    check("perf: 1000 characters animate on the GPU", gs["event:Crowd.OnAnimate"] > 0 && !g.errors.length, g.errors.slice(0, 2).join(" | "));
    console.log(`     GPU, 1000 characters x 88 joints (blend, layer, two-bone IK x 2, look-at): Animate ${gs["event:Crowd.OnAnimate"]?.toFixed(3)} ms per frame; ` +
      `whole frame ${g.stats.gpu_ms} ms (shadows ${gs["scene.shadows"]?.toFixed(2)}, depth ${gs["scene.depth_prepass"]?.toFixed(2)}, opaque ${gs["scene.opaque"]?.toFixed(2)})`);
    makeScene(cpuDir, 100, true);
    const c = play(cpuDir, "perf-cpu", 180, [], { SGPU_CPU_PROFILE: "1" });
    const ms = [...c.out.matchAll(/SGPU_CPU_PROFILE \{"scope":"components.cpu_frame","mean_ms":([0-9.]+)\}/g)].map(m => Number(m[1]));
    check("perf: 100 characters animate on the CPU", ms.length >= 2 && !c.errors.length, c.errors.slice(0, 2).join(" | "));
    console.log(`     CPU, 100 characters x 88 joints: ${ms[ms.length - 1]?.toFixed(3)} ms per frame (one thread; first second ${ms[0]?.toFixed(2)} ms with the library's first calls)`);
    console.log("     memory per character on the GPU (Joints = 96, Poses = 4): scratch 18.4 KB + kept state 15.4 KB + debug 2 KB, and 88 x 272 B = 23.9 KB of skinning buffers");
  } catch (e) { check("perf: runs", false, String(e.message).slice(0, 2000)); }
}

console.log(failures.length ? `\n${failures.length} FAILED: ${failures.join("; ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
