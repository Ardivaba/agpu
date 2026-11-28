#!/usr/bin/env node
// The Frontier project's walking player (examples/frontier: Code/FpsCamera.gs on the colliders tools/colliders.py
// gives every scene), headless with scripted keys and mouse. One player process at a time, 640x360 except where
// pixels are compared. Output in tests/frontier/out/.
//
//   node tests/frontier/run.mjs [names...]     all, or only the named groups: start block ground step jump
//                                                      wander scenes cost
//
// start    every scene's first frames are pixel for pixel what the same scene renders without any physics body (a copy
//          of the project with the bodies taken out): colliders and the player's capsule change nothing until a key
// block    walking straight at a vehicle, a wall, a rock stops the player at its face, and it slides along it
// ground   the feet are on the ground wherever the player walks: over the harvest's dunes, flat elsewhere
// step     a paving slab and a low stone are walked up; a boulder and a crate are not
// jump     a jump rises, comes down and lands; a jump towards a crate lands on top of it
// wander   a minute of scripted wandering per scene (one run each) ends on the ground, outside every collider, without
//          ever having fallen out of the world
// scenes   the number keys still load scenes, and the compound's 24 m drop from its key-art camera lands on the ground
// cost     GPU frame time per scene with and without the colliders (reported; fails only when physics costs over 3 ms)
//
// Positions are the game's (inches, x forward, y left, z up). The ruler is tools/colliders.py --probe (python3 with
// numpy, as the scene generators need): the ground under a point and the distance to the nearest collider surface.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const TOOLS = path.join(NATIVE, ".toolchain");
const PROJECT = path.join(NATIVE, "examples", "frontier");
const PLAIN = path.join(OUT, "plain");
const SCENES = ["camp", "outpost", "harvest", "compound", "town"];
const KEY = { W: 87, A: 65, S: 83, D: 68, Shift: 16, Space: 32 };
const wanted = process.argv.slice(2).filter(a => !a.startsWith("--"));
const on = name => !wanted.length || wanted.includes(name);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- running the player
function run(project, scene, frames, input, opts = {}) {
  const name = opts.name || `${scene}-${frames}`;
  const dump = path.join(OUT, name + ".json");
  const args = [project, "--tools", TOOLS, "--headless", "--scene", scene, "--frames", String(frames), "--dt", "0.0166667",
    "--width", String(opts.width || 640), "--height", String(opts.height || 360), "--dump-components", dump];
  if (opts.shot) args.push("--screenshot", opts.shot);
  if (input) args.push("--input", input);
  const r = spawnSync(PLAYER, args, { encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, ...(opts.env || {}) } });
  const out = (r.stdout || "") + (r.stderr || "");
  const result = /SGPU_RESULT (\{.*\})/.exec(out);
  if (!result || !fs.existsSync(dump)) throw new Error(`${name}: the player failed\n${out.slice(-3000)}`);
  const stats = JSON.parse(result[1]);
  const errors = out.split("\n").filter(l => /\[sgpu error\]|physics: /.test(l) && !/kernels/.test(l));
  const player = JSON.parse(fs.readFileSync(dump, "utf8")).find(c => c.type === "FpsCamera");
  const means = [...out.matchAll(/SGPU_FRAMES \{.*?"mean_ms":([0-9.]+)/g)].map(m => Number(m[1]));
  return { player, stats, errors, means, loads: (out.match(/scene \d+ '[^']*' loaded/g) || []).length };
}
// the yaw the player turns to (degrees, left positive): the mouse moves at frame 5, before any key
const turn = yaw => `5:m:${Math.round(-yaw / 0.15)}:0`;
const hold = (key, from, to) => `${from}:${key}:1` + (to ? `;${to}:${key}:0` : "");
const script = (...parts) => parts.filter(Boolean).join(";");

// the ruler: [{ ground, on, clearance, near, radius, step }] for feet positions in a scene
function probe(scene, points) {
  const r = spawnSync("python3", [path.join(PROJECT, "tools", "colliders.py"), "--probe", path.join(PROJECT, scene + ".json"), ...points.map(p => p.join(","))], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`the probe failed (python3 with numpy is needed)\n${r.stderr}`);
  return JSON.parse(r.stdout);
}
const where = p => `feet (${p.Feet.map(v => v.toFixed(1)).join(", ")}) grounded ${p.Grounded} rise ${p.Rise.toFixed(0)}`;
// standing where a player can stand: on the ground under it, outside every wall
function standing(scene, p) {
  const [at] = probe(scene, [p.Feet]);
  const onGround = at.ground !== null && Math.abs(p.Feet[2] - at.ground) <= 1.0;
  const outside = at.clearance >= at.radius - 1.0;
  return { ok: p.Grounded === 1 && onGround && outside, at, text: `${where(p)}; ground ${at.ground === null ? "none" : at.ground.toFixed(2)} (${at.on}), ${at.clearance.toFixed(1)} from ${at.near} (radius ${at.radius})` };
}

// the project without physics: the same files, the scenes without bodies, no "physics" block
function plainProject() {
  fs.mkdirSync(PLAIN, { recursive: true });
  for (const entry of fs.readdirSync(PROJECT, { withFileTypes: true })) {
    const from = path.join(PROJECT, entry.name), to = path.join(PLAIN, entry.name);
    if (entry.name === ".sgpu" || entry.name === "out") continue;
    if (entry.name === "Code") fs.cpSync(from, to, { recursive: true });
    else if (entry.isDirectory()) fs.symlinkSync(from, to, "junction");
    else if (!entry.name.endsWith(".json")) fs.copyFileSync(from, to);
  }
  const project = JSON.parse(fs.readFileSync(path.join(PROJECT, "project.json"), "utf8"));
  delete project.sgpu.physics;
  fs.writeFileSync(path.join(PLAIN, "project.json"), JSON.stringify(project, null, 1));
  const counts = {};
  for (const scene of SCENES) {
    const doc = JSON.parse(fs.readFileSync(path.join(PROJECT, scene + ".json"), "utf8"));
    counts[scene] = doc.entities.filter(e => e.body).length;
    for (const e of doc.entities) delete e.body;
    fs.writeFileSync(path.join(PLAIN, scene + ".json"), JSON.stringify(doc));
  }
  return counts;
}

const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + detail}`); if (!ok) failures.push(name); };
const group = (name, body) => {
  if (!on(name)) return;
  try { body(); } catch (e) { console.log(String(e.message || e)); failures.push(name); }
};

// ---------------------------------------------------------------- start
let bodies = null;
group("start", () => {
  bodies = plainProject();
  for (const scene of SCENES) {
    const a = path.join(OUT, `start-${scene}.png`), b = path.join(OUT, `start-${scene}-plain.png`);
    const solid = run(PROJECT, scene, 6, "", { name: `start-${scene}`, shot: a, width: 1280, height: 720 });
    const plain = run(PLAIN, scene, 6, "", { name: `start-${scene}-plain`, shot: b, width: 1280, height: 720 });
    const same = fs.readFileSync(a).equals(fs.readFileSync(b));
    const p = solid.player, q = plain.player;
    const still = p.Awake === 0 && p.Feet.every((v, i) => v === q.Feet[i]) && p.Height === q.Height && p.Height === p.EyeHeight;
    check(`start ${scene}`, bodies[scene] > 10 && same && still && !solid.errors.length,
      `${bodies[scene]} bodies; the picture is ${same ? "the same" : "different"} (${a}); ${where(p)} height ${p.Height}; ${solid.errors.join(" | ")}`);
  }
});

// ---------------------------------------------------------------- block
// walking at `yaw` from frame 10 for `frames`: free walking would cover `free` inches; the thing in the way holds the
// player `short` inches or more behind that, standing at its face, and (slide) carries it sideways off its line;
// `until`: the frame W is let go (the player has stopped when it is measured)
const BLOCKS = [
  { scene: "camp", what: "the bike", yaw: -17, frames: 480, short: 150 },
  { scene: "outpost", what: "the drifter and his bike", yaw: 0, frames: 330, short: 10, slide: 3 },
  { scene: "harvest", what: "the crawler", yaw: 0, frames: 400, short: 250 },
  { scene: "compound", what: "the front wall", yaw: 0, frames: 500, run: true, short: 500, near: /wall/i },
  { scene: "compound", what: "the front wall, at a slant: along it and through the gate", yaw: 3, frames: 700, until: 640, run: true, short: 100, slide: 100, beyond: 1700 },
  { scene: "town", what: "the motorbike", yaw: 0, frames: 210, short: 30, slide: 20 },
  { scene: "town", what: "the boulder to the right", yaw: -93.7, frames: 220, short: 100 },
];
group("block", () => {
  for (const b of BLOCKS) {
    const speed = b.run ? 300 : 120;
    const r = run(PROJECT, b.scene, b.frames, script(turn(b.yaw), hold(KEY.W, 10, b.until), b.run && hold(KEY.Shift, 10)), { name: `block-${b.scene}-${b.yaw}` });
    const p = r.player, yaw = b.yaw * Math.PI / 180;
    const free = speed * (b.frames - 10) / 60;
    const along = p.Feet[0] * Math.cos(yaw) + p.Feet[1] * Math.sin(yaw), aside = Math.abs(-p.Feet[0] * Math.sin(yaw) + p.Feet[1] * Math.cos(yaw));
    const s = standing(b.scene, p);
    const ok = s.ok && along <= free - b.short && along > 50 && (!b.slide || aside >= b.slide) && (!b.near || b.near.test(s.at.near)) && (!b.beyond || p.Feet[0] > b.beyond);
    check(`block ${b.scene}: ${b.what}`, ok, `${along.toFixed(0)} in along (free ${free.toFixed(0)}), ${aside.toFixed(0)} aside; ${s.text}`);
  }
});

// ---------------------------------------------------------------- ground
group("ground", () => {
  // the dunes: running uphill to the left for ten seconds, checked on the way
  let rose = 0, worst = 0, text = "";
  for (const frames of [100, 250, 400, 600]) {
    const p = run(PROJECT, "harvest", frames, script(turn(60), hold(KEY.W, 10), hold(KEY.Shift, 10)), { name: `ground-harvest-${frames}` }).player;
    const [at] = probe("harvest", [p.Feet]);
    const off = at.ground === null ? 999 : Math.abs(p.Feet[2] - at.ground);
    worst = Math.max(worst, p.Grounded === 1 ? off : 999); rose = p.Feet[2];
    text += `${frames}: z ${p.Feet[2].toFixed(2)} ground ${at.ground === null ? "none" : at.ground.toFixed(2)} (${at.on}); `;
  }
  check("ground harvest: up the dunes", worst <= 0.5 && rose > 150, text);
  // back down and across: the feet come down with the ground as well
  const down = run(PROJECT, "harvest", 500, script(turn(60), hold(KEY.W, 10, 250), hold(KEY.S, 250, 440), hold(KEY.Shift, 10)), { name: "ground-harvest-down" }).player;
  const s = standing("harvest", down);
  check("ground harvest: and back down", s.ok && down.Feet[2] < 40, s.text);
  for (const scene of ["camp", "outpost", "town"]) {
    const p = run(PROJECT, scene, 300, script(turn(140), hold(KEY.W, 10, 240)), { name: `ground-${scene}` }).player;
    const st = standing(scene, p);
    check(`ground ${scene}`, st.ok && Math.hypot(p.Feet[0], p.Feet[1]) > 300, st.text);
  }
});

// ---------------------------------------------------------------- step
group("step", () => {
  // the town, straight ahead: round the motorbike and onto a paving slab (a couple of inches up)
  const slab = run(PROJECT, "town", 390, script(hold(KEY.W, 10)), { name: "step-town-slab" }).player;
  const s = standing("town", slab);
  check("step town: onto a paving slab", s.ok && s.at.on === "Paving" && slab.Feet[2] > 1.5 && slab.Feet[2] < 3, s.text);
  // the compound: running at the front wall, the last stones before it are walked up (the player stops on one)
  const stone = run(PROJECT, "compound", 500, script(hold(KEY.W, 10), hold(KEY.Shift, 10)), { name: "step-compound-stone" }).player;
  const t = standing("compound", stone);
  check("step compound: onto a stone", t.ok && t.at.on === "Stone" && stone.Feet[2] > 1.5 && stone.Feet[2] < 16, t.text);
  // the town's crate is a metre tall: walked at, it is a wall
  const crate = run(PROJECT, "town", 420, script(turn(-18.1), hold(KEY.W, 10)), { name: "step-town-crate" }).player;
  const c = standing("town", crate);
  check("step town: a crate is not a step", c.ok && crate.Feet[2] < 1 && /Crate|Bin/.test(c.at.near) && c.at.clearance < c.at.radius + 1, c.text);
});

// ---------------------------------------------------------------- jump
group("jump", () => {
  const tap = script(hold(KEY.W, 10, 14), hold(KEY.Space, 100, 102));
  const before = run(PROJECT, "town", 99, tap, { name: "jump-before" }).player;
  const apex = run(PROJECT, "town", 118, tap, { name: "jump-apex" }).player;
  const after = run(PROJECT, "town", 150, tap, { name: "jump-after" }).player;
  check("jump: up and down again", before.Grounded === 1 && apex.Grounded === 0 && apex.Feet[2] - before.Feet[2] > 26 && apex.Feet[2] - before.Feet[2] < 36 &&
    after.Grounded === 1 && Math.abs(after.Feet[2] - before.Feet[2]) < 0.5, `before ${where(before)}; apex ${where(apex)}; after ${where(after)}`);
  // towards the town's crate (0.74 m), jumping a step before it and letting go of W over it
  const onto = run(PROJECT, "town", 460, script(turn(-18.1), hold(KEY.W, 10, 375), hold(KEY.Space, 350, 352)), { name: "jump-crate" }).player;
  const s = standing("town", onto);
  check("jump: onto a crate", s.ok && s.at.on === "Crate" && onto.Feet[2] > 25, s.text);
});

// ---------------------------------------------------------------- wander
// a minute of keys and mouse from a fixed seed: W mostly held, turns, strafes, runs and jumps; still for the last second
function wanderScript(seed) {
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const parts = [hold(KEY.W, 10, 3540)];
  for (let f = 60; f < 3500; f += 45 + Math.floor(random() * 60)) {
    const what = random();
    if (what < 0.45) parts.push(`${f}:m:${Math.round((random() - 0.5) * 900)}:0`);
    else if (what < 0.6) parts.push(hold(KEY.Space, f, f + 2));
    else if (what < 0.75) parts.push(hold(KEY.Shift, f, f + 120));
    else if (what < 0.87) parts.push(hold(KEY.A, f, f + 40));
    else parts.push(hold(KEY.D, f, f + 40));
  }
  return parts.join(";");
}
const wanderCost = {};
group("wander", () => {
  SCENES.forEach((scene, i) => {
    const r = run(PROJECT, scene, 3600, wanderScript(1234 + i * 77), { name: `wander-${scene}`, env: { SGPU_GPU_FRAMES: "1" } });
    const p = r.player, s = standing(scene, p);
    wanderCost[scene] = r.means.length ? r.means.reduce((a, b) => a + b, 0) / r.means.length : NaN;
    const far = Math.hypot(p.Feet[0] - p.Spawn[0], p.Feet[1] - p.Spawn[1]);
    check(`wander ${scene}`, s.ok && p.Falls === 0 && far > 100 && !r.errors.length, `${s.text}; ${far.toFixed(0)} in from the start, ${p.Falls} falls; ${r.errors.join(" | ")}`);
  });
});

// ---------------------------------------------------------------- scenes
group("scenes", () => {
  // the compound from its key-art camera, 24 m up: in the air a second after the first step, on the ground after three
  const go = script(hold(KEY.W, 10, 200));
  const air = run(PROJECT, "compound", 60, go, { name: "scenes-drop-air" }).player;
  const down = run(PROJECT, "compound", 260, go, { name: "scenes-drop-down" }).player;
  const s = standing("compound", down);
  check("scenes: the compound's drop lands", air.Grounded === 0 && air.Feet[2] > 400 && air.Rise < -300 && s.ok && Math.abs(down.Feet[2]) < 1 && down.Height === down.StandHeight && down.Falls === 0,
    `in the air ${where(air)}; down ${s.text}, eyes ${down.Height}`);
  // from the camp, 4 loads the compound; walking there works the same (the player logs the starting scene's load too)
  const sw = run(PROJECT, "camp", 400, script(hold(52, 30, 32), hold(KEY.W, 120, 340)), { name: "scenes-switch" });
  const p = sw.player, t = standing("compound", p);
  check("scenes: 4 loads the compound, and it is solid too", sw.loads === 2 && p.EyeHeight > 900 && p.Awake === 1 && t.ok && p.Feet[0] > 200, `${sw.loads} loads, eye height ${p.EyeHeight}; ${t.text}`);
  // and 1 comes back to the camp's own start
  const back = run(PROJECT, "camp", 300, script(hold(52, 30, 32), hold(49, 150, 152)), { name: "scenes-back" });
  check("scenes: 1 comes back", back.loads === 3 && back.player.Awake === 0 && Math.abs(back.player.EyeHeight - 43.3) < 0.01, `${back.loads} loads, eye height ${back.player.EyeHeight}`);
});

// ---------------------------------------------------------------- cost
group("cost", () => {
  if (!bodies) bodies = plainProject();
  console.log("\nGPU frame time, 640x360, mean of frames 120..480 (ms)   plain = the same scene without bodies or physics");
  let worst = 0;
  for (const scene of SCENES) {
    const mean = r => r.means.slice(1).reduce((a, b) => a + b, 0) / Math.max(r.means.length - 1, 1);
    const plain = mean(run(PLAIN, scene, 485, "", { name: `cost-${scene}-plain`, env: { SGPU_GPU_FRAMES: "1" } }));
    const still = mean(run(PROJECT, scene, 485, "", { name: `cost-${scene}-still`, env: { SGPU_GPU_FRAMES: "1" } }));
    const walking = mean(run(PROJECT, scene, 485, script(hold(KEY.W, 10), `60:m:-3:0`), { name: `cost-${scene}-walking`, env: { SGPU_GPU_FRAMES: "1" } }));
    worst = Math.max(worst, still - plain, walking - plain);
    console.log(`  ${scene.padEnd(9)} ${String(bodies[scene]).padStart(4)} bodies   plain ${plain.toFixed(2)}   standing ${still.toFixed(2)} (${(still - plain >= 0 ? "+" : "") + (still - plain).toFixed(2)})   walking ${walking.toFixed(2)} (${(walking - plain >= 0 ? "+" : "") + (walking - plain).toFixed(2)})` +
      (wanderCost[scene] ? `   wandering ${wanderCost[scene].toFixed(2)}` : ""));
  }
  check("cost: physics is under 3 ms a frame", worst < 3, `${worst.toFixed(2)} ms`);
});

console.log(failures.length ? `\n${failures.length} failed: ${failures.join(", ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
