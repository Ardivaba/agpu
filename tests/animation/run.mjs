#!/usr/bin/env node
// Animation as code (docs/animation.md; shaders/components/sgpu_anim.glsl). Output in tests/animation/out/.
//
//   node tests/animation/run.mjs [compare] [example] [clones] [perf] [--no-build]   (no argument: all but perf)
//
// Builds the runtime first (node build.mjs --jobs 4: a no-op when nothing changed) unless --no-build. Exit code 1 on
// any failure; every check prints "ok" or "FAIL name: detail".
//
// compare   tests/animation/compare: 16 foxes, one operation each (sample, blend, masked layer, additive, mirror,
//           inertial switch, two-bone IK, look-at, chain IK, spring bones, lock root, two-bone with a pole, foot plant,
//           the same switch without inertial blending, two-bone IK out of reach, a ragdoll blend without a ragdoll),
//           60 frames. The same PoseProbe.gs runs as a GpuComponent and as a CpuComponent: the sum of all bones' world
//           positions, three single bones and the sum over all 60 frames must agree within TOLERANCE inches; then
//           what each operation must do (IK reach, the inertial switch has no pop and converges, ...).
// example   examples/animation-basics, 200 frames: the paw stands on the step the physics ray found, another
//           component read the tail bone of the same frame, sparks flew, the debug data says what Animate did.
// perf      (needs anim-game's converted soldiers, examples/animation-playground/models, git-ignored) the crowd case:
//           1000 characters of 88 joints on the GPU, 100 on the CPU: prints the measured milliseconds and fails
//           above PERF_GPU_MS / PERF_CPU_MS (about twice what an M1 Pro measures: a regression, not noise).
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
const PERF_GPU_MS = 3.0;   // Animate of 1000 soldiers on the GPU (measured 1.4 ms, M1 Pro)
const PERF_CPU_MS = 2.6;   // Animate of 100 soldiers on the CPU, one thread (measured 1.3 ms)
const want = process.argv.slice(2).filter(a => !a.startsWith("--"));
const on = name => (want.length ? want.includes(name) : name !== "perf");   // no argument: compare, example, clones

fs.mkdirSync(OUT, { recursive: true });
const failures = [];
if (!process.argv.includes("--no-build")) {
  const b = spawnSync(process.execPath, [path.join(ROOT, "build.mjs"), "--jobs", "4"], { cwd: ROOT, encoding: "utf8", timeout: 580000 });
  if (b.status !== 0) { console.log(`FAIL build\n${((b.stdout || "") + (b.stderr || "")).slice(-3000)}`); process.exit(1); }
}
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
// a clips file for the fox: "Travel" moves the root joint (_rootJoint) 50 m forward (+Z) and 10 m up over 1 s
function travelClip() {
  const data = Buffer.from(new Float32Array([0, 1, 0, 0, 0, 0, 10, 50]).buffer);
  return JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "_rootJoint" }],
    buffers: [{ byteLength: data.length, uri: "data:application/octet-stream;base64," + data.toString("base64") }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 24 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] }, { bufferView: 1, componentType: 5126, count: 2, type: "VEC3" }],
    animations: [{ name: "Travel", samplers: [{ input: 0, output: 1, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] }],
  });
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
    // root motion on (RootProbe) and the default, in place (InPlaceProbe: the same without the attribute)
    let root = fs.readFileSync(path.join(src, "Code", "RootProbe.gs"), "utf8");
    if (cpu) root = root.replace(": GpuComponent", ": CpuComponent");
    fs.writeFileSync(path.join(dir, "Code", "RootProbe.gs"), root);
    fs.writeFileSync(path.join(dir, "Code", "InPlaceProbe.gs"), root.replace(/RootProbe/g, "InPlaceProbe").replace(", Animation( RootMotion = true )", ", Animation( Poses = 2 )"));
    fs.writeFileSync(path.join(dir, "travel.gltf"), travelClip());
    return dir;
  };
  try {
    const dbgG = path.join(OUT, "compare-gpu-debug.json"), dbgC = path.join(OUT, "compare-cpu-debug.json");
    const gpu = play(variant("compare-gpu", false), "compare-gpu", 60, ["--validation", "--anim-debug", "31:" + dbgG]);
    const cpu = play(variant("compare-cpu", true), "compare-cpu", 60, ["--validation", "--anim-debug", "31:" + dbgC]);
    check("compare: GPU run is clean", !gpu.errors.length && !gpu.stats.validation_errors, gpu.errors.slice(0, 3).join(" | ") + ` validation ${gpu.stats.validation_errors}`);
    check("compare: CPU run is clean", !cpu.errors.length && !cpu.stats.validation_errors, cpu.errors.slice(0, 3).join(" | ") + ` validation ${cpu.stats.validation_errors}`);
    const probes = r => Object.fromEntries(r.components.filter(c => c.type === "PoseProbe").map(c => [c.Mode, c]));
    const G = probes(gpu), C = probes(cpu);
    const names = ["sample", "blend", "layer (bone mask)", "additive", "mirror", "inertial switch", "two-bone IK", "look-at", "chain IK", "spring bones", "lock root",
      "two-bone IK with pole", "foot plant", "switch without inertial", "two-bone IK out of reach", "ragdoll blend, no ragdoll"];
    const N = names.length;
    check(`compare: ${N} probes on each back end, 24 joints, 60 frames`, Object.keys(G).length === N && Object.keys(C).length === N && G[0]?.Joints === 24 && C[0]?.Joints === 24 && G[0]?.Frames === 60 && C[0]?.Frames === 60,
      `${Object.keys(G).length} / ${Object.keys(C).length}, joints ${G[0]?.Joints} / ${C[0]?.Joints}, frames ${G[0]?.Frames} / ${C[0]?.Frames}`);
    let worst = 0, worstTrail = 0;
    for (let m = 0; m < N; m++) {
      const g = G[m], c = C[m];
      if (!g || !c) { check(`compare: ${names[m]}`, false, "missing"); continue; }
      // the sum is over 24 joints: its tolerance is 24 single ones
      const d = Math.max(dist(g.Sum, c.Sum) / 24, dist(g.Head, c.Head), dist(g.Foot, c.Foot), dist(g.Tail, c.Tail), dist(g.Root, c.Root));
      // the trail sums 3 bones over 60 frames: per bone and frame
      const dt = dist(g.Trail, c.Trail) / 180;
      worst = Math.max(worst, d); worstTrail = Math.max(worstTrail, dt);
      check(`compare: ${names[m]}: GPU and CPU agree (last frame ${d.toFixed(5)} in, every frame ${dt.toFixed(5)} in)`, d <= TOLERANCE && dt <= TOLERANCE && Number.isFinite(d + dt),
        `differ by ${d} inches at the end, ${dt} per bone and frame`);
    }
    console.log(`     largest GPU / CPU difference over all probes: ${worst.toFixed(6)} inches (last frame), ${worstTrail.toFixed(6)} (all frames)`);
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
    // inertial switch: the source changes at 0.6 s (frame 36). Without inertial blending the head pops; with it the
    // largest frame-to-frame step stays near the plain walk's, and 0.4 s (3.3 half lives) later it is close to the new source
    const pop = G[13].MaxStep, eased = G[5].MaxStep, walkStep = G[0].MaxStep;
    check(`inertial: no pop at the switch (largest step ${eased.toFixed(3)} in, ${pop.toFixed(3)} without, walk ${walkStep.toFixed(3)})`, eased < 0.5 * pop && eased < 2.5 * walkStep, `${eased} vs ${pop}, walk ${walkStep}`);
    const left = dist(rel(5, "Head"), rel(13, "Head")), jump = moved(13, "Head");
    check(`inertial: converges to the new source (${left.toFixed(3)} in left of ${jump.toFixed(3)})`, left < 0.25 * jump && jump > 0.5, `${left} of ${jump}`);
    // two-bone IK out of reach: the leg straightens towards the target, the foot stops at thigh + calf from the hip
    const t14 = target(14), hipToTarget = dist(G[14].Hip, t14), hipToFoot = dist(G[14].Hip, G[14].Foot);
    const along = ((G[14].Foot[0] - G[14].Hip[0]) * (t14[0] - G[14].Hip[0]) + (G[14].Foot[1] - G[14].Hip[1]) * (t14[1] - G[14].Hip[1]) + (G[14].Foot[2] - G[14].Hip[2]) * (t14[2] - G[14].Hip[2])) / (hipToFoot * hipToTarget);
    check(`two-bone IK out of reach: target ${hipToTarget.toFixed(2)} in away, reach ${G[14].Reach.toFixed(2)}`, hipToTarget > 1.2 * G[14].Reach, `${hipToTarget} vs ${G[14].Reach}`);
    check(`two-bone IK out of reach: the leg is straight (hip to foot ${hipToFoot.toFixed(3)} of ${G[14].Reach.toFixed(3)} in) and points at the target (cos ${along.toFixed(5)})`,
      Math.abs(hipToFoot - G[14].Reach) < 0.01 * G[14].Reach && along > 0.999, `${hipToFoot} / ${G[14].Reach}, cos ${along}`);
    check("ragdoll blend without a ragdoll: the pose is unchanged", moved(15, "Head") < 1e-3 && moved(15, "Foot") < 1e-3 && moved(15, "Tail") < 1e-3, `head ${moved(15, "Head")}`);
    // root motion: the generated Travel clip at 0.5 s moved the root 25 m forward, 5 m up (x 0.012 scale: 11.8 in, 2.4 in)
    const one = (r, type) => r.components.find(c => c.type === type);
    for (const [label, r] of [["GPU", gpu], ["CPU", cpu]]) {
      const rm = one(r, "RootProbe"), ip = one(r, "InPlaceProbe");
      if (!rm || !ip) { check(`root motion (${label}): both probes ran`, false, `${!!rm} ${!!ip}`); continue; }
      const off = c => c.Root.map((v, k) => v - c.RootRest[k]), horiz = v => Math.hypot(v[0], v[1]);
      const a = off(rm), b = off(ip);
      check(`root motion (${label}): RootMotion = true keeps the travel (${horiz(a).toFixed(2)} in forward, ${a[2].toFixed(2)} up)`, Math.abs(horiz(a) - 25 * 0.012 / 0.0254) < 0.2 && Math.abs(a[2] - 5 * 0.012 / 0.0254) < 0.1, JSON.stringify(a));
      check(`root motion (${label}): the default plays in place (${horiz(b).toFixed(4)} in forward, height kept ${b[2].toFixed(2)})`, horiz(b) < 1e-3 && Math.abs(b[2] - a[2]) < 1e-3, JSON.stringify(b));
      check(`root motion (${label}): RootDelta gives the travel either way (${horiz(rm.Delta).toFixed(1)} in)`, Math.abs(horiz(rm.Delta) - 25 / 0.0254) < 1 && dist(rm.Delta, ip.Delta) < 1e-3, JSON.stringify(rm.Delta));
    }
    for (const [label, file] of [["GPU", dbgG], ["CPU", dbgC]]) {
      const j = JSON.parse(fs.readFileSync(file, "utf8")).json;
      check(`debug (${label}): a third pose of a type with Poses = 2 is reported (poseOverflow ${j?.poseOverflow})`, j?.poseOverflow === 2, JSON.stringify(j).slice(0, 300));
    }
    for (const [label, R] of [["GPU", G], ["CPU", C]])
      check(`motion matching (${label}): the walk pose finds the walk at its time (${R[0].MatchTime.toFixed(4)} s for ${R[0].MatchWant.toFixed(4)}, cost ${R[0].MatchCost.toFixed(4)} sq in)`,
        R[0].MatchWalk === 1 && Math.abs(R[0].MatchTime - R[0].MatchWant) <= 0.5 / 30 + 1e-4 && R[0].MatchCost < 1, JSON.stringify({ walk: R[0].MatchWalk, t: R[0].MatchTime, want: R[0].MatchWant, cost: R[0].MatchCost }));
    check("motion matching: GPU and CPU find the same frame", G[0].MatchWalk === C[0].MatchWalk && Math.abs(G[0].MatchTime - C[0].MatchTime) < 1e-5, `${G[0].MatchTime} vs ${C[0].MatchTime}`);
    for (const [label, R] of [["GPU", G], ["CPU", C]])
      check(`Clips.Length / Duration outside Animate (${label}): ${R[0].OutsideLength} / ${R[0].OutsideDuration}`, Math.abs(R[0].OutsideLength - R[0].Length) < 1e-6 && R[0].OutsideDuration > 0 && R[0].OutsideDuration <= R[0].OutsideLength && R[0].OutsideMissing === 0,
        `${R[0].OutsideLength} vs ${R[0].Length}, duration ${R[0].OutsideDuration}, missing ${R[0].OutsideMissing}`);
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
    check("debug: no pose overflow in the example", d.json?.poseOverflow === false, d.json?.poseOverflow);
    check("debug: IK targets", d.json?.ik?.length === 3 && d.json.ik[0].op === "LookAt" && d.json.ik[0].target.length === 3, JSON.stringify(d.json?.ik).slice(0, 300));
    check("debug: 24 world bones and their names", d.bones.length === 24 * 8 && d.skeleton?.joints?.length === 24 && d.skeleton.joints.some(j => j.name === "b_Head_05"), `${d.bones.length} ${d.skeleton?.joints?.length}`);
    // bones are the scene's metres: the head bone is where the component saw it
    const hj = (d.skeleton?.joints || []).findIndex(j => j.name === "b_Head_05");
    if (fox) check("debug: the bones agree with what the component saw", dist(toSbox(d.bones.slice(hj * 8, hj * 8 + 3)), fox.Head) < 0.01, `${toSbox(d.bones.slice(hj * 8, hj * 8 + 3))} vs ${fox.Head}`);
    // the same data through request / poll (sg_game_anim_debug_request / _poll): no wait on the calling thread
    const A = d.async || {};
    check("debug async: poll gives the same call tree as the blocking read", JSON.stringify(A.json) === JSON.stringify(d.json), JSON.stringify(A.json).slice(0, 300));
    check("debug async: poll gives the same bones", A.bones?.length === d.bones.length && A.bones.every((v, i) => Math.abs(v - d.bones[i]) < 1e-5), `${A.bones?.length} vs ${d.bones.length}`);
    check(`debug async: request and poll return at once (${A.ms?.request} ms, ${A.ms?.poll} ms; landed after ${A.ms?.landed} ms, ${A.polls} polls)`, A.ms?.request < 1 && A.ms?.poll < 2, JSON.stringify(A.ms));
    console.log(`     debug readbacks: json ${d.ms.json} ms, bones ${d.ms.bones} ms (blocking); request ${A.ms?.request} ms + poll ${A.ms?.poll} ms`);
  } catch (e) { check("example: runs", false, String(e.message).slice(0, 2000)); }
}

// ------------------------------------------------------------------ clones
// tests/animation/clones: a fox with Walker is cloned 99 times (GameObject.Clone, engine2's clone path). Every clone
// must animate on its own (own phase, own kept state) and read its own bone back the same frame.
if (on("clones")) {
  try {
    const r = play(path.join(HERE, "clones"), "clones", 90, ["--validation"]);
    check("clones: runs clean", !r.errors.length && !r.stats.validation_errors, r.errors.slice(0, 3).join(" | ") + ` validation ${r.stats.validation_errors}`);
    const w = r.components.filter(c => c.type === "Walker");
    const clones = w.filter(c => c.CloneIndex >= 0);
    check(`clones: 1 + 99 animated foxes (${w.length}, indices ${new Set(clones.map(c => c.CloneIndex)).size})`, w.length === 100 && new Set(clones.map(c => c.CloneIndex)).size === 99 && w.every(c => c.Frames > 10), `${w.length} walkers, frames ${w.map(c => c.Frames).slice(0, 5)}`);
    const off = c => c.TailTip.map((v, k) => v - c.Home[k]);
    const bad = w.filter(c => dist(c.TailTip, c.BoneTip) > 1e-3);
    check(`clones: every clone reads its own tail bone this frame (worst ${Math.max(...w.map(c => dist(c.TailTip, c.BoneTip))).toFixed(5)} in)`, w.length && !bad.length, `${bad.length} differ, e.g. ${JSON.stringify(bad[0])}`.slice(0, 400));
    const c57 = clones.find(c => c.CloneIndex === 57), c0 = clones.find(c => c.CloneIndex === 0);
    check("clones: clone 57 stands where its code put it and animates its own phase", !!c57 && !!c0 && dist(c57.Home, c0.Home) > 100 && dist(off(c57), off(c0)) > 0.1 && dist(c57.TailTip, c57.Home) < 60,
      `${JSON.stringify(c57?.Home)} ${JSON.stringify(c57 && off(c57))} vs ${JSON.stringify(c0 && off(c0))}`);
  } catch (e) { check("clones: runs", false, String(e.message).slice(0, 2000)); }
}

// ------------------------------------------------------------------ ragdoll
// tests/animation/ragdoll: the partial-ragdoll seam with the ragdoll physics. The humanoid fixture (tests/ragdoll)
// holds its rest pose; its ragdoll starts at 0.5 s and Animate gives only the left arm to physics, then fades it home.
if (on("ragdoll")) {
  try {
    const r = play(path.join(HERE, "ragdoll"), "ragdoll", 200, ["--validation"]);
    check("ragdoll: runs clean", !r.errors.length && !r.stats.validation_errors, r.errors.slice(0, 3).join(" | ") + ` validation ${r.stats.validation_errors}`);
    const a = r.components.find(c => c.type === "ArmRagdoll" && !c.Drive), driven = r.components.find(c => c.type === "ArmRagdoll" && c.Drive > 0);
    if (!a) check("ragdoll: the component ran", false);
    else {
      const drop = a.HandRest[2] - a.HandHanging[2];
      check(`ragdoll: the masked arm is simulated: the hand fell ${drop.toFixed(1)} in`, a.Started === 1 && drop > 6, JSON.stringify({ rest: a.HandRest, hanging: a.HandHanging }));
      check(`ragdoll: the rest of the body keeps the animation (head moved ${dist(a.HeadRest, a.HeadHanging).toFixed(3)} in, pelvis ${dist(a.PelvisRest, a.PelvisHanging).toFixed(3)} in)`,
        dist(a.HeadRest, a.HeadHanging) < 0.5 && dist(a.PelvisRest, a.PelvisHanging) < 0.5, JSON.stringify({ head: [a.HeadRest, a.HeadHanging], pelvis: [a.PelvisRest, a.PelvisHanging] }));
      if (driven) {
        const dd = driven.HandRest[2] - driven.HandHanging[2];
        check(`ragdoll: drive 1 holds the simulated arm near the animation (hand fell ${dd.toFixed(1)} in, limp ${drop.toFixed(1)})`, driven.Started === 1 && dd < 0.5 * drop, JSON.stringify(driven.HandHanging));
      }
      check(`ragdoll: weight 0 blends the arm home (hand ${dist(a.HandRest, a.HandBack).toFixed(3)} in from rest)`, dist(a.HandRest, a.HandBack) < 0.5 && dist(a.HeadRest, a.HeadBack) < 0.5, JSON.stringify({ back: a.HandBack }));
    }
  } catch (e) { check("ragdoll: runs", false, String(e.message).slice(0, 2000)); }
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
    check(`perf: 1000 characters animate on the GPU under ${PERF_GPU_MS} ms`, gs["event:Crowd.OnAnimate"] > 0 && gs["event:Crowd.OnAnimate"] < PERF_GPU_MS && !g.errors.length, g.errors.slice(0, 2).join(" | ") + ` ${gs["event:Crowd.OnAnimate"]} ms`);
    console.log(`     GPU, 1000 characters x 88 joints (blend, layer, two-bone IK x 2, look-at): Animate ${gs["event:Crowd.OnAnimate"]?.toFixed(3)} ms per frame; ` +
      `whole frame ${g.stats.gpu_ms} ms (shadows ${gs["scene.shadows"]?.toFixed(2)}, depth ${gs["scene.depth_prepass"]?.toFixed(2)}, opaque ${gs["scene.opaque"]?.toFixed(2)})`);
    makeScene(cpuDir, 100, true);
    const c = play(cpuDir, "perf-cpu", 180, [], { SGPU_CPU_PROFILE: "1" });
    const ms = [...c.out.matchAll(/SGPU_CPU_PROFILE \{"scope":"components.cpu_frame","mean_ms":([0-9.]+)\}/g)].map(m => Number(m[1]));
    check(`perf: 100 characters animate on the CPU under ${PERF_CPU_MS} ms`, ms.length >= 2 && ms[ms.length - 1] < PERF_CPU_MS && !c.errors.length, c.errors.slice(0, 2).join(" | ") + ` ${ms[ms.length - 1]} ms`);
    console.log(`     CPU, 100 characters x 88 joints: ${ms[ms.length - 1]?.toFixed(3)} ms per frame (one thread; first second ${ms[0]?.toFixed(2)} ms with the library's first calls)`);
    // bones for everyone: the same crowds with a BoneReader on every soldier (8 reads per frame each)
    const gr = path.join(OUT, "perf-gpu-bones"), cr = path.join(OUT, "perf-cpu-bones");
    makeScene(gr, 1000, false, true);
    const gb = play(gr, "perf-gpu-bones", 120, [], { SGPU_GPU_PROFILE: "1" });
    const gbs = scopes(gb.out);
    const gread = gbs["event:BoneReader.OnUpdate"];
    check("perf: 1000 GPU components read 8 bones each", gread > 0 && !gb.errors.length, gb.errors.slice(0, 2).join(" | "));
    console.log(`     GPU, Bones.World / Velocity: 8000 reads ${gread?.toFixed(3)} ms per frame (event:BoneReader.OnUpdate)`);
    makeScene(cr, 100, true, true);
    const cb = play(cr, "perf-cpu-bones", 180, [], { SGPU_CPU_PROFILE: "1" });
    const cms = [...cb.out.matchAll(/SGPU_CPU_PROFILE \{"scope":"components.cpu_frame","mean_ms":([0-9.]+)\}/g)].map(m => Number(m[1]));
    const cread = cms[cms.length - 1] - ms[ms.length - 1];
    const comps = cb.components.filter(x => x.type === "BoneReader");
    check("perf: 100 CPU components read 8 bones each (this frame's, no readback)", cms.length >= 2 && comps.length === 100 && comps.every(x => Math.hypot(...x.Sum) > 0) && !cb.errors.length,
      `${comps.length} readers, ${cb.errors.slice(0, 2).join(" | ")}`);
    console.log(`     CPU, Bones.World / Velocity: 800 reads ${cread.toFixed(3)} ms per frame (${(cread / 800 * 1000).toFixed(2)} us per read; frame with readers ${cms[cms.length - 1]?.toFixed(3)} ms)`);
    // motion matching: 16 clips searched every frame by every soldier (every 2nd frame of each clip)
    for (const [n, cpuSide] of [[1000, false], [100, true]]) {
      const d = path.join(OUT, `perf-match-${cpuSide ? "cpu" : "gpu"}`);
      makeScene(d, n, cpuSide, false, "MatchCrowd");
      const r = play(d, `perf-match-${cpuSide ? "cpu" : "gpu"}`, cpuSide ? 120 : 120, [], cpuSide ? { SGPU_CPU_PROFILE: "1" } : { SGPU_GPU_PROFILE: "1" });
      const comps = r.components.filter(x => x.type === "MatchCrowd");
      const frames = comps.reduce((a, x) => a + x.Jumps, 0);
      const ms = cpuSide ? [...r.out.matchAll(/SGPU_CPU_PROFILE \{"scope":"components.cpu_frame","mean_ms":([0-9.]+)\}/g)].map(m => Number(m[1])).pop() : scopes(r.out)["event:MatchCrowd.OnAnimate"];
      check(`perf: motion matching, ${n} soldiers on the ${cpuSide ? "CPU" : "GPU"}: every one found matches (${frames} jumps)`, comps.length === n && comps.every(x => x.Playing >= 0) && !r.errors.length, `${comps.length} ${r.errors.slice(0, 2).join(" | ")}`);
      console.log(`     ${cpuSide ? "CPU" : "GPU"}, motion matching, ${n} soldiers x 16 clips searched every frame: ${ms?.toFixed(3)} ms per frame`);
    }
    console.log("     memory per character on the GPU (Joints = 96, Poses = 4): scratch 18.4 KB + kept state 15.4 KB + debug 2 KB, and 88 x 272 B = 23.9 KB of skinning buffers");
  } catch (e) { check("perf: runs", false, String(e.message).slice(0, 2000)); }
}

console.log(failures.length ? `\n${failures.length} FAILED: ${failures.join("; ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
