#!/usr/bin/env node
// Records a tutorial/marketing video of an A&GPU project from a timeline file: game footage on the left (real
// headless sgpu-player runs, with real hot reloads of the GPU# source at scripted frames), an editor panel on the
// right (the .gs source, syntax highlighted, edits typed in), captions, title and end cards, game audio.
//
//   node tools/video/render.mjs <timeline.mjs> [--work DIR] [--out FILE] [--stage record|ui|compose|all]
//                                       [--force] [--still SECONDS ...] [--crf N]
//
// Stages (each reuses the previous stage's results in the work folder):
//   record   one sgpu-player run per timeline run: --headless at a fixed dt, every frame as PNG, --audio-capture WAV,
//            --edit-at for each edit (the player overwrites the .gs file of a copy of the project at that frame; the
//            components module notices, recompiles and swaps it in; the log tells the frame the reload landed).
//            Network runs start a host and a client (--host/--join on localhost) and record both.
//   ui       the overlay layer (ui.html) rendered by headless Edge over the DevTools protocol, once per distinct state;
//            frames are hard links into a numbered sequence.
//   compose  ffmpeg: background + game (split / full-screen blurred for cards) + picture-in-picture + overlay + audio
//            → H.264 / AAC MP4, 1920x1080 @ fps.
// --still T renders single composite PNGs at those video times (layout checks) instead of the video.
//
// The timeline format is documented in timelines/gsharp.mjs. Requirements: build/sgpu-player.exe,
// .toolchain (gsc/glslang), ffmpeg in .toolchain/ffmpeg/bin (or on PATH), Microsoft Edge.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
// the player: build's, or SGPU_VIDEO_PLAYER (e.g. a private build: node build.mjs --build-dir DIR --no-copy)
const PLAYER = process.env.SGPU_VIDEO_PLAYER || path.join(REPO, "build", "sgpu-player.exe");
const GSC = path.join(REPO, "build", "gsharp", "gsc.exe");
const TOOLS = path.join(REPO, ".toolchain");
const FFMPEG = [path.join(TOOLS, "ffmpeg", "bin", "ffmpeg.exe")].find(p => fs.existsSync(p)) || "ffmpeg";
const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find(p => fs.existsSync(p));
const W = 1920, H = 1080;

// ------------------------------------------------------------------ args
const argv = process.argv.slice(2);
const opt = { stage: "all", stills: [] };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--work") opt.work = argv[++i];
  else if (a === "--out") opt.out = argv[++i];
  else if (a === "--stage") opt.stage = argv[++i];
  else if (a === "--force") opt.force = true;
  else if (a === "--adopt") opt.adopt = true;
  else if (a === "--allow-overlap") opt.allowOverlap = true;
  else if (a === "--runs") opt.runs = argv[++i].split(",");   // record only these runs
  else if (a === "--only") opt.only = argv[++i].split(",").map(Number);   // render only these shots (test cuts)
  else if (a === "--still") opt.stills.push(parseFloat(argv[++i]));
  else if (a === "--crf") opt.crf = argv[++i];
  else if (a === "--stems") opt.stems = true;   // stage audio/compose: also write the ducked stems (mix checks)
  else if (!opt.timeline) opt.timeline = a;
  else throw new Error("unknown argument " + a);
}
if (!opt.timeline) { console.error("usage: node render.mjs <timeline.mjs> [--work DIR] [--out FILE] [--stage record|ui|compose|all] [--force] [--still SEC]"); process.exit(1); }

const T = (await import(pathToFileURL(path.resolve(opt.timeline)).href)).default;
if (opt.only) T.shots = T.shots.filter((_, i) => opt.only.includes(i));
for (const [id, r] of Object.entries(T.runs)) r._id = id;
const FPS = T.fps || 60;
const DT = T.dt || 1 / FPS;
const WORK = path.resolve(opt.work || T.work || path.join(REPO, "tools", "video", "out"));
const OUT = path.resolve(opt.out || T.output || path.join(WORK, "video.mp4"));
const L = layout(T.layout || {});
fs.mkdirSync(WORK, { recursive: true });

function layout(o) {
  const game = { x: 24, y: 80, w: 1104, h: 828, ...(o.game || {}) };
  return {
    game,
    editor: { x: game.x + game.w + 24, y: game.y, w: W - (game.x + game.w + 24) - 24, h: H - game.y - 24, ...(o.editor || {}) },
    caption: { x: game.x + 4, y: game.y + game.h + 22, w: game.w - 8, h: H - (game.y + game.h + 22) - 22, ...(o.caption || {}) },
    pip: { w: 400, h: 300, ...(o.pip || {}) },
  };
}
L.pip.x = L.pip.x ?? L.game.x + L.game.w - L.pip.w - 20;
L.pip.y = L.pip.y ?? L.game.y + L.game.h - L.pip.h - 20;
L.hero = { x: Math.round((W - H * L.game.w / L.game.h) / 2), y: 0, w: Math.round(H * L.game.w / L.game.h), h: H };
L.before = { w: 320, h: Math.round(320 * L.game.h / L.game.w), ...(T.layout?.before || {}) };
L.before.x = L.before.x ?? L.game.x + L.game.w - L.before.w - 18;
L.before.y = L.before.y ?? L.game.y + 18;

const log = (...a) => console.log("[video]", ...a);
const hash = s => crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);
const rel = p => path.relative(REPO, p).replace(/\\/g, "/");

// ------------------------------------------------------------------ source versions (edits)
// run.edits: [{ id, at: frame, file: "Code/X.gs", find: "old", replace: "new", type: seconds }], applied cumulatively in
// order of `at`. versions(run, file) gives the file's text before/after each edit.
function prepareEdits(run) {
  // the sources as recorded (runs/ID/src, a copy taken before the run) once recorded, else the project
  const snap = run._id && path.join(WORK, "runs", run._id, "src");
  const proj = snap && fs.existsSync(snap) && !run._recording ? snap : path.resolve(REPO, run.project);
  const files = new Map();
  const read = f => { if (!files.has(f)) files.set(f, fs.readFileSync(path.join(proj, f), "utf8").replace(/\r\n/g, "\n")); return files.get(f); };
  const edits = (run.edits || []).slice().sort((a, b) => a.at - b.at);
  for (const e of edits) {
    const before = read(e.file);
    const idx = before.indexOf(e.find);
    if (idx < 0) throw new Error(`edit ${e.id}: "${e.find}" not found in ${e.file}`);
    if (before.indexOf(e.find, idx + 1) >= 0) throw new Error(`edit ${e.id}: "${e.find}" is not unique in ${e.file}`);
    const after = before.slice(0, idx) + e.replace + before.slice(idx + e.find.length);
    // the region actually retyped: shrink to the differing part, then widen to whole words (reads better on screen)
    let p = 0;
    while (p < e.find.length && p < e.replace.length && e.find[p] === e.replace[p]) p++;
    let s = 0;
    // a multi-line replacement retypes the whole old text (keeping its tail after the caret reads oddly)
    if (!e.replace.includes(String.fromCharCode(10))) while (s < e.find.length - p && s < e.replace.length - p && e.find[e.find.length - 1 - s] === e.replace[e.replace.length - 1 - s]) s++;
    const word = c => /[A-Za-z0-9_.]/.test(c || "");
    if (!e.exact) {
      while (p > 0 && word(e.find[p - 1]) && word(e.find[p]) !== false && word(e.replace[p - 1])) p--;
      while (s > 0 && word(e.find[e.find.length - s]) && word(e.replace[e.replace.length - s]) && (word(e.find[e.find.length - s - 1]) || word(e.replace[e.replace.length - s - 1]))) s--;
    }
    Object.assign(e, { before, after, start: idx + p, oldText: e.find.slice(p, e.find.length - s), newText: e.replace.slice(p, e.replace.length - s) });
    files.set(e.file, after);
  }
  run._edits = edits;
  run._initial = new Map();
  for (const e of edits) if (!run._initial.has(e.file)) run._initial.set(e.file, e.before);
  return edits;
}

// ------------------------------------------------------------------ record
function copyDir(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(ent.name)) continue;
    const s = path.join(src, ent.name), d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d, skip); else fs.copyFileSync(s, d);
  }
}

// ------------------------------------------------------------------ scripted input
// A run's input is `input` (the player's raw "F:VK:DOWN;F:m:DX:DY" string) and/or `script`, a list of:
//   { key: "W", from, to }                  hold a key (names below or a VK number)
//   { tap: "Space", at } | { tap, from, to, every }   press for 4 frames, once or repeatedly
//   { click: 0, at }                        mouse button 0-2
//   { look: [right, down], from, to }       turn the view by degrees, eased in and out over the frames
// written to a file for --input-file (one mouse event per frame while looking: smooth camera moves).
const VK = { W: 87, A: 65, S: 83, D: 68, E: 69, F: 70, R: 82, Q: 81, Space: 32, Shift: 16, Ctrl: 17 };
const DEG_PER_COUNT = 0.15;   // sgLookDelta
function inputScript(run) {
  const ev = [];
  const vk = k => typeof k === "number" ? k : VK[k] ?? k.toUpperCase().charCodeAt(0);
  const press = (k, a, b) => { ev.push([a, `${a}:${vk(k)}:DOWN`]); ev.push([b, `${b}:${vk(k)}:UP`]); };
  for (const c of run.script || []) {
    if (c.key) press(c.key, c.from, c.to);
    else if (c.tap && c.every) for (let f = c.from; f < c.to; f += c.every) press(c.tap, f, f + 4);
    else if (c.tap) press(c.tap, c.at, c.at + 4);
    else if (c.click != null) { ev.push([c.at, `${c.at}:${1000 + c.click}:DOWN`]); ev.push([c.at + 4, `${c.at + 4}:${1000 + c.click}:UP`]); }
    else if (c.look) {
      const n = c.to - c.from;
      let ax = 0, ay = 0, sx = 0, sy = 0;
      for (let k = 1; k <= n; k++) {
        const e = x => x * x * (3 - 2 * x);   // eased position: smooth start and stop
        const tx = c.look[0] / DEG_PER_COUNT * e(k / n), ty = c.look[1] / DEG_PER_COUNT * e(k / n);
        const dx = Math.round(tx - sx), dy = Math.round(ty - sy);
        sx += dx; sy += dy; ax += dx; ay += dy;
        if (dx || dy) ev.push([c.from + k - 1, `${c.from + k - 1}:m:${dx}:${dy}`]);
      }
    }
  }
  ev.sort((a, b) => a[0] - b[0]);
  return [run.input || "", ...ev.map(e => e[1])].filter(Boolean).join(";");
}

function playerArgs(run, proj, dir, w, h, extra) {
  return [proj, "--headless", "--frames", String(run.frames), "--dt", String(DT), "--width", String(w), "--height", String(h),
    "--screenshots", dir.replace(/\\/g, "/"), "0", "--tools", TOOLS.replace(/\\/g, "/"), ...extra];
}

function runPlayer(args, logFile) {
  return new Promise((resolve, reject) => {
    const out = fs.openSync(logFile, "w");
    const p = spawn(PLAYER, args, { stdio: ["ignore", out, out], env: { ...process.env, SGPU_GSC: process.env.SGPU_GSC || GSC } });
    p.on("error", reject);
    p.on("exit", code => { fs.closeSync(out); resolve(code); });
  });
}

async function record() {
  for (const [id, run] of Object.entries(T.runs)) {
    if (opt.runs && !opt.runs.includes(id)) continue;
    run._recording = true;   // read the project itself, not an older recording's snapshot
    prepareEdits(run);
    run._recording = false;
    const dir = path.join(WORK, "runs", id);
    const key = hash(JSON.stringify({ run: { project: run.project, frames: run.frames, input: run.input, script: run.script, net: run.net, args: run.args, set: run.set, width: run.width, height: run.height }, edits: run._edits.map(e => [e.at, e.file, e.after]), DT, gw: L.game.w, gh: L.game.h, pip: run.net ? L.pip : null }));
    // --adopt: take the recording in the work folder as current for this timeline (after changes that don't affect it)
    if (opt.adopt && fs.existsSync(path.join(dir, "meta.json"))) { const m = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")); m.key = key; fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(m, null, 1)); log(`run ${id}: adopted`); continue; }
    const metaFile = path.join(dir, "meta.json");
    if (!opt.force && fs.existsSync(metaFile) && JSON.parse(fs.readFileSync(metaFile, "utf8")).key === key) { log(`run ${id}: cached`); continue; }
    fs.rmSync(dir, { recursive: true, force: true });
    const proj = path.join(dir, "proj");
    copyDir(path.resolve(REPO, run.project), proj, new Set(["out", "bin", "obj", ".vs", ".sbox", ".sgpu", ".vscode", "tools", "node_modules"]));
    copyDir(path.resolve(REPO, run.project), path.join(dir, "src"), new Set(["out", "bin", "obj", ".vs", ".sbox", ".sgpu", ".vscode", "tools", "node_modules", "models", "textures", "Assets", "sounds"]));
    // set: { "Component.Property": value }: the take starts from this state (written into the copy's scene)
    if (run.set) {
      const sf = path.join(proj, run.sceneFile || "scene.json"), sc = JSON.parse(fs.readFileSync(sf, "utf8"));
      for (const [name, value] of Object.entries(run.set)) {
        const [type, prop] = name.split("."); let hit = false;
        for (const e of sc.entities || sc.objects) for (const c of e.components || []) if (c.type === type) { c[prop] = value; hit = true; }
        if (!hit) throw new Error(`run ${id}: the scene has no ${type}`);
      }
      fs.writeFileSync(sf, JSON.stringify(sc));
    }
    fs.mkdirSync(path.join(dir, "edits"), { recursive: true });
    fs.mkdirSync(path.join(dir, "host"), { recursive: true });
    const inputArgs = (r, name) => {
      const text = inputScript(r);
      if (!text) return [];
      const file = path.join(dir, name + ".input.txt");
      fs.writeFileSync(file, text);
      return ["--input-file", file.replace(/\\/g, "/")];
    };
    const editArgs = [];
    run._edits.forEach((e, i) => {
      const src = path.join(dir, "edits", `${i}_${path.basename(e.file)}`);
      fs.writeFileSync(src, e.after);
      editArgs.push("--edit-at", `${e.at}:${path.join(proj, e.file).replace(/\\/g, "/")}=${src.replace(/\\/g, "/")}`);
    });
    // camlog: add VideoCam.gs (logs the camera and laser gaps every frame) to the project copy; --event-log keeps them
    const camArgs = [];
    if (run.camlog) {
      fs.copyFileSync(path.join(HERE, "VideoCam.gs"), path.join(proj, run.components || "Code", "VideoCam.gs"));
      const sf = path.join(proj, run.sceneFile || "scene.json"), sc = JSON.parse(fs.readFileSync(sf, "utf8"));
      (sc.entities || sc.objects).push({ id: 99999, name: "Video Camera Log", position: [0, 0, 0], rotation: [0, 0, 0, 1], components: [{ type: "VideoCam", enabled: true }] });
      fs.writeFileSync(sf, JSON.stringify(sc));
      camArgs.push("--event-log", path.join(dir, "events.txt").replace(/\\/g, "/"));
    }
    const hostArgs = playerArgs(run, proj, path.join(dir, "host"), run.width || L.game.w, run.height || L.game.h,
      ["--audio-capture", path.join(dir, "audio.wav").replace(/\\/g, "/"), ...inputArgs(run, "host"), ...editArgs, ...camArgs, ...(run.args || [])]);
    const t0 = Date.now();
    let code;
    if (run.net) {
      const port = String(run.net.port || 27045);
      fs.mkdirSync(path.join(dir, "client"), { recursive: true });
      const cproj = path.join(dir, "cproj");
      copyDir(path.resolve(REPO, run.project), cproj, new Set(["out", "bin", "obj", ".vs", ".sbox", ".sgpu", ".vscode", "tools", "node_modules"]));
      const paceS = run.net.pace ?? 0.2, pace = ["--pace", String(paceS)];
      const cw = run.net.width || L.pip.w, ch = run.net.height || L.pip.h;
      const clientArgs = playerArgs({ ...run, frames: run.net.frames || run.frames }, cproj, path.join(dir, "client"), cw, ch,
        ["--join", "127.0.0.1:" + port, "--name", run.net.clientName || "client", ...inputArgs({ input: run.net.input, script: run.net.script }, "client"), ...pace, ...(run.net.args || [])]);
      log(`run ${id}: host + client on port ${port}, ${run.frames} frames`);
      const host = runPlayer([...hostArgs, "--host", port, "--name", run.net.hostName || "host", ...pace], path.join(dir, "host.log"));
      // the client starts when the host reaches frame net.clientAt (both run --pace wall seconds per frame, so they stay in step)
      await new Promise(r => setTimeout(r, (run.net.clientAt ?? 10) * paceS * 1000));
      const client = runPlayer(clientArgs, path.join(dir, "client.log"));
      const [hc, cc] = await Promise.all([host, client]);
      if (cc !== 0) throw new Error(`run ${id}: client exited ${cc}, see ${path.join(dir, "client.log")}`);
      code = hc;
    } else {
      log(`run ${id}: ${run.frames} frames, ${run._edits.length} edit(s)`);
      code = await runPlayer(hostArgs, path.join(dir, "host.log"));
    }
    const text = fs.readFileSync(path.join(dir, "host.log"), "utf8");
    if (code !== 0) throw new Error(`run ${id}: player exited ${code}, see ${path.join(dir, "host.log")}\n${text.slice(-1500)}`);
    // where each edit landed: the first "components: reloaded" at or after its frame
    const reloads = [...text.matchAll(/\[f(\d+)\] components: reloaded/g)].map(m => +m[1]);
    const fails = [...text.matchAll(/\[f(\d+)\] components: reload failed[^\n]*\n([\s\S]{0,800})/g)];
    if (fails.length) throw new Error(`run ${id}: a reload failed at frame ${fails[0][1]}:\n${fails[0][2]}`);
    const landed = run._edits.map(e => reloads.find(f => f >= e.at) ?? null);
    run._edits.forEach((e, i) => { if (landed[i] == null) throw new Error(`run ${id}: edit ${e.id} (frame ${e.at}) never reloaded`); });
    if (run.camlog) camFromEvents(dir);
    if (run.width && (run.width !== L.game.w || run.height !== L.game.h)) {
      fs.mkdirSync(path.join(dir, "host_small"), { recursive: true });
      ffmpeg(["-framerate", String(FPS), "-i", path.join(dir, "host", "f%05d.png"), "-vf", `crop=ih*${L.game.w}/${L.game.h}:ih,scale=${L.game.w}:${L.game.h}:flags=lanczos,format=rgba`, "-start_number", "1", path.join(dir, "host_small", "f%05d.png")]);
    }
    const meta = { key, landed, frames: run.frames, seconds: (Date.now() - t0) / 1000 };
    fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
    log(`run ${id}: done in ${meta.seconds.toFixed(0)} s; edits landed at ${landed.join(", ") || "-"}`);
  }
}

// camera per frame from VideoCam's log events: cam.json = { [frame]: { p, fov, f, u, gaps: [{ room, laser, side, gap }] } }
function camFromEvents(dir) {
  const cam = {};
  for (const line of fs.readFileSync(path.join(dir, "events.txt"), "utf8").split(/\r?\n/)) {
    const v = line.trim().split(/\s+/).map(Number);
    if (v.length < 9 || v[1] !== 2) continue;
    const [, , a, fr, , x, y, z, w] = v;
    const c = cam[fr] ??= { gaps: [] };
    if (a === 0xCA01) { c.p = [x, y, z]; c.fov = w; }
    else if (a === 0xCA02) c.f = [x, y, z];
    else if (a === 0xCA03) c.u = [x, y, z];
    else if (a === 0xCA10) c.gaps.push({ room: [x, y, z], laser: w });
    else if (a === 0xCA20) (c.prisoners ??= []).push([x, y, z]);
    else if (a === 0xCA11 && c.gaps.length) c.gaps[c.gaps.length - 1].side = [x, y, z];
    else if (a === 0xCA12 && c.gaps.length) c.gaps[c.gaps.length - 1].gap = [x, y];
  }
  fs.writeFileSync(path.join(dir, "cam.json"), JSON.stringify(cam));
  log(`camera: ${Object.keys(cam).length} frames logged`);
}
const camCache = new Map();
function camAt(runId, rf) {
  if (!camCache.has(runId)) { const f = path.join(WORK, "runs", runId, "cam.json"); camCache.set(runId, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null); }
  const c = camCache.get(runId);
  return c && (c[rf + (T.runs[runId].camOffset ?? 0)] || null);
}
// a world point (s&box space: inches, X forward, Y left, Z up) → [u, v] in 0..1 of the game view, or null behind the camera
function project(c, p, aspect) {
  if (!c || !c.p || !c.f || !c.u) return null;
  const d = [p[0] - c.p[0], p[1] - c.p[1], p[2] - c.p[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const L = [c.u[1] * c.f[2] - c.u[2] * c.f[1], c.u[2] * c.f[0] - c.u[0] * c.f[2], c.u[0] * c.f[1] - c.u[1] * c.f[0]];   // up × forward
  const x = dot(d, c.f); if (x < 1) return null;
  const t = 1 / Math.tan((c.fov || 80) * Math.PI / 360);
  return [0.5 + (-dot(d, L) / x) * t / aspect / 2, 0.5 - (dot(d, c.u) / x) * t / 2];
}
// the laser gap rectangle of the firing room nearest the camera: 4 world corners
function gapCorners(c) {
  if (!c || !c.gaps.length || !c.p) return null;
  const dist = g => Math.hypot(g.room[0] - c.p[0], g.room[1] - c.p[1], g.room[2] - c.p[2]);
  const g = c.gaps.slice().sort((a, b) => dist(a) - dist(b))[0];
  if (!g.side || !g.gap) return null;
  const s = (g.laser * 2 - 1) * (192 - 2), xs = Math.abs(g.side[0]) > 0.5;
  const at = (u, v) => [g.room[0] + g.side[0] * s + (xs ? 0 : u), g.room[1] + g.side[1] * s + (xs ? u : 0), g.room[2] + g.side[2] * s + v];
  const [cu, cv] = g.gap, hu = 36, hv = 52;
  return [at(cu - hu, cv - hv), at(cu + hu, cv - hv), at(cu + hu, cv + hv), at(cu - hu, cv + hv)];
}

function runMeta(id) {
  const f = path.join(WORK, "runs", id, "meta.json");
  if (!fs.existsSync(f)) throw new Error(`run ${id} isn't recorded (stage record)`);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

// ------------------------------------------------------------------ the frame plan
// Shots: [{ run, from (run frame), dur (s) | to (run frame), layout: "split"|"title"|"end", step, caption: {title, text},
//          code: { file, focus: "text" | line, occ: "word", lens: [{ match, text }], band: [match...] }, pip: {label, host} }]
// video frames of a shot; speed < 1 = slow motion (each run frame shown 1/speed times)
// hold: seconds the shot's first frame is held before it plays (a breath under a chapter card)
const holdFrames = s => Math.round((s.hold || 0) * FPS);
const shotFrames = s => holdFrames(s) + (s.to != null ? Math.round((s.to - s.from) / (s.speed || 1)) : Math.round(s.dur * FPS));

// shot bounds may be "land:ID+s" / "save:ID+s" (resolved once the runs are recorded)
function resolveShots() {
  for (const s of T.shots) {
    if (typeof s.from === "string") s.from = when(s.run, s.from);
    if (typeof s.to === "string") s.to = when(s.run, s.to);
  }
}

function plan() {
  for (const run of Object.values(T.runs)) if (!run._edits) prepareEdits(run);
  resolveShots();
  const frames = [];
  T.shots.forEach((s, si) => {
    const n = shotFrames(s);
    const h = holdFrames(s);
    for (let k = 0; k < n; k++) frames.push({ shot: si, s, k, n, rf: s.from + Math.floor(Math.max(0, k - h) * (s.speed || 1)) });
  });
  return frames;
}

// a run frame: a number, or "land:ID+1.5" / "save:ID-2" (seconds after the edit's reload / save)
function when(runId, spec) {
  if (typeof spec === "number") return spec;
  const m = /^(land|save):([\w-]+)([+-][\d.]+)?$/.exec(spec);
  if (!m) throw new Error(`bad time "${spec}"`);
  const run = T.runs[runId];
  if (!run._edits) prepareEdits(run);
  const i = run._edits.findIndex(e => e.id === m[2]);
  if (i < 0) throw new Error(`no edit ${m[2]} in run ${runId}`);
  const base = m[1] === "land" ? runMeta(runId).landed[i] : run._edits[i].at;
  return base + Math.round(parseFloat(m[3] || "0") * FPS);
}

const tabExpand = t => t.replace(/\t/g, "    ");
function fileText(run, file, rf) {
  // the file's text at run frame rf (edits whose save frame <= rf applied)
  const snap = path.join(WORK, "runs", run._id, "src", file);
  let text = run._initial.get(file) ?? fs.readFileSync(fs.existsSync(snap) ? snap : path.resolve(REPO, run.project, file), "utf8").replace(/\r\n/g, "\n");
  for (const e of run._edits) if (e.file === file && e.at <= rf) text = e.after;
  return text;
}
const lineOf = (text, idx) => text.slice(0, idx).split("\n").length - 1;
function findLine(text, what) {
  if (typeof what === "number") return what - 1;
  const i = text.indexOf(what);
  if (i < 0) throw new Error(`code focus "${what}" not found`);
  return lineOf(text, i);
}

// the editor state at one frame; `mem` carries the smoothed scroll between frames
function editorState(f, mem) {
  const s = f.s, code = s.code;
  if (!code) return null;
  const run = T.runs[s.run];
  const meta = runMeta(s.run);
  const file = code.file;
  let text = fileText(run, file, f.rf);
  // the punchline layout: snippets = [{ title, where, match, before, after, call }] stacked, appearing one by one
  if (code.snippets) {
    const all = tabExpand(text).split("\n");
    return {
      // match: one line (with before/after context) or a list of lines (joined with ⋮ where they aren't adjacent)
      snippets: code.snippets.map((sn, i) => {
        const ms = [].concat(sn.match);
        let idx = [];
        if (ms.length === 1) { const li = findLine(text, ms[0]); for (let k = Math.max(0, li - (sn.before ?? 0)); k <= Math.min(all.length - 1, li + (sn.after ?? 0)); k++) idx.push(k); }
        else idx = ms.map(m => findLine(text, m));
        const ind = Math.min(...idx.map(k => all[k]).filter(l => l.trim()).map(l => l.length - l.trimStart().length));
        const lines = [];
        idx.forEach((k, j) => { if (j && k !== idx[j - 1] + 1) lines.push({ sep: true, text: "" }); lines.push({ no: k + 1, text: all[k].slice(ind) }); });
        const appear = (f.k / FPS - (code.delay ?? 0.3) - i * (code.stagger ?? 0.9)) / 0.35;
        return { title: sn.title, where: sn.where || `${path.basename(file)} : ${idx[0] + 1}`, call: sn.call, lines, alpha: +ease(appear).toFixed(2) };
      }),
    };
  }
  let caret = null, sel = null, dirty = false, bands = [], status = null, focusLine = null, keycap = 0;
  // an edit in progress or just saved
  // ownEdits: only edits saved during this shot steer the panel (a shot that starts after an earlier save opens on its
  // own focus line instead of lingering on that edit)
  const typing = run._edits.map((e, i) => ({ e, i })).filter(({ e }) => e.file === file && !(code.ownEdits && e.at < s.from));
  for (const { e, i } of typing) {
    const typeF = Math.round((e.type ?? 1.4) * FPS);
    const selF = Math.round(0.35 * FPS), saveF = Math.round(0.25 * FPS);
    const t0 = e.at - saveF - typeF - selF;     // selection starts
    const land = meta.landed[i];
    if (f.rf >= t0 - Math.round(0.8 * FPS) && f.rf < e.at + Math.round(4 * FPS)) {
      const startLine = lineOf(e.before, e.start);
      focusLine = startLine;
      const colOf = (txt, idx) => tabExpand(txt.slice(txt.lastIndexOf("\n", idx - 1) + 1, idx)).length;
      if (f.rf < e.at) {
        dirty = f.rf >= t0 + selF;
        if (f.rf < t0) { caret = { line: startLine, col: colOf(e.before, e.start) }; }
        else if (f.rf < t0 + selF) {
          // select the old text (grows over selF frames)
          const k = Math.min(1, (f.rf - t0 + 1) / (selF * 0.6));
          const c0 = colOf(e.before, e.start), oldLen = tabExpand(e.oldText).length;
          sel = { line: startLine, c0, c1: c0 + Math.round(oldLen * k) };
          caret = { line: startLine, col: sel.c1 };
        } else {
          // type the new text
          const k = Math.min(1, (f.rf - (t0 + selF) + 1) / typeF);
          const typed = e.newText.slice(0, Math.round(e.newText.length * k));
          text = e.before.slice(0, e.start) + typed + e.before.slice(e.start + e.oldText.length);
          caret = { line: lineOf(text, e.start + typed.length), col: colOf(text, e.start + typed.length) };
        }
        caret.on = true;
        status = { left: dirty ? "GPU# \u00b7 editing\u2026" : "GPU# \u00b7 hot reload on save" };
      } else {
        const endIdx = e.start + e.newText.length;
        caret = { line: lineOf(e.after, endIdx), col: colOf(e.after, endIdx), on: Math.floor((f.rf - e.at) / (0.53 * FPS)) % 2 === 0 };
        { const d = f.rf - e.at; if (d < 40) keycap = +Math.min(1, (d + 1) / 4, (40 - d) / 12).toFixed(2); }
        status = f.rf < land ? { left: "Saved \u00b7 compiling GPU#\u2026", hot: true } : { left: "Hot reloaded \u00b7 state kept, no restart", hot: true };
        if (f.rf >= land + 2.5 * FPS) status = null;
      }
      const a = lineOf(text, e.start), b = lineOf(text, e.start + (f.rf < e.at ? 0 : e.newText.length));
      bands.push([a, Math.max(a, b), "edit"]);
    }
  }
  const lines = tabExpand(text).split("\n");
  for (const m of [].concat(code.band || [])) { const l = findLine(text, m); bands.push([l, l, "focus"]); }
  if (focusLine == null && code.focus != null) focusLine = findLine(text, code.focus);
  if (focusLine == null) focusLine = 0;
  // scroll: put the focus line about a third down, ease toward it
  const visible = Math.floor((L.editor.h - 124) / 21);
  const target = Math.max(0, Math.min(lines.length - visible + 2, focusLine - Math.floor(visible * (code.at ?? 0.33)))) * 21;
  if (mem.file !== file || mem.scroll == null || mem.cut !== f.shot && s.cut) mem.scroll = target;
  else mem.scroll += (target - mem.scroll) * 0.14;
  if (Math.abs(mem.scroll - target) < 0.6) mem.scroll = target;
  mem.file = file; mem.cut = f.shot;
  const scroll = Math.round(mem.scroll);
  // occurrences, lenses, scrollbar marks
  const occ = [], marks = [];
  if (code.occ) {
    const re = new RegExp(`\\b${code.occ}\\b`, "g");
    lines.forEach((l, i) => { for (const m of l.matchAll(re)) occ.push({ line: i, col: m.index, len: code.occ.length }); });
    for (const o of occ) marks.push({ line: o.line });
  }
  for (const [a, , cls] of bands) if (cls === "edit") marks.push({ line: a, edit: true });
  const lens = (code.lens || []).map(l => ({ line: findLine(text, l.match), text: l.text }));
  // lenses appear one by one when the shot asks for it
  const lensShown = code.lensStagger ? lens.slice(0, Math.max(0, Math.floor((f.k - (code.lensDelay ?? 0.6) * FPS) / (code.lensStagger * FPS)) + 1)) : lens;
  return { file: path.basename(file), project: T.projectName || "A&GPU", crumbs: code.crumbs || `${s.run === "net" ? "" : ""}${file.replace(/\//g, " \u203a ")}`,
    tabs: code.tabs || null, lines, scroll, caret, sel, dirty, bands, occ, marks, lens: lensShown, status, keycap,
    tabLabel: code.tabLabel ? { text: code.tabLabel, alpha: +ease((f.k / FPS - (code.tabLabelAt ?? 0.5)) / 0.3).toFixed(2) } : undefined };
}

function ease(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }

function frameStates(frames) {
  const mem = {};
  const out = [];
  frames.forEach((f, idx) => {
    const s = f.s;
    const t = f.k / FPS, rem = (f.n - f.k) / FPS;
    const isCardL = x => x && (x.layout === "title" || x.layout === "end" || x.layout === "card");
    const isCard = isCardL(s);
    const full = s.layout === "full", hero = s.layout === "hero" || full;
    const FULL = { x: 0, y: 0, w: W, h: H };
    const st = { game: full ? FULL : hero ? L.hero : L.game, editorBox: L.editor, split: isCard || hero ? 0 : 1, hero: hero || undefined, full: full || undefined };
    // cards fade over the split layout at their edges
    if (isCard) {
      // cards fade from/to the split layout, not into each other (and the title cuts in hard after the cold open)
      const prevS = T.shots[f.shot - 1], nextS = T.shots[f.shot + 1];
      const fadeIn = s.layout === "title" || isCardL(prevS) || !prevS || prevS.layout === "hero" ? 1 : ease(t / 0.8);
      const fadeOut = isCardL(nextS) || !nextS ? 1 : ease(rem / 0.7);
      st.card = { alpha: +Math.min(fadeIn, fadeOut).toFixed(2), title: s.card?.title, sub: s.card?.sub, sub2: s.card?.sub2, row: s.card?.row, foot: s.card?.foot,
        diagram: s.card?.diagram, t: s.card?.diagram ? +(Math.round(t * 30) / 30).toFixed(3) : undefined };
      st.split = +(1 - st.card.alpha).toFixed(2);
      // next to a full-frame shot the card fades over that shot's own 1920x1080 picture (sharp → blurred), not over
      // the split layout's 4:3 window and chrome
      const fadeNb = fadeOut < fadeIn ? nextS : prevS;
      if (st.split > 0 && fadeNb?.layout === "full") { st.fullFade = st.split; st.split = 0; }
      if (st.split > 0) { // show the chrome of the neighbouring split shot underneath
        const dir = fadeOut < fadeIn ? 1 : -1, nb = T.shots[f.shot + dir];
        if (nb) Object.assign(st, chromeFor({ ...f, shot: f.shot + dir, s: nb, k: 0, n: 1, rf: dir > 0 ? nb.from : (nb.to ?? nb.from + Math.round(nb.dur * FPS)) - 1 }, {}, true));
      }
    } else Object.assign(st, chromeFor(f, mem, false, full ? FULL : hero ? L.hero : L.game));
    // a short dip to black across every discontinuous cut (another run, a jump in time, a layout change), so cuts never
    // land mid-motion; shots can override with dipIn/dipOut (frames)
    const cont = (a, b) => a && b && a.run === b.run && (a.layout || "split") === (b.layout || "split") && Math.abs((b.from) - (a.to ?? a.from + Math.round(a.dur * FPS))) <= 1;
    const card = isCardL;
    const prev = T.shots[f.shot - 1], next = T.shots[f.shot + 1];
    let dip = 0;
    if (prev && !card(prev) && !card(s) && !cont(prev, s)) { const n = s.dipIn ?? 7; if (f.k < n) dip = Math.max(dip, 1 - (f.k + 1) / (n + 1)); }
    if (next && !card(next) && !card(s) && !cont(s, next)) { const n = next.dipOut ?? s.dipOut ?? 7, left = f.n - 1 - f.k; if (left < n) dip = Math.max(dip, 1 - (left + 1) / (n + 1)); }
    if (dip > 0) st.dip = +dip.toFixed(2);
    out.push(st);
  });
  return out;
}

function chromeFor(f, mem, still, G = L.game) {
  const s = f.s, t = f.k / FPS;
  const st = {};
  st.step = s.step ? { n: s.step.split("|")[0], text: s.step.split("|")[1] || "" } : null;
  st.live = s.live === false || (s.live == null && T.live === false) ? false : s.live || T.live || null;
  // captions: s.caption, or s.captions = [{ from, title, text, kind }] switching within the shot (setup → payoff)
  const caps = s.captions || (s.caption ? [{ ...s.caption, from: s.from }] : []);
  let cur = null, curFrom = 0;
  for (const c of caps) { const cf = c.from == null ? s.from : when(s.run, c.from); if (cf <= f.rf) { cur = c; curFrom = cf; } }
  if (cur) {
    const prev = T.shots[f.shot - 1], prevCaps = prev && (prev.captions || (prev.caption ? [prev.caption] : []));
    const last = prevCaps && prevCaps[prevCaps.length - 1];
    const carried = curFrom <= s.from && last && last.title === cur.title && last.text === cur.text;
    const age = Math.min(t, (f.rf - curFrom) / (s.speed || 1) / FPS);
    const a = still || carried ? 1 : ease(age / 0.4);
    st.caption = { ...(G === L.game ? L.caption : { x: G.x + 40, y: G.y + G.h - 150, w: G.w - 80, h: 120, over: true }), title: cur.title, text: cur.text || "", kind: cur.kind || null, alpha: +a.toFixed(2) };
  }
  st.editor = editorState(f, mem);
  // annotations on the game: marks = [{ from, to, x, y (0..1 of the game view), r (px), label, code: "match" }]
  //   code: a connector from that line in the editor to the mark ("this line → that motion")
  const marks = [], links = [];
  for (const m of s.marks || []) {
    const a0 = m.from == null ? s.from : when(s.run, m.from), a1 = m.to == null ? a0 + 3 * FPS : when(s.run, m.to);
    if (f.rf < a0 || f.rf >= a1) continue;
    const age = (f.rf - a0) / (s.speed || 1), left = (a1 - f.rf) / (s.speed || 1);
    const alpha = +Math.min(ease(age / 8), ease(left / 10)).toFixed(2);
    // path: [[runFrame, x, y, r?], ...] keyframes (hand-tracked subject), interpolated linearly
    let mx = m.x, my = m.y, mr = m.r || 60;
    if (m.path) {
      const p = m.path, i = p.findIndex(k => k[0] > f.rf);
      const k0 = i < 0 ? p[p.length - 1] : i === 0 ? p[0] : p[i - 1], k1 = i <= 0 ? k0 : p[i];
      const u = k1[0] === k0[0] ? 0 : (f.rf - k0[0]) / (k1[0] - k0[0]);
      mx = k0[1] + (k1[1] - k0[1]) * u; my = k0[2] + (k1[2] - k0[2]) * u; mr = (k0[3] ?? mr) + ((k1[3] ?? mr) - (k0[3] ?? mr)) * u;
    }
    // world: [x, y, z] follows that 3D point as the camera moves; gap: true outlines the laser sheet's gap
    let poly = null;
    if (m.world || m.gap || m.prisoner != null) {
      const c = camAt(s.run, f.rf), asp = G.w / G.h;
      if (m.gap) {
        const cs = gapCorners(c), pts = cs && cs.map(p => project(c, p, asp));
        if (!pts || pts.some(q => !q)) continue;
        poly = pts.map(q => [Math.round(G.x + q[0] * G.w), Math.round(G.y + q[1] * G.h)]);
        mx = pts.reduce((a, q) => a + q[0], 0) / 4; my = Math.min(...pts.map(q => q[1])) - 0.04;
      } else {
        // prisoner: dz → the nearest prisoner's centre (raised by dz inches)
        const w = m.prisoner != null ? (c && c.prisoners && c.prisoners.slice().sort((a, b) => Math.hypot(a[0] - c.p[0], a[1] - c.p[1]) - Math.hypot(b[0] - c.p[0], b[1] - c.p[1]))[0]) : m.world;
        if (!w) continue;
        const q = project(c, m.prisoner != null ? [w[0], w[1], w[2] + m.prisoner] : w, asp);
        if (!q) continue;
        [mx, my] = q;
      }
    }
    const mk = { x: Math.round(G.x + mx * G.w), y: Math.round(G.y + my * G.h), r: Math.round(mr), label: m.label || "", side: m.side || "right", dy: m.dy || undefined, alpha, grow: m.path ? 1 : +ease(age / 10).toFixed(2) };
    if (poly) { mk.poly = poly; mk.r = 0; }
    marks.push(mk);
    if (m.code && st.editor && !st.editor.snippets) {
      const li = st.editor.lines.findIndex(l => l.includes(m.code));
      const codeTop = L.editor.y + 34 + 38 + 26;
      const y1 = codeTop + li * 21 - st.editor.scroll + 10;
      if (li >= 0 && y1 > codeTop && y1 < L.editor.y + L.editor.h - 30) {
        links.push({ x1: L.editor.x + 2, y1, x2: mk.x + mk.r * 0.75, y2: mk.y - mk.r * 0.5, alpha });
        st.editor.bands = [...(st.editor.bands || []), [li, li, "link"]];
      }
    }
  }
  if (marks.length) st.marks = marks;
  if (links.length) st.links = links;
  if (s.speed && s.speed < 1 && s.replayLabel !== false) st.replay = s.replayLabel || `REPLAY · ${s.speed}× speed`;
  // the reload chip on the game after an edit lands
  const run = T.runs[s.run];
  if (run && run._edits.length && !still && !st.replay) {
    const meta = runMeta(s.run);
    run._edits.forEach((e, i) => {
      const d = (f.rf - meta.landed[i]) / FPS;
      // a frozen "before" thumbnail of the moment the save landed, while the change plays out
      if ((T.before ?? 3) && d >= 0 && d < (T.before ?? 3) && e.before !== false) st.before = { ...L.before, frame: meta.landed[i] - 2, run: s.run };
      if (d >= 0 && d < 2.6) st.reload ={ text: e.chip || "Hot reloaded \u00b7 no restart", alpha: +Math.min(ease(d / 0.15), ease((2.6 - d) / 0.4)).toFixed(2) };
    });
  }
  // chapter title at the start of a shot; focus: "game" dims the editor, "code" dims the game (one point of interest)
  if (s.chapter && !still) { const a = Math.min(ease(t / 0.18), ease((0.95 - t) / 0.3)); if (a > 0) st.chapter = { text: s.chapter, n: s.chapterN || "", alpha: +a.toFixed(2) }; }
  if (s.focus) {
    const prev = T.shots[f.shot - 1], was = prev && prev.focus === s.focus ? 1 : ease(t / 0.35);
    st.dim = { editor: s.focus === "game" ? +(0.62 * was).toFixed(2) : 0, game: s.focus === "code" ? +(0.5 * was).toFixed(2) : 0 };
  }
  if (s.pip) st.pip = { ...L.pip, label: s.pip.label || "Player 2 (client)", host: s.pip.host || null };
  return st;
}

// ------------------------------------------------------------------ Edge over the DevTools protocol
async function startEdge() {
  if (!EDGE) throw new Error("Microsoft Edge not found");
  const prof = path.join(WORK, "edge-profile");
  const port = 9300 + Math.floor(Math.random() * 500);
  const p = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--no-first-run", "--disable-gpu",
    "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${W},${H}`, "about:blank"], { stdio: "ignore" });
  let targets;
  for (let i = 0; i < 100; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (targets.some(t => t.type === "page")) break; } catch { }
    await new Promise(r => setTimeout(r, 100));
  }
  const page = targets.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await send("Page.navigate", { url: pathToFileURL(path.join(HERE, "ui.html")).href });
  for (let i = 0; i < 100; i++) {
    const r = await send("Runtime.evaluate", { expression: "typeof window.render === 'function' && document.readyState === 'complete'", returnByValue: true });
    if (r.result.value) break;
    await new Promise(r => setTimeout(r, 50));
  }
  return {
    async shot(state, file) {
      const r = await send("Runtime.evaluate", { expression: `render(${JSON.stringify(state)})`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error("ui.html: " + JSON.stringify(r.exceptionDetails).slice(0, 600));
      const img = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(file, Buffer.from(img.data, "base64"));
    },
    close() { try { ws.close(); } catch { } p.kill(); },
  };
}

async function renderUi(frames, only) {
  const states = frameStates(frames);
  const uiKey = hash(fs.readFileSync(path.join(HERE, "ui.html"), "utf8"));
  const cache = path.join(WORK, "ui-cache");
  fs.mkdirSync(cache, { recursive: true });
  const files = states.map(s => path.join(cache, `${uiKey}_${hash(JSON.stringify(s))}.png`));
  const todo = new Map();
  (only || states.map((_, i) => i)).forEach(i => { if (!fs.existsSync(files[i])) todo.set(files[i], states[i]); });
  log(`ui: ${new Set(files).size} distinct states, ${todo.size} to render`);
  if (todo.size) {
    const edge = await startEdge();
    let n = 0;
    const t0 = Date.now();
    try {
      for (const [file, st] of todo) {
        await edge.shot(st, file + ".tmp");
        fs.renameSync(file + ".tmp", file);
        if (++n % 100 === 0) log(`ui: ${n}/${todo.size} (${((Date.now() - t0) / n).toFixed(0)} ms each)`);
      }
    } finally { edge.close(); }
  }
  files.states = states;
  return files;
}

// ------------------------------------------------------------------ compose
function linkSeq(dir, sources, prefix) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  sources.forEach((src, i) => {
    const dst = path.join(dir, `${prefix}${String(i + 1).padStart(5, "0")}.png`);
    try { fs.linkSync(src, dst); } catch { fs.copyFileSync(src, dst); }
  });
}

// the client frame shown with host frame rf: the client started when the host was at net.clientAt
const pipFrame = f => f.rf - (T.runs[f.s.run].net?.clientAt ?? 10) + (f.s.pip.offset || 0);

function gameFrame(run, sub, rf) {
  // runs recorded at another size than the game view keep a game-sized copy in host_small (layout "full" reads host)
  const big = sub === "host" && T.runs[run]?.width && fs.existsSync(path.join(WORK, "runs", run, "host_small"));
  const dir = path.join(WORK, "runs", run, big ? "host_small" : sub === "full" ? "host" : sub);
  const meta = runMeta(run);
  const n = Math.max(0, Math.min(meta.frames - 1, rf));
  return path.join(dir, `f${String(n + 1).padStart(5, "0")}.png`);
}

function ranges(frames, pred) {
  const out = [];
  let a = -1;
  frames.forEach((f, i) => { if (pred(f, i)) { if (a < 0) a = i; } else if (a >= 0) { out.push([a, i - 1]); a = -1; } });
  if (a >= 0) out.push([a, frames.length - 1]);
  return out;
}
const enableExpr = rs => rs.length ? rs.map(([a, b]) => `between(n,${a},${b})`).join("+") : "0";

function ffmpeg(args) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`ffmpeg failed (status ${r.status}): ${args.slice(-6).join(" ")}`);
}

// ------------------------------------------------------------------ narration, music, sound effects
// Shots carry say: [{ at (run frame | "land:ID+s" | "save:ID+s") | t (seconds from the shot start), text, until? }].
// A line anchored with `at` starts at the first video frame of that shot showing that run frame (slow motion
// included), so the words land with the picture; `until` (same forms) warns when the line outlasts its event.
// T.voice = { provider: "eleven", voice, model, stability, similarity, takes } (ElevenLabs, eleven.mjs) or
//           { name, rate } (Windows OneCore voice through tts.ps1).
function shotStarts() {
  const st = [];
  let t = 0;
  for (const s of T.shots) { st.push(t); t += shotFrames(s) / FPS; }
  return st;
}

// the video time of run frame rf inside shot i (first frame showing it), or null
function videoTimeOf(i, rf) {
  const s = T.shots[i], n = shotFrames(s), sp = s.speed || 1;
  const k = holdFrames(s) + Math.ceil((rf - s.from) / sp);
  if (k < 0 || k >= n) return null;
  return shotStarts()[i] + k / FPS;
}

function narrationLines() {
  const out = [], starts = shotStarts();
  T.shots.forEach((s, i) => {
    const says = typeof s.say === "string" ? [{ t: 0.4, text: s.say }] : (s.say || []);
    for (const l of says) {
      let at;
      if (l.at != null) {
        at = videoTimeOf(i, when(s.run, l.at));
        if (at == null) throw new Error(`narration "${l.text.slice(0, 40)}": its frame isn't in shot ${i}`);
      } else at = starts[i] + (l.t ?? 0.4);
      const until = l.until != null ? videoTimeOf(i, when(s.run, l.until)) ?? starts[i] + shotFrames(s) / FPS : null;
      out.push({ at: at + (l.delay || 0), text: l.text, until, shot: i, beat: s.step || s.layout || String(i) });
    }
  });
  out.sort((a, b) => a.at - b.at);
  return out;
}

const plainText = t => t.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
const probeDur = f => parseFloat(spawnSync(FFMPEG.replace(/ffmpeg(\.exe)?$/, "ffprobe$1"), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout);

async function voice() {
  const lines = narrationLines();
  if (!lines.length) return [];
  const dir = path.join(WORK, "voice");
  fs.mkdirSync(dir, { recursive: true });
  const v = T.voice || {};
  if (v.provider === "eleven") {
    const el = await import(pathToFileURL(path.join(HERE, "eleven.mjs")).href);
    const takes = v.takes || 3;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const opts = { text: l.text, voice: v.voice, model: v.model || "eleven_v4", stability: v.stability ?? 0.4, similarity: v.similarity ?? 0.75,
        previous: i ? plainText(lines[i - 1].text) : undefined, next: i + 1 < lines.length ? plainText(lines[i + 1].text) : undefined };
      l.id = hash(JSON.stringify([opts.text, opts.voice, opts.model, opts.stability, opts.similarity]));
      const ld = path.join(dir, l.id);
      fs.mkdirSync(ld, { recursive: true });
      const chosen = path.join(ld, "chosen.json");
      if (!fs.existsSync(chosen)) {
        const res = [];
        for (let k = 0; k < takes; k++) {
          const f = path.join(ld, `take${k}.mp3`);
          if (!fs.existsSync(f)) fs.writeFileSync(f, await el.tts(opts));
          const tf = f + ".txt";
          if (!fs.existsSync(tf)) fs.writeFileSync(tf, await el.stt(f));
          const heard = fs.readFileSync(tf, "utf8");
          res.push({ file: f, dur: probeDur(f), score: el.matchScore(l.text, heard), heard });
        }
        // keep takes whose words match the script; of those, the one nearest the median length (no rushed or
        // dragged read); none matching → the best-scoring one, flagged
        const ok = res.filter(r => r.score >= 0.92);
        const pool = ok.length ? ok : [res.slice().sort((a, b) => b.score - a.score)[0]];
        const med = pool.map(r => r.dur).sort((a, b) => a - b)[pool.length >> 1];
        const best = pool.slice().sort((a, b) => Math.abs(a.dur - med) - Math.abs(b.dur - med))[0];
        fs.writeFileSync(chosen, JSON.stringify({ best: path.basename(best.file), takes: res.map(r => ({ file: path.basename(r.file), dur: r.dur, score: +r.score.toFixed(2), heard: r.heard })) }, null, 1));
        if (!ok.length) log(`voice: WARNING no take of line ${i} matched the script: "${plainText(l.text).slice(0, 50)}" heard "${best.heard.slice(0, 60)}"`);
        log(`voice: line ${i} → ${path.basename(best.file)} (${best.dur.toFixed(1)} s, match ${best.score.toFixed(2)})`);
      }
      const c = JSON.parse(fs.readFileSync(chosen, "utf8"));
      // the speech itself: leading and trailing silence trimmed, so "at" is when the first word starts and the
      // duration ends on the last word
      const sp = path.join(ld, "speech_" + c.best.replace(/.mp3$/, ".wav"));
      if (!fs.existsSync(sp)) ffmpeg(["-i", path.join(ld, c.best), "-af", "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.03,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,areverse", sp]);
      l.file = sp;
      l.dur = probeDur(l.file);
    }
  } else {
    for (const l of lines) l.id = hash(JSON.stringify([l.text, v.name, v.rate]));
    const todo = lines.filter(l => !fs.existsSync(path.join(dir, l.id + ".wav")));
    if (todo.length) {
      const list = path.join(dir, "todo.json");
      fs.writeFileSync(list, JSON.stringify(todo.map(l => ({ id: l.id, text: plainText(l.text) }))));
      log(`voice: ${todo.length} line(s)`);
      const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(HERE, "tts.ps1"), list, dir, v.name || "Microsoft George", String(v.rate || 1.0)], { stdio: "inherit" });
      if (r.status !== 0) throw new Error("tts failed");
    }
    for (const l of lines) { l.file = path.join(dir, l.id + ".wav"); l.dur = probeDur(l.file); }
  }
  checkNarration(lines);
  fs.writeFileSync(path.join(WORK, "narration.json"), JSON.stringify(lines.map(l => ({ at: +l.at.toFixed(2), dur: +l.dur.toFixed(2), beat: l.beat, text: l.text })), null, 1));
  return lines;
}

// The narration rules, checked on every render (the render fails on a violation; --allow-overlap only reports):
//   - lines never overlap: each starts >= 0.25 s after the previous one ends
//   - no voice over a chapter transition: lines end >= 0.3 s before the chapter's whoosh (0.25 s before its shot) and
//     start >= 0.3 s after its title card settles (1.6 s into the shot)
//   - no sound effect under a spoken word
//   - a line with "until" ends before its event does (0.3 s grace)
function checkNarration(lines) {
  const starts = shotStarts(), bad = [], report = [];
  const chapters = T.shots.map((s, i) => s.chapter ? starts[i] : null).filter(t => t != null);
  const fx = sfxEvents();
  lines.forEach((l, i) => {
    const end = l.at + l.dur, prev = lines[i - 1], gap = prev ? l.at - (prev.at + prev.dur) : null;
    report.push(`${String(i).padStart(2)}  ${l.at.toFixed(2).padStart(6)} → ${end.toFixed(2).padStart(6)} s  gap ${gap == null ? "  -  " : gap.toFixed(2).padStart(5)}  ${l.beat.padEnd(16)} ${plainText(l.text)}`);
    if (gap != null && gap < 0.25) bad.push(`line ${i} starts ${gap.toFixed(2)} s after line ${i - 1} ends (needs 0.25)`);
    for (const c of chapters) {
      const whoosh = c - 0.25;
      if (l.at < c + 1.05 && end > whoosh - 0.3) bad.push(`line ${i} (${l.at.toFixed(2)}-${end.toFixed(2)}) crosses the chapter transition at ${c.toFixed(2)} s (keep clear ${(whoosh - 0.3).toFixed(2)}-${(c + 1.05).toFixed(2)})`);
    }
    for (const e of fx) if (e.at > l.at - 0.1 && e.at < end) bad.push(`sound effect "${e.name}" at ${e.at.toFixed(2)} s is under line ${i}`);
    if (l.until != null && end > l.until + 0.3) bad.push(`line ${i} ends ${(end - l.until).toFixed(2)} s after its event`);
  });
  const NL = String.fromCharCode(10);
  fs.writeFileSync(path.join(WORK, "narration_report.txt"), report.join(NL) + NL + NL + (bad.length ? bad.join(NL) : "no violations") + NL);
  log("narration:" + NL + report.join(NL));
  if (bad.length) {
    log("narration: VIOLATIONS" + NL + "  " + bad.join(NL + "  "));
    if (!opt.allowOverlap) throw new Error(`narration timing: ${bad.length} violation(s), see ${path.join(WORK, "narration_report.txt")}`);
  } else log("narration: no overlaps, no voice over transitions");
}

// music bed and sound effects (ElevenLabs music / sound generation, cached by prompt):
//   T.music = { prompt, seconds, gain }   T.sfx = { name: { prompt, seconds } }
//   shots: sfx: [{ at | t, name, gain }]; a shot with `chapter` gets T.chapterSfx (default "whoosh") at its start
async function soundFiles() {
  const dir = path.join(WORK, "sound");
  fs.mkdirSync(dir, { recursive: true });
  const el = await import(pathToFileURL(path.join(HERE, "eleven.mjs")).href);
  const out = { sfx: {} };
  if (T.music) {
    const f = path.join(dir, `music_${hash(JSON.stringify(T.music))}.mp3`);
    if (!fs.existsSync(f)) { log("sound: composing the music bed"); fs.writeFileSync(f, await el.music(T.music.prompt, Math.round((T.music.seconds || 120) * 1000))); }
    out.music = f;
  }
  for (const [name, sp] of Object.entries(T.sfx || {})) {
    const f = path.join(dir, `sfx_${name}_${hash(JSON.stringify(sp))}.mp3`);
    if (!fs.existsSync(f)) { log(`sound: effect ${name}`); fs.writeFileSync(f, await el.sfx(sp.prompt, sp.seconds)); }
    out.sfx[name] = f;
  }
  return out;
}

function sfxEvents() {
  const ev = [], starts = shotStarts();
  T.shots.forEach((s, i) => {
    if (s.chapter && (T.chapterSfx ?? "whoosh") && T.sfx?.[T.chapterSfx ?? "whoosh"]) ev.push({ at: Math.max(0, starts[i] - 0.25), name: T.chapterSfx ?? "whoosh", gain: 0.8 });
    for (const e of s.sfx || []) {
      const at = e.at != null ? videoTimeOf(i, when(s.run, e.at)) : starts[i] + (e.t ?? 0);
      if (at != null) ev.push({ at, name: e.name, gain: e.gain ?? 1 });
    }
  });
  return ev;
}

async function buildAudio(frames, file) {
  // game: one clip per shot from its run's WAV, cut at the shot's frames, 15 ms fades at cuts; slow-motion shots get
  // their audio slowed (pitched down). Music bed under everything; sfx; narration on top. Game + music are ducked
  // under the voice with a sidechain compressor.
  const inputs = [], parts = [];
  let nIn = 0;
  const addIn = (...args) => { inputs.push(...args); return nIn++; };
  const runIdx = new Map();
  for (const id of new Set(T.shots.map(s => s.run))) runIdx.set(id, addIn("-i", path.join(WORK, "runs", id, "audio.wav")));
  let fc = "";
  T.shots.forEach((s, i) => {
    const sp = s.speed || 1;
    const d = shotFrames(s) / FPS, a = s.from / FPS, hd = holdFrames(s) / FPS;
    const fin = i === 0 ? 0.3 : 0.015, fout = i === T.shots.length - 1 ? 1.5 : 0.015;
    const gain = (s.volume ?? T.volume ?? 1) * (sp < 1 ? 0.7 : 1);
    const slow = sp < 1 ? `,asetrate=${Math.round(48000 * sp)},aresample=48000` : "";
    fc += `[${runIdx.get(s.run)}:a]atrim=start=${a.toFixed(6)}:duration=${((d - hd) * sp).toFixed(6)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo${slow},volume=${gain},${hd ? `areverse,apad=pad_dur=${hd.toFixed(3)},areverse,` : ""}afade=t=in:d=${fin},afade=t=out:st=${Math.max(0, d - fout).toFixed(6)}:d=${fout},apad=whole_dur=${d.toFixed(6)},atrim=duration=${d.toFixed(6)}[a${i}];`;
    parts.push(`[a${i}]`);
  });
  const total = frames.length / FPS;
  fc += `${parts.join("")}concat=n=${parts.length}:v=0:a=1[game];`;
  const fmt = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";
  const bed = ["[game]"];
  const snd = (T.music || T.sfx) ? await soundFiles() : { sfx: {} };
  if (snd.music) {
    const mi = addIn("-stream_loop", "-1", "-i", snd.music);
    fc += `[${mi}:a]${fmt},atrim=duration=${total.toFixed(3)},volume=${T.music.gain ?? 0.22},afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, total - 3).toFixed(2)}:d=3[music];`;
    bed.push("[music]");
  }
  const fx = sfxEvents().filter(e => snd.sfx[e.name]);
  fx.forEach((e, k) => {
    const xi = addIn("-i", snd.sfx[e.name]);
    const ms = Math.round(e.at * 1000);
    fc += `[${xi}:a]${fmt},volume=${(e.gain * (T.sfxGain ?? 0.7)).toFixed(2)},adelay=${ms}|${ms}[fx${k}];`;
    bed.push(`[fx${k}]`);
  });
  // the game is ducked under the voice on its own (harder: its effects collide with words); music and sfx as before
  const rest = bed.slice(1);
  if (rest.length) fc += `${rest.join("")}amix=inputs=${rest.length}:duration=first:normalize=0,apad=whole_dur=${total.toFixed(3)}[bed];`;
  const lines = await voice();
  if (!lines.length) fc += `[game]${rest.length ? "[bed]amix=inputs=2:duration=first:normalize=0," : "anull,"}atrim=duration=${total.toFixed(6)}[mix]`;
  else {
    lines.forEach((l, i) => {
      const vi = addIn("-i", l.file);
      const ms = Math.round(l.at * 1000);
      fc += `[${vi}:a]${fmt},volume=${T.voice?.gain ?? 1.0},adelay=${ms}|${ms}[v${i}];`;
    });
    fc += `${lines.map((_, i) => `[v${i}]`).join("")}amix=inputs=${lines.length}:duration=longest:normalize=0,apad=whole_dur=${total.toFixed(3)},asplit=3[vo][vsc][vscg];`;
    // game ducking: T.gameDuck = { threshold, ratio, attack, release, key } (default: the music's settings). key: the
    // sidechain is the voice boosted and limited to a steady level, so quiet (whispered) lines duck as deep as loud ones
    const gd = { threshold: 0.02, ratio: T.duckRatio ?? 6, attack: 80, release: 1200, ...(T.gameDuck || {}) };
    if (gd.key) fc += `[vscg]volume=${gd.key}dB,alimiter=limit=0.1:attack=1:release=30:level=0[vkey];`;
    fc += `[game][${gd.key ? "vkey" : "vscg"}]sidechaincompress=threshold=${gd.threshold}:ratio=${gd.ratio}:attack=${gd.attack}:release=${gd.release}:makeup=1[gducked];`;
    if (rest.length) fc += `[bed][vsc]sidechaincompress=threshold=0.02:ratio=${T.duckRatio ?? 6}:attack=80:release=1200:makeup=1[ducked];`;
    else fc += `[vsc]anullsink;`;
    const parts = ["[gducked]", ...(rest.length ? ["[ducked]"] : []), "[vo]"];
    if (opt.stems) {
      // --stems: the ducked game, the ducked music + sfx and the voice as separate files (mix checks)
      const tags = ["game", ...(rest.length ? ["bed"] : []), "voice"];
      parts.forEach((p, i) => { fc += `${p}asplit=2[m${i}][stem_${tags[i]}];`; parts[i] = `[m${i}]`; });
    }
    fc += `${parts.join("")}amix=inputs=${parts.length}:duration=first:normalize=0,apad=whole_dur=${total.toFixed(6)},atrim=duration=${total.toFixed(6)}[mix]`;
  }
  const fscript = path.join(WORK, "audio.filter");
  fs.writeFileSync(fscript, fc);
  const stems = opt.stems ? [...fc.matchAll(/\[stem_(\w+)\]/g)].flatMap(m => ["-map", `[stem_${m[1]}]`, "-c:a", "pcm_f32le", path.join(WORK, `stem_${m[1]}.wav`)]) : [];
  const pre = path.join(WORK, "audio_pre.wav");
  ffmpeg([...inputs, "-/filter_complex", fscript, "-map", "[mix]", "-c:a", "pcm_f32le", pre, ...stems]);
  // mastering: gain to T.loudness (default -14 LUFS integrated), then a peak limiter (T.truePeak, default -1 dBTP,
  // limited 1.5 dB lower so the AAC encode stays under it); the gain is re-measured after limiting and corrected once
  const target = T.loudness ?? -14, tp = T.truePeak ?? -1;
  const lim = Math.pow(10, (tp - 1.5) / 20).toFixed(4);
  const master = g => ffmpeg(["-i", pre, "-af", `volume=${g.toFixed(2)}dB,alimiter=limit=${lim}:attack=5:release=80:level=0:latency=1`, "-c:a", "pcm_s16le", file]);
  let g = target - loudness(pre).I;
  master(g);
  const m = loudness(file);
  if (Math.abs(m.I - target) > 0.2) { g += target - m.I; master(g); }
  const fin = loudness(file);
  log(`audio: mastered ${fin.I.toFixed(1)} LUFS, true peak ${fin.TP.toFixed(1)} dBTP, LRA ${fin.LRA.toFixed(1)} LU (gain ${g.toFixed(1)} dB)`);
}

// integrated loudness (LUFS), loudness range (LU) and true peak (dBTP) of an audio file (EBU R128)
function loudness(file) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 28 });
  const sum = (r.stderr || "").split("Summary:").pop();
  const num = re => parseFloat((re.exec(sum) || [])[1]);
  return { I: num(/I:\s+(-?[\d.]+) LUFS/), LRA: num(/LRA:\s+(-?[\d.]+) LU/), TP: num(/Peak:\s+(-?[\d.]+) dBFS/) };
}

// zoom on a full-frame shot (layout "full"): { x, y, scale, until? } crops the 1920x1080 picture around (x, y); with
// `until` (a run frame) the zoom eases back out to the whole frame by then (reframe an opening, then reveal)
function fullFrame(f) {
  const s = f.s, z = s.layout === "full" && s.zoom;
  if (!z) return gameFrame(s.run, "full", f.rf);
  const until = z.until != null ? when(s.run, z.until) : null;
  const u = until == null ? 0 : ease((f.rf - s.from) / Math.max(1, until - s.from));
  const sc = 1 + (z.scale - 1) * (1 - u);
  if (sc <= 1.0005) return gameFrame(s.run, "full", f.rf);
  const dir = path.join(WORK, "zoom", `full_${s.run}_${hash(JSON.stringify([s.from, z]))}`);
  const out = path.join(dir, `f${String(f.rf + 1).padStart(5, "0")}.png`);
  if (!fs.existsSync(out)) {
    fs.mkdirSync(dir, { recursive: true });
    const sw = Math.round(W * sc / 2) * 2, sh = Math.round(H * sc / 2) * 2;
    const ox = Math.max(0, Math.min(sw - W, Math.round(z.x * sw - W / 2))), oy = Math.max(0, Math.min(sh - H, Math.round(z.y * sh - H / 2)));
    ffmpeg(["-i", gameFrame(s.run, "full", f.rf), "-vf", `scale=${sw}:${sh}:flags=lanczos,crop=${W}:${H}:${ox}:${oy},format=rgba`, out + ".tmp.png"]);
    fs.renameSync(out + ".tmp.png", out);
  }
  return out;
}

async function compose(frames, uiFiles) {
  const seq = path.join(WORK, "seq");
  log("compose: linking frame sequences");
  // zoom: { x, y (centre, 0..1), scale } crops the game view of a shot and scales it back up (things small in frame)
  const zoomed = new Map();
  T.shots.forEach((s, si) => {
    if (!s.zoom || s.layout === "full") return;   // full-frame shots zoom in fullFrame()
    const z = s.zoom, gw = L.game.w, gh = L.game.h;
    const cw = Math.round(gw / z.scale / 2) * 2, ch = Math.round(gh / z.scale / 2) * 2;
    const cx = Math.max(0, Math.min(gw - cw, Math.round(z.x * gw - cw / 2))), cy = Math.max(0, Math.min(gh - ch, Math.round(z.y * gh - ch / 2)));
    const lo = s.from, hi = s.to ?? s.from + shotFrames(s);
    const dir = path.join(WORK, "zoom", `${s.run}_${lo}_${hi}_${hash(JSON.stringify(z))}`);
    if (!fs.existsSync(path.join(dir, "done"))) {
      fs.mkdirSync(dir, { recursive: true });
      ffmpeg(["-start_number", String(lo + 1), "-framerate", String(FPS), "-i", path.join(WORK, "runs", s.run, "host", "f%05d.png"), "-frames:v", String(hi - lo),
        "-vf", `crop=${cw}:${ch}:${cx}:${cy},scale=${gw}:${gh}:flags=lanczos,format=rgba`, "-start_number", String(lo + 1), path.join(dir, "f%05d.png")]);
      fs.writeFileSync(path.join(dir, "done"), "");
    }
    zoomed.set(si, dir);
  });
  const gameSrc = f => zoomed.has(f.shot) ? path.join(zoomed.get(f.shot), `f${String(Math.min(f.rf, (f.s.to ?? f.rf + 1) - 1) + 1).padStart(5, "0")}.png`) : gameFrame(f.s.run, "host", f.rf);
  linkSeq(path.join(seq, "game"), frames.map(gameSrc), "g");
  const pipRanges = ranges(frames, f => !!f.s.pip);
  if (pipRanges.length) {
    // blanks must match the real frames (size and pixel format), or ffmpeg reconfigures the graph mid-stream (black frames)
    const blank = path.join(WORK, "blank_pip.png"), cn = Object.values(T.runs).find(r => r.net)?.net || {};
    ffmpeg(["-f", "lavfi", "-i", `color=c=black:s=${cn.width || L.pip.w}x${cn.height || L.pip.h}`, "-frames:v", "1", "-pix_fmt", "rgba", blank]);
    linkSeq(path.join(seq, "pip"), frames.map(f => f.s.pip ? gameFrame(f.s.run, "client", pipFrame(f)) : blank), "p");
  }
  const beforeRanges = ranges(frames, (f, i) => !!uiFiles.states[i].before);
  if (beforeRanges.length) {
    const blank = path.join(WORK, "blank_before.png");
    ffmpeg(["-f", "lavfi", "-i", `color=c=black:s=${L.game.w}x${L.game.h}`, "-frames:v", "1", "-pix_fmt", "rgba", blank]);
    linkSeq(path.join(seq, "before"), uiFiles.states.map(st => st.before ? gameFrame(st.before.run, "host", st.before.frame) : blank), "b");
  }
  linkSeq(path.join(seq, "ui"), uiFiles, "u");
  const audio = path.join(WORK, "audio.wav");
  log("compose: audio");
  await buildAudio(frames, audio);
  { const ad = probeDur(audio), vd = frames.length / FPS; if (Math.abs(ad - vd) > 0.05) throw new Error(`audio is ${ad.toFixed(2)} s, video ${vd.toFixed(2)} s: a clip came out short`); }
  const g = L.game, p = L.pip;
  let fc = `color=c=0x0a0c11:s=${W}x${H}:r=${FPS}[bg];`;
  fc += `[0:v]format=rgba,split=3[gs][gf][gh];[gh]scale=${L.hero.w}:${L.hero.h}:flags=lanczos[ghero];`;
  fc += `[gf]scale=${W}:-2,crop=${W}:${H},boxblur=18:2,eq=brightness=-0.06[gfull];`;
  // full-screen blurred game under the cards, the split game wherever the split layout shows (also during card fades)
  const hs = i => !!uiFiles.states[i].hero && !uiFiles.states[i].full;
  const isFullRun = f => !!T.runs[f.s.run]?.width;
  const fullShotR = ranges(frames, (f, i) => !!uiFiles.states[i].full || (uiFiles.states[i].split < 1 && !uiFiles.states[i].hero && isFullRun(f)));
  const fullR = ranges(frames, (f, i) => uiFiles.states[i].split < 1 && !hs(i)), splitR = ranges(frames, (f, i) => uiFiles.states[i].split > 0), heroR = ranges(frames, (f, i) => hs(i));
  fc += `[bg][gfull]overlay=0:0:shortest=1:enable='${enableExpr(fullR)}'[b1];`;
  fc += `[b1][gs]overlay=${g.x}:${g.y}:enable='${enableExpr(splitR)}'[b15];[b15][ghero]overlay=${L.hero.x}:0:enable='${enableExpr(heroR)}'[b2];`;
  let last = "b2", next = 2;
  const inputs = ["-framerate", String(FPS), "-i", path.join(seq, "game", "g%05d.png"), "-framerate", String(FPS), "-i", path.join(seq, "ui", "u%05d.png")];
  if (fullShotR.length) {
    // full-frame shots: their own 1920x1080 sequence over everything (blurred under cards)
    const blank = path.join(WORK, "blank_full.png");
    ffmpeg(["-f", "lavfi", "-i", `color=c=black:s=${W}x${H}`, "-frames:v", "1", "-pix_fmt", "rgba", blank]);
    linkSeq(path.join(seq, "full"), frames.map((f, i) => fullShotR.some(([a, b]) => i >= a && i <= b) ? fullFrame(f) : blank), "x");
    inputs.push("-framerate", String(FPS), "-i", path.join(seq, "full", "x%05d.png"));
    const cardFull = ranges(frames, (f, i) => uiFiles.states[i].split < 1 && !uiFiles.states[i].hero && isFullRun(f));
    // a card fading in from (or out to) a full-frame shot: the sharp picture over the blurred one, fading with the card
    const fades = ranges(frames, (f, i) => uiFiles.states[i].fullFade > 0);
    fc += `[${next++}:v]format=rgba,split=${2 + fades.length}[fa][fb]${fades.map((_, k) => `[fs${k}]`).join("")};[fb]boxblur=18:2,eq=brightness=-0.06[fbl];[${last}][fa]overlay=0:0:enable='${enableExpr(ranges(frames, (f, i) => !!uiFiles.states[i].full))}'[bf1];[bf1][fbl]overlay=0:0:enable='${enableExpr(cardFull)}'[bf2];`;
    last = "bf2";
    fades.forEach(([a, b], k) => {
      // linear alpha fade across the range: in (sharp → blurred) when the full shot comes before, out when it follows
      const inFromFull = uiFiles.states[a].fullFade >= uiFiles.states[b].fullFade;
      const st = (a / FPS).toFixed(6), d = ((b - a + 1) / FPS).toFixed(6);
      fc += `[fs${k}]fade=t=${inFromFull ? "out" : "in"}:st=${st}:d=${d}:alpha=1[fsf${k}];[${last}][fsf${k}]overlay=0:0:enable='${enableExpr([[a, b]])}'[bff${k}];`;
      last = `bff${k}`;
    });
  }
  if (pipRanges.length) {
    inputs.push("-framerate", String(FPS), "-i", path.join(seq, "pip", "p%05d.png"));
    fc += `[${next++}:v]scale=${p.w}:${p.h}[pip];[${last}][pip]overlay=${p.x}:${p.y}:enable='${enableExpr(pipRanges)}'[b3];`;
    last = "b3";
  }
  if (beforeRanges.length) {
    const b = L.before;
    inputs.push("-framerate", String(FPS), "-i", path.join(seq, "before", "b%05d.png"));
    fc += `[${next++}:v]scale=${b.w}:${b.h}[bef];[${last}][bef]overlay=${b.x}:${b.y}:enable='${enableExpr(beforeRanges)}'[b4];`;
    last = "b4";
  }
  fc += `[${last}][1:v]overlay=0:0,format=yuv420p[v]`;
  const fscript = path.join(WORK, "video.filter");
  fs.writeFileSync(fscript, fc);
  const ai = next;
  inputs.push("-i", audio);
  log(`compose: encoding ${frames.length} frames (${(frames.length / FPS).toFixed(1)} s) → ${OUT}`);
  const t0 = Date.now();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  ffmpeg([...inputs, "-/filter_complex", fscript, "-map", "[v]", "-map", `${ai}:a`, "-c:v", "libx264", "-preset", "slow", "-crf", String(opt.crf || T.crf || 17),
    "-profile:v", "high", "-r", String(FPS), "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", OUT]);
  log(`compose: done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  // sanity: no near-black frames inside the video (a filter graph reconfiguration shows up as a black flash)
  const r = spawnSync(FFMPEG, ["-v", "error", "-i", OUT, "-vf", "scale=96:54,format=gray,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 28 });
  const lum = [...(r.stdout || "").matchAll(/YAVG=([\d.]+)/g)].map(m => +m[1]);
  const med = i => { const w = lum.slice(Math.max(0, i - 12), i + 13).slice().sort((a, b) => a - b); return w[w.length >> 1]; };
  // (intentional dips to black at cuts don't count)
  const dark = lum.map((v, i) => [i, v]).filter(([i, v]) => v < 0.5 * med(i) && med(i) > 12 && !(uiFiles.states[i] && uiFiles.states[i].dip > 0.2)).map(([i]) => i);
  log(dark.length ? `compose: WARNING ${dark.length} near-black frame(s): ${dark.slice(0, 20).join(", ")}` : `compose: checked ${lum.length} frames, no black flashes`);
}

async function stills(frames, times) {
  const idx = times.map(t => Math.max(0, Math.min(frames.length - 1, Math.round(t * FPS))));
  const uiFiles = await renderUi(frames, idx);
  const cardR = new Set(ranges(frames, f => f.s.layout === "title" || f.s.layout === "end" || f.s.layout === "card").flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k)));
  for (const i of idx) {
    const f = frames[i];
    const out = path.join(WORK, `still_${(i / FPS).toFixed(2)}s.png`);
    const g = L.game, p = L.pip;
    const ins = ["-i", gameFrame(f.s.run, "host", f.rf), "-i", uiFiles[i]];
    let fc = `color=c=0x0a0c11:s=${W}x${H}[bg];`;
    const fullCard = cardR.has(i) && T.runs[f.s.run]?.width;
    if (uiFiles.states[i].full || fullCard) ins[1] = fullFrame(f);
    if (fullCard) {
      const ff = uiFiles.states[i].fullFade || 0;
      fc += `[0:v]format=rgba,split=2[s0][s1];[s0]boxblur=18:2,eq=brightness=-0.06[g];[bg][g]overlay=0:0[b0];[s1]colorchannelmixer=aa=${ff}[sh];[b0][sh]overlay=0:0[b];`;
    } else fc += uiFiles.states[i].full ? `[0:v]scale=${W}:${H}[g];[bg][g]overlay=0:0[b];` : uiFiles.states[i].hero ? `[0:v]scale=${L.hero.w}:${L.hero.h}[g];[bg][g]overlay=${L.hero.x}:0[b];` : cardR.has(i) ? `[0:v]scale=${W}:-2,crop=${W}:${H},boxblur=18:2,eq=brightness=-0.06[g];[bg][g]overlay=0:0[b];` : `[bg][0:v]overlay=${g.x}:${g.y}[b];`;
    if (f.s.pip) {
      ins.push("-i", gameFrame(f.s.run, "client", pipFrame(f)));
      fc += `[2:v]scale=${p.w}:${p.h}[p];[b][p]overlay=${p.x}:${p.y}[b2];[b2][1:v]overlay=0:0[v]`;
    } else fc += `[b][1:v]overlay=0:0[v]`;
    ffmpeg([...ins, "-filter_complex", fc, "-map", "[v]", "-frames:v", "1", out]);
    log("still:", out);
  }
}

// ------------------------------------------------------------------ measure: is something visibly happening?
// Mean absolute difference (R, G, B averaged, % of full scale) between two game frames.
function frameDiff(a, b) {
  const plane = c => `[${c}]format=gray,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`;
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", a, "-i", b, "-lavfi",
    `[0:v]format=gbrp[x];[1:v]format=gbrp[y];[x][y]blend=all_mode=difference,extractplanes=r+g+b[r][g][b];${plane("r")}[o1];${plane("g")}[o2];${plane("b")}[o3]`,
    "-map", "[o1]", "-f", "null", "-", "-map", "[o2]", "-f", "null", "-", "-map", "[o3]", "-f", "null", "-"], { encoding: "utf8" });
  const v = [...(r.stdout || "").matchAll(/YAVG=([\d.]+)/g)].map(m => +m[1]);
  return v.length ? +(v.reduce((x, y) => x + y, 0) / v.length / 255 * 100).toFixed(2) : NaN;
}

function measure() {
  for (const run of Object.values(T.runs)) if (!run._edits) prepareEdits(run);
  resolveShots();
  const rows = [];
  // every edit: 0.5 s before the reload vs 1 s after
  for (const [id, run] of Object.entries(T.runs)) {
    const meta = runMeta(id);
    run._edits.forEach((e, i) => {
      const land = meta.landed[i];
      const d = frameDiff(gameFrame(id, "host", land - Math.round(0.5 * FPS)), gameFrame(id, "host", land + Math.round((e.measureAfter ?? 1) * FPS)));
      // baseline: the same gap a second earlier, before any edit (how much the picture changes on its own)
      const base = frameDiff(gameFrame(id, "host", land - Math.round(2 * FPS)), gameFrame(id, "host", land - Math.round(0.5 * FPS)));
      rows.push({ kind: "edit", id: e.id, run: id, land, diff: d, baseline: base });
    });
  }
  // every shot: motion between consecutive frames, sampled every 6 frames; the stillest 1 s window
  T.shots.forEach((s, si) => {
    if (s.layout === "title" || s.layout === "end" || s.layout === "card") return;
    const n = s.to != null ? s.to - s.from : Math.round(s.dur * FPS);
    const samples = [];
    for (let k = 0; k + 1 < n; k += 6) samples.push(frameDiff(gameFrame(s.run, "host", s.from + k), gameFrame(s.run, "host", s.from + k + 1)));
    const win = Math.max(1, Math.round(FPS / 6));
    let stillest = Infinity;
    for (let i = 0; i + win <= samples.length; i++) stillest = Math.min(stillest, samples.slice(i, i + win).reduce((a, b) => a + b, 0) / win);
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    rows.push({ kind: "shot", id: s.step || s.layout || si, run: s.run, motionMean: +mean.toFixed(2), stillestSecond: +stillest.toFixed(2) });
  });
  for (const r of rows) log("measure", JSON.stringify(r));
  fs.writeFileSync(path.join(WORK, "measure.json"), JSON.stringify(rows, null, 1));
  return rows;
}

// ------------------------------------------------------------------ sheets: does the picture show what the words say?
// For every narration line, the video frames at its start, middle and end with the line burned in, one sheet per beat.
function sheets() {
  const nar = JSON.parse(fs.readFileSync(path.join(WORK, "narration.json"), "utf8"));
  const dir = path.join(WORK, "sheets");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const font = "C\\:/Windows/Fonts/segoeui.ttf";
  const rows = new Map();
  nar.forEach((l, i) => {
    const tf = path.join(dir, `line${i}.txt`);
    const words = plainText(l.text);
    // wrap to ~110 characters per line
    const wrapped = words.replace(/(.{1,110})(\s|$)/g, "$1\n").trim();
    fs.writeFileSync(tf, `${i}  @${l.at.toFixed(1)}s +${l.dur.toFixed(1)}s   ${l.beat}\n${wrapped}`);
    const ts = [l.at + 0.05, l.at + l.dur / 2, Math.max(l.at, l.at + l.dur - 0.05)];
    const out = path.join(dir, `row${i}.png`);
    // one frame per time first (seeking three inputs into one graph can silently produce nothing)
    const shots = ts.map((t, k) => { const p = path.join(dir, `f${i}_${k}.png`); ffmpeg(["-ss", t.toFixed(3), "-i", OUT, "-frames:v", "1", p]); return p; });
    const ins = shots.flatMap(p => ["-i", p]);
    const tfe = tf.replace(/\\/g, "/").replace(":", "\\:");
    ffmpeg([...ins, "-filter_complex",
      `[0:v]scale=640:360[a];[1:v]scale=640:360[b];[2:v]scale=640:360[c];[a][b][c]hstack=inputs=3,pad=1920:470:0:0:0x101317,drawtext=fontfile='${font}':textfile='${tfe}':x=14:y=372:fontsize=24:fontcolor=white:line_spacing=6`,
      "-frames:v", "1", out]);
    if (!rows.has(l.beat)) rows.set(l.beat, []);
    rows.get(l.beat).push(out);
  });
  let k = 0;
  for (const [beat, list] of rows) {
    const out = path.join(dir, `sheet_${String(k++).padStart(2, "0")}_${beat.replace(/[^\w]+/g, "_")}.png`);
    if (list.length === 1) fs.copyFileSync(list[0], out);
    else ffmpeg([...list.flatMap(f => ["-i", f]), "-filter_complex", `${list.map((_, i) => `[${i}:v]`).join("")}vstack=inputs=${list.length}`, out]);
    log("sheet:", out);
  }
}

// ------------------------------------------------------------------ main
const stage = opt.stage;
if (opt.stills.length) {
  const frames = plan();
  await stills(frames, opt.stills);
} else {
  if (stage === "all" || stage === "record") await record();
  if (stage === "all" || stage === "measure") measure();
  if (stage === "sheets") { plan(); await voice(); sheets(); }
  if (stage === "voice") { plan(); await voice(); }
  if (stage === "sound") await soundFiles();
  if (stage === "audio") { const frames = plan(); await buildAudio(frames, path.join(WORK, "audio.wav")); }
  if (stage === "all" || stage === "ui" || stage === "compose") {
    const frames = plan();
    log(`plan: ${T.shots.length} shots, ${frames.length} frames (${(frames.length / FPS).toFixed(1)} s)`);
    const ui = await renderUi(frames);
    if (stage !== "ui") { await compose(frames, ui); if (fs.existsSync(path.join(WORK, "narration.json"))) sheets(); }
  }
}
