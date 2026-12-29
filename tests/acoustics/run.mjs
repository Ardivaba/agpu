#!/usr/bin/env node
// Headless acoustic tests (docs/audio-design.md "Tests"): each case writes a project into $TMPDIR (scene boxes with
// acoustic materials, a GLSL pass that keeps a looping positional sound alive at a fixed place), runs the player with
// SGPU_AUDIO_REPORT and checks the simulation's report against analytic values.
//
//   node tests/acoustics/run.mjs              all cases
//   node tests/acoustics/run.mjs shoebox      only the named cases
//
// shoebox      a closed 6 x 3 x 8 m wooden room: the ray-statistics T60 per band against Eyring (and Sabine), the
//              Schroeder T20 of the room's own response against Eyring, a deterministic report
// hole         a concrete wall between source and listener: the direct path through a 1 x 1 m hole is open, through
//              the wall it carries the wall's transmission per band
// ear          a camera far above a closed room, the ear inside it (Acoustics.SetEar): heard from the ear; the room is
//              invisible ("acousticOnly"), and what is not marked ("scene": "marked") hides nothing
// ownecho      the response at the ear itself (what a new sound begins with), 10 m from the world's middle: no echo above 1
// asleep       "start": "off": nothing is simulated until the game wakes it (Acoustics.SetActive), and nothing after it is
//              put to sleep again
// perf         GPU time of an update (rays, bounces, 1 / 16 / 64 sources) on the shoebox
//
// Every player run takes one of the team's heavy-job slots (editor-rs/tools/slot), one at a time.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const SLOT = path.join(NATIVE, "editor-rs", "tools", "slot");   // the team's three heavy-job slots
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-acoustics-"));
const only = process.argv.slice(2).filter(a => !a.startsWith("--"));
const INCH = 0.0254;

const results = [];
function check(test, name, cond, detail) {
  results.push({ test, name, ok: !!cond, detail });
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}

// ---------------------------------------------------------------- materials (must match src/audio/acoustics_materials.c)
const MAT = {
  wood: { abs: [0.15, 0.15, 0.11, 0.10, 0.07, 0.06, 0.07, 0.07], R: [16, 18, 20, 23, 26, 29, 27, 30] },
  concrete: { abs: [0.10, 0.10, 0.05, 0.06, 0.07, 0.09, 0.08, 0.08], R: [38, 40, 44, 50, 58, 65, 70, 75] },
  plaster: { abs: [0.29, 0.29, 0.10, 0.05, 0.04, 0.07, 0.09, 0.09], R: [14, 18, 26, 34, 40, 43, 38, 44] },
};
const AIR_DBKM = [0.1, 0.4, 1.0, 1.9, 3.7, 9.7, 32.8, 117.0];
const airM = b => AIR_DBKM[b] * 1e-3 * 0.2302585;   // energy per metre
function eyring(V, S, abs, b) { return 0.161 * V / (-S * Math.log(1 - abs[b]) + 4 * airM(b) * V); }
function sabine(V, S, abs, b) { return 0.161 * V / (S * abs[b] + 4 * airM(b) * V); }

// ---------------------------------------------------------------- scene helpers
function box(id, name, c, size, material) {
  return { id, name, position: c, scale: size, mesh: "box", material };
}
// a closed room: interior [x0,x1] x [y0,y1] x [z0,z1], walls t thick, all of one material
function room(lo, hi, t, material, idBase) {
  const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  return [
    box(idBase + 0, "Floor", [cx, y0 - t / 2, cz], [w + 2 * t, t, d + 2 * t], material),
    box(idBase + 1, "Ceiling", [cx, y1 + t / 2, cz], [w + 2 * t, t, d + 2 * t], material),
    box(idBase + 2, "WallW", [x0 - t / 2, cy, cz], [t, h, d], material),
    box(idBase + 3, "WallE", [x1 + t / 2, cy, cz], [t, h, d], material),
    box(idBase + 4, "WallN", [cx, cy, z0 - t / 2], [w, h, t], material),
    box(idBase + 5, "WallS", [cx, cy, z1 + t / 2], [w, h, t], material),
  ];
}
function scene(entities, listener, materials) {
  return {
    schema: 1,
    camera: { position: listener, target: [listener[0], listener[1], listener[2] - 1], fov: 70, near: 0.05, far: 500 },
    materials: materials.map(m => ({ name: m, color: [0.7, 0.7, 0.7, 1], acoustic: m })),
    meshes: [{ name: "box", primitive: "box", size: [1, 1, 1] }],
    entities,
  };
}
// GLSL: one looping sound per source, every frame, at its listener-space place (inches; camera looks down -Z)
function passGlsl(listener, sources, more = "") {
  const lines = sources.map((s, i) => {
    const l = [(s[0] - listener[0]) / INCH, (s[1] - listener[1]) / INCH, -(s[2] - listener[2]) / INCH];
    return `        sgSoundLoop(${i}, 0, vec3(${l.map(v => v.toFixed(3)).join(", ")}), 1.0, 1.0, 0.0);`;
  });
  return `void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    fragColor = vec4(0.0);
    if (int(fragCoord.x) == 0 && int(fragCoord.y) == 0) {
${lines.join("\n")}
${more}
    }
}
`;
}
function writeProject(name, sc, listener, sources, acoustics, more) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(sc, null, 1));
  fs.writeFileSync(path.join(dir, "emit.glsl"), passGlsl(listener, sources, more));
  fs.writeFileSync(path.join(dir, "image.glsl"), "void mainImage(out vec4 c, in vec2 p) { c = texture(iChannel0, p / iResolution.xy); }\n");
  const project = {
    info: { name },
    renderpass: [
      { type: "buffer", name: "Buffer A", file: "emit.glsl", outputs: [{ channel: 0, id: "A" }] },
      { type: "image", name: "Image", file: "image.glsl", inputs: [{ channel: 0, type: "scene" }] },
    ],
    sgpu: { tickRate: 60, scene: "scene.json", events: { voices: 64 }, audio: { acoustics } },
  };
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(project, null, 1));
  return dir;
}
function run(dir, frames, extraEnv = {}) {
  const report = path.join(dir, "report.ndjson");
  fs.rmSync(report, { force: true });
  const args = ["perl", "-e", "alarm 300; exec @ARGV", PLAYER, dir, "--headless", "--frames", String(frames),
    "--dt", String(1 / 60), "--width", "64", "--height", "64"];
  /* (Windows starts no shell script and has no perl: the player itself, the time limit is spawnSync's) */
  const win = process.platform === "win32";
  const r = spawnSync(win ? PLAYER : SLOT, win ? args.slice(4) : args, { env: { ...process.env, SGPU_AUDIO_REPORT: report, ...extraEnv }, encoding: "utf8", timeout: win ? 300 * 1000 : 4 * 3600 * 1000 });
  const out = (r.stdout || "") + (r.stderr || "");
  const m = /SGPU_RESULT (\{.*\})/.exec(out);
  const res = m ? JSON.parse(m[1]) : null;
  const lines = fs.existsSync(report) ? fs.readFileSync(report, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
  return { status: r.status, out, res, updates: lines };
}
const pct = (a, b) => (100 * (a - b) / b);
const fmt = a => a.map(v => v.toFixed(2)).join(" ");

// ---------------------------------------------------------------- cases
const cases = {
  shoebox() {
    const lo = [-3, 0, -4], hi = [3, 3, 4];
    const L = [-0.9, 1.6, 2], S = [1.2, 1.5, -2];
    const V = 6 * 3 * 8, Sa = 2 * (6 * 3 + 6 * 8 + 3 * 8);
    const sc = scene(room(lo, hi, 0.3, "wood", 1), L, ["wood"]);
    const dir = writeProject("shoebox", sc, L, [S], { quality: "high", rays: 8192, bounces: 160, irSeconds: 2.0, updateHz: 30, smoothing: 1 });
    const r = run(dir, 30);
    check("shoebox", "player ran", r.status === 0 && r.res, r.res ? `gpu ${r.res.gpu_ms} ms over ${r.res.frames} frames` : r.out.slice(-600));
    const u = r.updates.at(-1);
    check("shoebox", "report written", !!u, `${r.updates.length} updates`);
    if (!u) return;
    const ey = MAT.wood.abs.map((_, b) => eyring(V, Sa, MAT.wood.abs, b));
    const sa = MAT.wood.abs.map((_, b) => sabine(V, Sa, MAT.wood.abs, b));
    console.log(`    Eyring   ${fmt(ey)}\n    Sabine   ${fmt(sa)}\n    sim T60  ${fmt(u.listener.t60)}\n    sim T20  ${fmt(u.listener.t20)}\n    l free ${u.listener.lfree.toFixed(3)} m (4V/S = ${(4 * V / Sa).toFixed(3)}), escape ${u.listener.escape.toFixed(4)}`);
    check("shoebox", "mean free path = 4V/S within 5%", Math.abs(pct(u.listener.lfree, 4 * V / Sa)) < 5, `${u.listener.lfree.toFixed(3)} vs ${(4 * V / Sa).toFixed(3)}`);
    check("shoebox", "room is closed (no escapes)", u.listener.escape < 0.002, u.listener.escape);
    for (let b = 0; b < 8; b++)
      check("shoebox", `T60 band ${b} vs Eyring within 10%`, Math.abs(pct(u.listener.t60[b], ey[b])) < 10, `${u.listener.t60[b].toFixed(3)} vs ${ey[b].toFixed(3)} (${pct(u.listener.t60[b], ey[b]).toFixed(1)}%)`);
    for (let b = 2; b < 7; b++)
      check("shoebox", `Schroeder T20 band ${b} vs Eyring within 15%`, u.listener.t20[b] > 0 && Math.abs(pct(u.listener.t20[b], ey[b])) < 15, `${u.listener.t20[b].toFixed(3)} vs ${ey[b].toFixed(3)}`);
    const s = u.sources[0];
    check("shoebox", "source simulated, in sight", s && s.visible > 0.99 && s.direct[4] > 0.99, s ? `visible ${s.visible}, direct ${s.direct[4]}` : "none");
    check("shoebox", "distance", s && Math.abs(s.dist - Math.hypot(S[0] - L[0], S[1] - L[1], S[2] - L[2])) < 0.02, s && s.dist);
    check("shoebox", "early specular paths found (floor, ceiling, walls)", s && s.taps.length >= 6, s && s.taps.length);
    if (s) {
      // first-order image sources of the six surfaces: lengths
      const imgs = [[2 * lo[0] - S[0], S[1], S[2]], [2 * hi[0] - S[0], S[1], S[2]], [S[0], 2 * lo[1] - S[1], S[2]], [S[0], 2 * hi[1] - S[1], S[2]],
        [S[0], S[1], 2 * lo[2] - S[2]], [S[0], S[1], 2 * hi[2] - S[2]]].map(p => Math.hypot(p[0] - L[0], p[1] - L[1], p[2] - L[2]));
      let matched = 0;
      for (const len of imgs) if (s.taps.some(t => Math.abs(t.len - len) < 0.01)) matched++;
      check("shoebox", "first-order image-source lengths exact (6 surfaces)", matched === 6, `${matched}/6: ${imgs.map(v => v.toFixed(2)).join(" ")} | ${s.taps.map(t => t.len.toFixed(2)).join(" ")}`);
      check("shoebox", "reflected energy present", s.energy[4] > 0.01, s.energy[4]);
      console.log(`    source energy ${fmt(s.energy)}  drr ${s.drr} dB  edt ${fmt(s.edt)}`);
    }
    // determinism: the same run again gives the same report
    const r2 = run(dir, 30);
    const u2 = r2.updates.at(-1);
    check("shoebox", "deterministic (identical report on a second run)", u2 && JSON.stringify(u2.listener) === JSON.stringify(u.listener) &&
      JSON.stringify(u2.sources) === JSON.stringify(u.sources), u2 ? "" : "no report");
  },

  hole() {
    // a 0.3 m concrete wall at z = 0 from x -6..6, y 0..4 with a 1 x 1 m hole round x = 2, y 1.5; floor below
    const L = [2, 1.5, 3], through = [2, 1.5, -3], blocked = [-3, 1.5, -3];
    const ents = [
      box(1, "Floor", [0, -0.15, 0], [20, 0.3, 20], "concrete"),
      box(2, "WallLeft", [-2.25, 2, 0], [7.5, 4, 0.3], "concrete"),     // x -6 .. 1.5
      box(3, "WallRight", [4.25, 2, 0], [3.5, 4, 0.3], "concrete"),     // x 2.5 .. 6
      box(4, "WallBelow", [2, 0.5, 0], [1, 1, 0.3], "concrete"),       // y 0 .. 1 under the hole
      box(5, "WallAbove", [2, 3, 0], [1, 2, 0.3], "concrete"),         // y 2 .. 4 over it
    ];
    const dir = writeProject("hole", scene(ents, L, ["concrete"]), L, [through, blocked], { quality: "medium", updateHz: 30, smoothing: 1 });
    const r = run(dir, 20);
    check("hole", "player ran", r.status === 0 && r.res, r.res ? "" : r.out.slice(-600));
    const u = r.updates.at(-1);
    if (!u) { check("hole", "report", false); return; }
    const a = u.sources.find(s => s.index === 0), b = u.sources.find(s => s.index === 1);
    check("hole", "through the hole: in sight, open", a && a.visible > 0.99 && a.direct[4] > 0.99, a && `${a.visible} ${a.direct[4]}`);
    const tWall = MAT.concrete.R.map(r => Math.sqrt(Math.pow(10, -r / 10)));
    if (b) {
      console.log(`    through the wall ${b.direct.map(v => v.toExponential(2)).join(" ")}\n    expected         ${tWall.map(v => v.toExponential(2)).join(" ")}`);
      let ok = true;
      for (let k = 0; k < 8; k++) if (Math.abs(20 * Math.log10(b.direct[k] / tWall[k])) > 1.0) ok = false;
      check("hole", "through the wall: amplitude = sqrt(transmission) per band within 1 dB", ok && b.visible < 0.01);
      check("hole", "reflected energy reaches the blocked source's listener through the hole", b.energy[4] > 0, b.energy[4]);
    } else check("hole", "blocked source simulated", false);
  },

  lcorridor() {
    // an L-shaped corridor, 2 m wide and 3 m high: leg A along -z (x 0..2, z 0..-10), leg B along +x (z -10..-12, x 0..12)
    const L = [1, 1.5, -1], S = [10, 1.5, -11], edge = [2, 1.5, -10];
    const ents = [
      box(1, "Floor", [6, -0.15, -6], [13, 0.3, 13], "concrete"),
      box(2, "Ceiling", [6, 3.15, -6], [13, 0.3, 13], "concrete"),
      box(3, "WallW", [-0.15, 1.5, -6], [0.3, 3, 12.6], "concrete"),
      box(4, "WallE", [2.15, 1.5, -5], [0.3, 3, 10], "concrete"),
      box(5, "WallEnd", [1, 1.5, 0.15], [2.6, 3, 0.3], "concrete"),
      box(6, "WallN", [6, 1.5, -12.15], [12.6, 3, 0.3], "concrete"),
      box(7, "WallSB", [7.15, 1.5, -9.85], [10.3, 3, 0.3], "concrete"),
      box(8, "WallEndB", [12.15, 1.5, -11], [0.3, 3, 2.6], "concrete"),
    ];
    const dir = writeProject("lcorridor", scene(ents, L, ["concrete"]), L, [S], { quality: "medium", updateHz: 30, smoothing: 1 });
    const r = run(dir, 20);
    check("lcorridor", "player ran", r.status === 0 && r.res, r.res ? "" : r.out.slice(-600));
    const u = r.updates.at(-1);
    const s = u && u.sources[0];
    if (!s) { check("lcorridor", "report", false); return; }
    const geo = Math.hypot(edge[0] - L[0], edge[2] - L[2]) + Math.hypot(S[0] - edge[0], S[2] - edge[2]);
    const want = [edge[0] - L[0], 0, edge[2] - L[2]].map(v => v / Math.hypot(edge[0] - L[0], edge[2] - L[2]));
    const ang = Math.acos(Math.min(1, s.path.dir[0] * want[0] + s.path.dir[1] * want[1] + s.path.dir[2] * want[2])) * 180 / Math.PI;
    console.log(`    path ${s.path.len.toFixed(3)} m (geodesic ${geo.toFixed(3)}), corners ${s.path.corners} at [${s.path.c0.map(v => v.toFixed(2))}], arrival ${ang.toFixed(1)} deg off the corner, gain ${s.path.gain.map(v => v.toExponential(1)).join(" ")}`);
    check("lcorridor", "direct path blocked", s.visible < 0.01, s.visible);
    check("lcorridor", "opening path length = geodesic within 3%", s.path.len > 0 && Math.abs(pct(s.path.len, geo)) < 3, `${s.path.len.toFixed(3)} vs ${geo.toFixed(3)}`);
    check("lcorridor", "arrives from the corner within 5 degrees", ang < 5, ang.toFixed(2));
    check("lcorridor", "corner on the inner edge (within 0.15 m)", Math.hypot(s.path.c0[0] - edge[0], s.path.c0[2] - edge[2]) < 0.15, s.path.c0);
    check("lcorridor", "one corner", s.path.corners === 1, s.path.corners);
    // Kurze-Anderson for the corner's detour, per band (capped at 25 dB)
    const delta = geo - Math.hypot(S[0] - L[0], S[2] - L[2]);
    const ka = [62.5, 125, 250, 500, 1000, 2000, 4000, 8000].map(f => { const x = Math.sqrt(2 * Math.PI * 2 * delta / (343 / f)); return Math.pow(10, -Math.min(5 + 20 * Math.log10(x / Math.tanh(x)), 25) / 20); });
    let kaOk = true;
    for (let b = 0; b < 8; b++) if (Math.abs(20 * Math.log10(s.path.gain[b] / ka[b])) > 1) kaOk = false;
    check("lcorridor", "edge loss per band = Kurze-Anderson of the detour within 1 dB", kaOk, `${s.path.gain.map(v => (20 * Math.log10(v)).toFixed(1)).join(" ")} vs ${ka.map(v => (20 * Math.log10(v)).toFixed(1)).join(" ")} dB`);
    check("lcorridor", "low frequencies bend round more than high", s.path.gain[0] > s.path.gain[7], `${s.path.gain[0]} vs ${s.path.gain[7]}`);
    // brute force: the reflected energy arrives mostly from the corridor's direction (order-1 SH of the histogram)
    check("lcorridor", "reflections reach the hidden source", s.energy[4] > 0, s.energy[4]);
  },

  door() {
    // two rooms (x -5..0 and 0.3..5.3, z -3..3, y 0..3) with a 1 x 2.1 m doorway at z -0.5..0.5; listener in A, source in B
    const L = [-3, 1.5, 2], S = [3, 1.5, 2.5];
    const shell = [
      box(1, "Floor", [0, -0.15, 0], [11, 0.3, 6.6], "concrete"),
      box(2, "Ceiling", [0, 3.15, 0], [11, 0.3, 6.6], "concrete"),
      box(3, "WallW", [-5.15, 1.5, 0], [0.3, 3, 6], "concrete"),
      box(4, "WallE", [5.45, 1.5, 0], [0.3, 3, 6], "concrete"),
      box(5, "WallN", [0.15, 1.5, -3.15], [11, 3, 0.3], "concrete"),
      box(6, "WallS", [0.15, 1.5, 3.15], [11, 3, 0.3], "concrete"),
      box(7, "MidN", [0.15, 1.5, -1.75], [0.3, 3, 2.5], "concrete"),
      box(8, "MidS", [0.15, 1.5, 1.75], [0.3, 3, 2.5], "concrete"),
      box(9, "Lintel", [0.15, 2.55, 0], [0.3, 0.9, 1], "concrete"),
    ];
    const door = box(10, "Door", [0.15, 1.05, 0], [0.3, 2.1, 1], "wood");
    const res = {};
    for (const state of ["open", "closed"]) {
      const ents = state === "open" ? shell : [...shell, door];
      const dir = writeProject(`door-${state}`, scene(ents, L, ["concrete", "wood"]), L, [S], { quality: "medium", updateHz: 30, smoothing: 1 });
      const r = run(dir, 20);
      check("door", `${state}: player ran`, r.status === 0 && r.res, r.res ? "" : r.out.slice(-600));
      res[state] = r.updates.at(-1)?.sources[0];
    }
    const o = res.open, c = res.closed;
    if (!o || !c) { check("door", "reports", false); return; }
    console.log(`    open: path ${o.path.len.toFixed(2)} m dir [${o.path.dir.map(v => v.toFixed(2))}], energy ${o.energy[4].toExponential(2)}; closed: path ${c.path.len.toFixed(2)}, energy ${c.energy[4].toExponential(2)}, direct ${c.direct[4].toExponential(2)}`);
    // the geodesic: round the doorway's near edge (0, z 0.5) and far edge (0.3, z 0.5) at the height of both
    const geo = Math.hypot(0 - L[0], 0.5 - L[2]) + 0.3 + Math.hypot(S[0] - 0.3, S[2] - 0.5);
    check("door", "open: blocked direct, a path through the doorway = geodesic within 3%", o.visible < 0.01 && Math.abs(pct(o.path.len, geo)) < 3, `${o.path.len} vs ${geo.toFixed(3)}`);
    check("door", "open: arrives from the doorway", o.path.dir[0] > 0.6 && o.path.dir[2] < -0.2, o.path.dir);
    check("door", "closed: the path is cut", c.path.len === 0, c.path.len);
    const tw = Math.sqrt(Math.pow(10, -MAT.concrete.R[4] / 10));
    check("door", "closed: direct = the wall's transmission", Math.abs(20 * Math.log10(c.direct[4] / tw)) < 1, `${c.direct[4]} vs ${tw}`);
    check("door", "closed: reflected energy drops by more than 15 dB", 10 * Math.log10(o.energy[4] / Math.max(c.energy[4], 1e-12)) > 15,
      `${(10 * Math.log10(o.energy[4] / Math.max(c.energy[4], 1e-12))).toFixed(1)} dB`);
  },

  livedoor() {
    // audio-lab's door scene (examples/audio-lab, copied): a hinged door opens 4..8 s, a window slides open 11..15 s,
    // both moved by a GPU# component on the GPU: the top level follows sg_instances, so paths open and close live
    const src = path.join(NATIVE, "examples", "audio-lab");
    const dir = path.join(TMP, "livedoor");
    fs.cpSync(src, dir, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) && !s.includes(`${path.sep}out`) });
    const pj = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8"));
    pj.sgpu.scene = "door";
    pj.sgpu.audio = { ...(pj.sgpu.audio || {}), acoustics: { quality: "medium", smoothing: 1 } };
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(pj, null, 1));
    const r = run(dir, 1020);
    check("livedoor", "player ran", r.status === 0 && r.res, r.res ? `${r.updates.length} updates` : r.out.slice(-800));
    const at = t => { let best = null; for (const u of r.updates) if (u.t <= t) best = u; return best && best.sources[0]; };
    const show = t => { const s = at(t); return s ? `t ${t}: visible ${s.visible.toFixed(2)}, direct ${s.direct[4].toExponential(2)}, path ${s.path.len.toFixed(2)} m dir [${s.path.dir.map(v => v.toFixed(2))}], energy ${s.energy[4].toExponential(2)}` : `t ${t}: none`; };
    for (const t of [3, 7, 10, 14, 16.5]) console.log("    " + show(t));
    const a = at(3), b = at(7), c = at(10), d = at(14), e = at(16.5);
    if (!a || !b || !c || !d || !e) { check("livedoor", "source simulated through the run", false); return; }
    check("livedoor", "closed (3 s): no opening path (the window's glass carries the direct sound)", a.path.len === 0 && a.visible < 0.01, `${a.path.len}`);
    check("livedoor", "door open (7 s): a path through the doorway", b.path.len > 0, b.path.len);
    check("livedoor", "door open: more reflected energy than closed", b.energy[4] > 3 * a.energy[4], `${b.energy[4]} vs ${a.energy[4]}`);
    check("livedoor", "door shut again (10 s): the path is cut", c.path.len === 0, c.path.len);
    check("livedoor", "window open (14 s): a path through the window", d.path.len > 0, d.path.len);
    check("livedoor", "both shut (16.5 s): back to closed", e.path.len === 0 && Math.abs(e.energy[4] - a.energy[4]) < 0.5 * a.energy[4] + 1e-6, `${e.path.len} ${e.energy[4]}`);
  },

  ear() {
    const lo = [-3, 0, -4], hi = [3, 3, 4], cam = [0, 20, 10], E = [-0.9, 1.6, 2], S = [1.2, 1.5, -2];
    const V = 6 * 3 * 8, Sa = 2 * (6 * 3 + 6 * 8 + 3 * 8);
    const shell = room(lo, hi, 0.3, "wood", 1).map(e => ({ ...e, visible: false, acoustic: "wood", acousticOnly: true }));
    const screen = box(20, "Screen", [0.15, 1.5, 0], [5, 3, 0.2], "wood");      // stands between, but nobody marked it
    const l = [(E[0] - cam[0]) / INCH, (E[1] - cam[1]) / INCH, -(E[2] - cam[2]) / INCH];
    const ear = `        sgEmit(12u, floatBitsToUint(${l[0].toFixed(3)}), floatBitsToUint(${l[1].toFixed(3)}), floatBitsToUint(${l[2].toFixed(3)}), vec4(0.0, 1.0, 0.0, 0.0));`;
    const dir = writeProject("ear", scene([...shell, screen], cam, ["wood"]), cam, [S], { quality: "high", updateHz: 30, smoothing: 1, scene: "marked" }, ear);
    const r = run(dir, 30);
    check("ear", "player ran", r.status === 0 && r.res, r.res ? "" : r.out.slice(-600));
    const u = r.updates.at(-1), s = u && u.sources[0];
    if (!s) { check("ear", "source simulated", false); return; }
    check("ear", "distance is counted from the ear", Math.abs(s.dist - Math.hypot(S[0] - E[0], S[1] - E[1], S[2] - E[2])) < 0.02, s.dist);
    check("ear", "inside the invisible room: closed, mean free path 4V/S within 8%", u.listener.escape < 0.002 && Math.abs(pct(u.listener.lfree, 4 * V / Sa)) < 8, `${u.listener.escape}, ${u.listener.lfree} vs ${(4 * V / Sa).toFixed(3)}`);
    check("ear", "what is not marked hides nothing", s.visible > 0.99, s.visible);
  },

  ownecho() {
    const L = [-0.9, 1.6, 10], sc = scene(room([-3, 0, 4], [3, 3, 12], 0.3, "wood", 1), L, ["wood"]);
    const r = run(writeProject("ownecho", sc, L, [[1.2, 1.5, 6]], { quality: "medium", updateHz: 30, smoothing: 1 }), 30), u = r.updates.at(-1);
    check("ownecho", "the listener's own echoes: there, and none louder than what made it", u && u.listener.echo > 0.5 && u.listener.echo <= 1.001, u && u.listener.echo);
  },

  asleep() {
    const lo = [-3, 0, -4], hi = [3, 3, 4], L = [-0.9, 1.6, 2], S = [1.2, 1.5, -2];
    const sc = scene(room(lo, hi, 0.3, "wood", 1), L, ["wood"]), q = { quality: "medium", updateHz: 30, smoothing: 1, start: "off" };
    const a = run(writeProject("asleep", sc, L, [S], q), 60);
    check("asleep", "begins asleep: runs, and nothing is simulated", a.status === 0 && a.res && a.updates.length === 0, a.updates.length);
    const b = run(writeProject("woken", sc, L, [S], q, "        sgEmit(11u, iFrame < 60 ? 3u : 2u, 0xFFFFFFFFu, 0u, vec4(0.0));"), 120);
    const last = b.updates.at(-1);
    check("asleep", "woken: simulated, the source in sight", last && last.sources[0] && last.sources[0].visible > 0.99, b.updates.length);
    check("asleep", "asleep again after a second: no more updates", last && last.t < 1.2, last && last.t);
  },

  perf() {
    const lo = [-3, 0, -4], hi = [3, 3, 4];
    const L = [-0.9, 1.6, 2];
    // three teammates' jobs may run beside these: each configuration twice, the faster run counts
    // AC_PERF="64:medium" (sources:quality) runs just that, once
    const pick = process.env.AC_PERF ? process.env.AC_PERF.split(":") : null;
    for (const n of pick ? [Number(pick[0])] : [1, 64]) {
      const srcs = [];
      for (let i = 0; i < n; i++) srcs.push([-2.5 + 5 * ((i * 0.618) % 1), 0.5 + 2 * ((i * 0.37) % 1), -3.5 + 7 * ((i * 0.29) % 1)]);
      for (const q of pick ? [pick[1]] : ["low", "medium", "high"]) {
        const dir = writeProject(`perf-${n}-${q}`, scene(room(lo, hi, 0.3, "wood", 1), L, ["wood"]), L, srcs, { quality: q });
        let best = null;
        for (let rep = 0; rep < (pick ? 1 : 2); rep++) {
          const r = run(dir, 125, { SGPU_GPU_PROFILE: "1" });
          if (!(r.status === 0 && r.res)) { check("perf", `${n} sources, ${q}: runs`, false, r.out.slice(-300)); continue; }
          const scopes = {};
          for (const m of r.out.matchAll(/SGPU_PROFILE (\{.*"scope":"acoustics\.[^}]*\})/g)) { const j = JSON.parse(m[1]); scopes[j.scope.slice(10)] = j; }
          const frame = (scopes.update ? scopes.update.mean_ms : 0) + (scopes.events ? scopes.events.mean_ms : 0);
          if (!best || frame < best.frame) best = { frame, scopes, updates: r.updates.length };
        }
        if (!best) continue;
        const per = k => best.scopes[k] && best.scopes[k].calls_per_frame > 0 ? best.scopes[k].mean_ms / best.scopes[k].calls_per_frame : 0;
        const stages = ["events", "tlas", "direct", "probes", "sssp", "paths", "reflect", "gather"].map(k => `${k} ${per(k).toFixed(3)}`).join(", ");
        const upd = best.scopes.update ? best.scopes.update.mean_ms * 125 / Math.max(best.updates, 1) : 0;
        check("perf", `${n} sources, ${q}: <= 2 ms GPU per frame`, best.frame > 0 && best.frame <= 2.0,
          `${best.frame.toFixed(3)} ms per frame, worst frame ${best.scopes.update ? best.scopes.update.max_call_ms.toFixed(3) : "?"} ms, a whole update ${upd.toFixed(2)} ms (${stages} ms per call)`);
      }
    }
  },
};

for (const [name, fn] of Object.entries(cases)) {
  if (only.length && !only.includes(name)) continue;
  if (!only.length && (name === "perf" || name === "livedoor")) continue;
  console.log(name);
  fn();
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? ", failed: " + failed.map(f => `${f.test}: ${f.name}`).join("; ") : ""}`);
console.log(`projects in ${TMP}`);
process.exit(failed.length ? 1 : 0);
