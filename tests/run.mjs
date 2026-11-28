#!/usr/bin/env node
// Headless tests of the sgpu runtime. Every run uses the Khronos validation layer and fails on any validation error.
//
//   node tests/run.mjs                 all tests (examples, API test, Ringgate acceptance)
//   node tests/run.mjs classic api     only the named tests
//   node tests/run.mjs --no-ringgate   skip the Ringgate acceptance test
//   node tests/run.mjs --shaders-root <dir with Assets/shadertoy/ringgate.json>
//
// Screenshots go to tests/out/*.png. Ringgate is referenced in place (its assets are not copied): by default
// ../shaders/Assets next to this repository (C:/.../workspace/shaders/Assets).
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", "sgpu-player.exe");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
const VVL = path.join(TOOLCHAIN, "vvl");
const ZIG = path.join(TOOLCHAIN, "zig", "zig.exe");

const argv = process.argv.slice(2);
const flag = f => argv.includes(f);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const only = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--") && argv[i - 1] !== "--no-ringgate"));
const shadersRoot = opt("--shaders-root", path.resolve(NATIVE, "..", "shaders"));
const ASSETS = path.join(shadersRoot, "Assets");

fs.mkdirSync(OUT, { recursive: true });
const env = { ...process.env, VK_ADD_LAYER_PATH: VVL, SGPU_TOOL_DIR: TOOLCHAIN };

// ------------------------------------------------------------------ PNG (8-bit RGB/RGBA, non-interlaced)
function readPng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, width = 0, height = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), name = buf.toString("latin1", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12]) throw new Error("unsupported PNG"); }
    if (name === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!bpp) throw new Error("unsupported PNG colour type " + type);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp, out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[x] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 3; k++) out[(y * width + x) * 4 + k] = line[x * bpp + k];
      out[(y * width + x) * 4 + 3] = bpp === 4 ? line[x * bpp + 3] : 255;
    }
    prev = line;
  }
  // px(x, y) with y counted from the BOTTOM (Shadertoy's convention)
  const px = (x, y) => { const o = ((height - 1 - y) * width + x) * 4; return [out[o], out[o + 1], out[o + 2]]; };
  return { width, height, data: out, px };
}

// DLL names a PE file imports
function peImports(file) {
  const b = fs.readFileSync(file), pe = b.readUInt32LE(0x3c), nsec = b.readUInt16LE(pe + 6), optsz = b.readUInt16LE(pe + 20);
  const opt = pe + 24, impRva = b.readUInt32LE(opt + 112 + 8), secs = [];
  for (let i = 0; i < nsec; i++) { const s = opt + optsz + i * 40; secs.push({ va: b.readUInt32LE(s + 12), size: b.readUInt32LE(s + 8), raw: b.readUInt32LE(s + 20) }); }
  const off = rva => { const s = secs.find(s => rva >= s.va && rva < s.va + Math.max(s.size, 1)); return rva - s.va + s.raw; };
  const names = [];
  for (let d = off(impRva); ; d += 20) { const n = b.readUInt32LE(d + 12); if (!n) break; let o = off(n), e = o; while (b[e]) e++; names.push(b.toString("latin1", o, e)); }
  return names;
}

// minimal PNG writer (RGBA8) for generated test inputs
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function writePng(file, w, h, rgba) {
  const chunk = (name, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const nd = Buffer.concat([Buffer.from(name, "latin1"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(nd)); return Buffer.concat([len, nd, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w * 4; x++) raw[y * (w * 4 + 1) + 1 + x] = rgba[(y * w) * 4 + x]; }
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

function stats(img, pred = () => true) {
  let n = 0, sum = [0, 0, 0], lum = 0, lum2 = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (!pred(x, y)) continue;
    const [r, g, b] = img.px(x, y);
    sum[0] += r; sum[1] += g; sum[2] += b;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lum += l; lum2 += l * l; n++;
  }
  const mean = sum.map(s => s / Math.max(n, 1)), m = lum / Math.max(n, 1);
  return { mean, lum: m, std: Math.sqrt(Math.max(lum2 / Math.max(n, 1) - m * m, 0)) };
}

// ------------------------------------------------------------------ runner
function player(args, timeoutMs = 600000) {
  const t0 = Date.now();
  const r = spawnSync(PLAYER, args, { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true });
  const output = (r.stdout || "") + (r.stderr || "");
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  return { code: r.status, output, result: m ? JSON.parse(m[1]) : null, ms: Date.now() - t0 };
}

const results = [];
function check(test, name, cond, detail) {
  results.push({ test, name, ok: !!cond, detail });
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function runExample(name, extra, frames, w, h) {
  const shot = path.join(OUT, `${name}.png`);
  try { fs.unlinkSync(shot); } catch { }
  const r = player([path.join(NATIVE, "examples", name), "--headless", "--validation", "--frames", String(frames),
    "--width", String(w), "--height", String(h), "--screenshot", shot, ...extra]);
  check(name, "player exits 0", r.code === 0, `exit ${r.code}, ${r.ms} ms`);
  check(name, "validation clean", r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
  if (r.code !== 0) console.log(r.output);
  return { r, img: fs.existsSync(shot) ? readPng(shot) : null, shot };
}

// async player run (for tests that need two processes at once)
function playerAsync(args, timeoutMs = 120000, extraEnv) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(PLAYER, args, { env: extraEnv ? { ...env, ...extraEnv } : env, windowsHide: true });
    let output = "";
    p.stdout.on("data", d => output += d);
    p.stderr.on("data", d => output += d);
    const timer = setTimeout(() => p.kill(), timeoutMs);
    p.on("close", code => {
      clearTimeout(timer);
      const m = /SGPU_RESULT (\{.*\})/.exec(output);
      resolve({ code, output, result: m ? JSON.parse(m[1]) : null, ms: Date.now() - t0 });
    });
  });
}

// centroid of the pixels of exactly one colour, y from the bottom
function centroid(img, rgb) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const p = img.px(x, y);
    if (p[0] === rgb[0] && p[1] === rgb[1] && p[2] === rgb[2]) { sx += x; sy += y; n++; }
  }
  return n ? { x: sx / n, y: sy / n, n } : null;
}

// builds tests/<name>.c against sgpu.lib and reports its PASS/FAIL lines
function runCTest(test, name, extraArgs) {
  const exe = path.join(NATIVE, "build", name + ".exe");
  const c = spawnSync(ZIG, ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O1", "-Wall", "-I", path.join(NATIVE, "include"),
    "-o", exe, path.join(HERE, name + ".c"), path.join(NATIVE, "build", "sgpu.lib")], { encoding: "utf8" });
  check(test, name + " builds", c.status === 0, (c.stderr || "").trim().slice(0, 400));
  if (c.status !== 0) return;
  const scratch = path.join(OUT, name + "_project");
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(scratch, { recursive: true });
  const r = spawnSync(exe, [scratch, ...extraArgs], { env, encoding: "utf8", cwd: path.join(NATIVE, "build"), timeout: 300000 });
  for (const line of (r.stdout || "").split(/\r?\n/)) {
    const m = /^(PASS|FAIL) (\S+)(?:: (.*))?$/.exec(line);
    if (m) check(test, m[2], m[1] === "PASS", m[3]);
  }
  check(test, name + " exits 0", r.status === 0, "exit " + r.status);
  if (r.status !== 0) console.log(r.stdout, r.stderr);
}

// copy of examples/pushover (without editor/cache folders) with an extra frame-rate probe pass; returns its folder
function pushoverCopy(name, probeFile, edit) {
  let dir = path.join(OUT, name);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { dir = path.join(OUT, name + "_" + process.pid); }
  fs.cpSync(path.join(NATIVE, "examples", "pushover"), dir, { recursive: true, filter: src => !/[\\/]\.(sbox|sgpu)([\\/]|$)/.test(src) });
  fs.copyFileSync(path.join(HERE, probeFile), path.join(dir, "probe.glsl"));
  const pj = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8"));
  pj.renderpass.splice(pj.renderpass.length - 1, 0, { type: "compute", name: "Probe", file: "probe.glsl", sgpu: { rate: "frame", dispatch: [1, 1, 1], local: [1, 1, 1] } });
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(pj, null, 2));
  if (edit) edit(dir);
  return dir;
}

// "shader log: 8 <slot> 0 (x, y, z, frame)" lines → { slot: [[x, y, z, frame], ...] }
function playerTracks(output) {
  const tracks = {};
  const re = /shader log: 8 (\d+) 0 \(([^)]*)\)/g;
  let m;
  while ((m = re.exec(output))) (tracks[m[1]] ??= []).push(m[2].split(",").map(Number));
  return tracks;
}

// snap-backs of a trajectory: steps that go backwards along the overall direction of travel by more than eps
function snapBacks(track, eps) {
  if (!track || track.length < 2) return { count: -1, worst: 0, dist: 0 };
  const a = track[0], b = track[track.length - 1];
  const d = [b[0] - a[0], b[1] - a[1]], len = Math.hypot(d[0], d[1]) || 1;
  let count = 0, worst = 0, prev = 0;
  for (const p of track) {
    const prog = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len;
    if (prog < prev - eps) { count++; worst = Math.max(worst, prev - prog); }
    prev = Math.max(prev, prog);
  }
  return { count, worst, dist: len };
}

async function pushoverPair(dir, hostInput, clientInput, shots, extraEnv) {
  const port = String(27100 + Math.floor(Math.random() * 800));
  const common = ["--headless", "--validation", "--width", "320", "--height", "180", "--cache", path.join(OUT, "cache")];
  const host = playerAsync([dir, ...common, "--frames", "540", "--host", port, "--name", "host", "--input", hostInput, ...(shots ? ["--screenshot", shots[0]] : [])], 180000, extraEnv);
  await new Promise(r => setTimeout(r, 700));
  const client = playerAsync([dir, ...common, "--frames", "420", "--join", "127.0.0.1:" + port, "--name", "client", "--input", clientInput, ...(shots ? ["--screenshot", shots[1]] : [])], 180000, extraEnv);
  return Promise.all([host, client]);
}

// "shader log: <tag> <slot> 0 (a, b, c, d)" lines → the last values per slot
function lastLogs(output, tag) {
  const last = {};
  const re = new RegExp(`shader log: ${tag} (\\d+) 0 \\(([^)]*)\\)`, "g");
  let m;
  while ((m = re.exec(output))) last[m[1]] = m[2].split(",").map(Number);
  return last;
}

const tests = {
  features() {
    // examples/features (GLSL equivalent of the GPU# Player sketch): the hazard's [Message] Damage drains shield then
    // health; the local player's [Draw(AfterLighting)] DamageScreen reddens the edges; the skinned bodies are drawn by
    // the [Draw(Body)] hooks; F throws a flashbang ([Rpc(Owner)] into [Local] fields) that whitens the screen.
    const { r, img } = runExample("features", ["--input", "30:87:DOWN;50:87:UP"], 148, 480, 270);
    if (!img) return;
    const edge = img.px(4, 4), mid = img.px(240, 100);
    check("features", "damage vignette reddens the edges (local player only)", edge[0] > edge[1] + 30 && edge[0] > edge[2] + 20, `edge ${edge.slice(0, 3)}, middle ${mid.slice(0, 3)}`);
    const flash = runExample("features", ["--input", "30:87:DOWN;50:87:UP;140:70:DOWN;144:70:UP"], 150, 480, 270);
    if (!flash.img) return;
    const f = flash.img.px(240, 135);
    check("features", "flashbang RPC whitens the owner's screen", f[0] > 200 && f[1] > 200 && f[2] > 200, `centre ${f.slice(0, 3)}`);
    void r;
  },
  resize() {
    // A window resized mid-run (maximise, restore, drag, minimise), as --resize-at: tests/resize_project has two ray
    // traced components, so OnRenderPixel accumulates per pixel in a buffer sized to the view (comp_module.c
    // render_prepare_lit). At an odd size the last row / column of 2x2 quads has helper invocations outside the view;
    // their loads must stay inside that buffer, or the GPU faults (device lost: a window maximised to 3024 x 1759).
    // 2048 x 1153 ends the buffer exactly on a 64 KB page, so any overrun faults.
    const dir = path.join(HERE, "resize_project");
    const shot = path.join(OUT, "resize.png");
    try { fs.unlinkSync(shot); } catch { }
    const steps = [[5, "2048x1153"], [10, "1301x741"], [15, "0x0"], [20, "3024x1759"], [25, "641x361"]];
    const r = player([dir, "--headless", "--validation", "--frames", "32", "--width", "640", "--height", "360", "--screenshot", shot,
      ...steps.flatMap(([f, s]) => ["--resize-at", String(f), s])]);
    check("resize", "player exits 0 (no device lost)", r.code === 0, `exit ${r.code}, ${r.ms} ms`);
    check("resize", "validation clean", r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
    check("resize", "every frame rendered except the 5 minimised ones", r.result && r.result.frames === 27, r.result ? r.result.frames : "no result");
    if (r.code !== 0) console.log(r.output.slice(-2000));
    const img = fs.existsSync(shot) ? readPng(shot) : null;
    check("resize", "screenshot at the last size (641 x 361)", img && img.width === 641 && img.height === 361, img ? `${img.width} x ${img.height}` : "none");
    if (!img) return;
    const red = img.px(243, 180), blue = img.px(398, 180);
    check("resize", "both traced balls drawn after the resizes", red[0] > red[2] + 60 && blue[2] > blue[0] + 60, `red ${red}, blue ${blue}`);
  },
  async rpc() {
    // tests/rpc_project: two Gamer instances (Slot 0 and 1). The owner of each presses F once; the machine controlling the
    // sender calls Flash (To = Owner) on every Gamer, Ping (All), Report (Host) and Shout (Others) on its own. Receivers
    // count in [Local] fields, which differ per machine (never replicated, never overwritten by the 20 Hz snapshots).
    const dir = path.join(HERE, "rpc_project");
    const common = ["--headless", "--validation", "--width", "160", "--height", "90", "--cache", path.join(OUT, "cache")];
    const off = player([dir, ...common, "--frames", "90", "--input", "30:70:DOWN;40:70:UP"]);
    check("rpc", "offline exits 0, validation clean", off.code === 0 && off.result && off.result.validation_errors === 0, "exit " + off.code);
    const o9 = lastLogs(off.output, 9);
    check("rpc", "offline: Owner/All/Host delivered locally, Others nowhere", JSON.stringify(o9["0"]) === "[1,1,1,0]" && JSON.stringify(o9["1"]) === "[1,0,0,0]",
      JSON.stringify(o9));
    const port = String(27100 + Math.floor(Math.random() * 800));
    const host = playerAsync([dir, ...common, "--frames", "540", "--host", port, "--name", "host", "--input", "300:70:DOWN;310:70:UP"], 180000);
    await new Promise(r => setTimeout(r, 700));
    const client = playerAsync([dir, ...common, "--frames", "420", "--join", "127.0.0.1:" + port, "--name", "client", "--input", "150:70:DOWN;160:70:UP"], 180000);
    const [h, c] = await Promise.all([host, client]);
    for (const [who, r] of [["host", h], ["client", c]]) {
      check("rpc", who + " exits 0, validation clean", r.code === 0 && r.result && r.result.validation_errors === 0, "exit " + r.code + (r.result ? ", " + r.result.validation_errors + " validation errors" : ""));
      if (r.code !== 0) console.log(r.output.slice(-2000));
    }
    const h9 = lastLogs(h.output, 9), c9 = lastLogs(c.output, 9), h10 = lastLogs(h.output, 10), c10 = lastLogs(c.output, 10);
    // [Flashes, Pings, HostPings, Shouts] per Gamer slot, on each machine
    check("rpc", "host: Flash to its own Gamer from both presses, Ping/Report/Shout of the client's press arrive",
      JSON.stringify(h9["0"]) === "[2,1,1,0]" && JSON.stringify(h9["1"]) === "[0,1,1,1]", JSON.stringify(h9));
    check("rpc", "client: Flash to its own Gamer from both presses, host's Ping/Shout arrive, Report stays on the host",
      JSON.stringify(c9["0"]) === "[0,1,0,1]" && JSON.stringify(c9["1"]) === "[2,1,0,0]", JSON.stringify(c9));
    check("rpc", "arguments travel (Flash from = sender slot: 0 + 1 on each owner)", h10["0"] && h10["0"][0] === 1 && c10["1"] && c10["1"][0] === 1,
      "host " + JSON.stringify(h10["0"]) + " client " + JSON.stringify(c10["1"]));
    check("rpc", "replicated [State] still replicates (Presses)", c10["0"] && c10["0"][1] === 1 && h10["1"] && h10["1"][1] === 1 && c10["0"][3] === 1,
      "client sees P0 " + JSON.stringify(c10["0"]) + ", host sees P1 " + JSON.stringify(h10["1"]));
  },
  async predict() {
    // Pushover with PushoverPlayer's movement/view fields [Predicted] (owner = Slot), 60 ms simulated latency each way:
    // the client walks its own player backwards (away from the crate pile, whose physics differs between machines)
    // while 20 Hz snapshots arrive; its own trajectory must not jump back. The host walks too; the client must see the
    // host's player where the host has it (host-authoritative for non-owned instances). A control copy without
    // [Predicted] must rubber-band on the same path, so the check really measures the feature.
    const lag = { SGPU_NET_SIM_LATENCY_MS: "60" };
    const hostIn = "150:87:DOWN;270:87:UP", clientIn = "100:83:DOWN;160:83:UP";
    const dir = pushoverCopy("pushover_predict", "pushover_players_probe.glsl");
    const control = pushoverCopy("pushover_nopredict", "pushover_players_probe.glsl", d => {
      const f = path.join(d, "Code", "PushoverPlayer.glsl");
      fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/\[State, Predicted(\([^)]*\))?\]/g, "[State]"));
    });
    const [h, c] = await pushoverPair(dir, hostIn, clientIn, [path.join(OUT, "predict_host.png"), path.join(OUT, "predict_client.png")], lag);
    const [, cc] = await pushoverPair(control, hostIn, clientIn, null, lag);
    for (const [who, r] of [["host", h], ["client", c]]) {
      check("predict", who + " exits 0, validation clean", r.code === 0 && r.result && r.result.validation_errors === 0, "exit " + r.code + (r.result ? ", " + r.result.validation_errors + " validation errors" : ""));
      if (r.code !== 0) console.log(r.output.slice(-2000));
    }
    const ht = playerTracks(h.output), ct = playerTracks(c.output);
    // the client's own player (slot 1) while it walks: client frames 100..200
    const own = (ct["1"] || []).filter(p => p[3] >= 100 && p[3] <= 200);
    const sb = snapBacks(own, 0.5);
    check("predict", "client's own player walked", sb.dist > 100, sb.dist.toFixed(1) + " in");
    check("predict", "client's own player never snaps back while snapshots arrive", sb.count === 0, sb.count + " backward steps, worst " + sb.worst.toFixed(1) + " in");
    const sbc = snapBacks((playerTracks(cc.output)["1"] || []).filter(p => p[3] >= 100 && p[3] <= 200), 0.5);
    check("predict", "control without [Predicted] does rubber-band on the same path", sbc.count > 0 && sbc.worst > 5, sbc.count + " backward steps, worst " + sbc.worst.toFixed(1) + " in");
    const hl = (ht["0"] || []).at(-1), cl = (ct["0"] || []).at(-1), h0 = (ht["0"] || [])[0];
    check("predict", "host's player moved (host)", hl && h0 && Math.hypot(hl[0] - h0[0], hl[1] - h0[1]) > 100, hl && h0 ? Math.hypot(hl[0] - h0[0], hl[1] - h0[1]).toFixed(1) + " in" : "no log");
    check("predict", "client sees the host's player where the host has it", hl && cl && Math.hypot(hl[0] - cl[0], hl[1] - cl[1]) < 2, hl && cl ? "host (" + hl.slice(0, 2).map(v => v.toFixed(1)) + ") client (" + cl.slice(0, 2).map(v => v.toFixed(1)) + ")" : "no log");
    const h1 = (ht["1"] || []).at(-1), c1 = (ct["1"] || []).at(-1);
    check("predict", "host and client agree on the client's player at rest", h1 && c1 && Math.hypot(h1[0] - c1[0], h1[1] - c1[1]) < 24, h1 && c1 ? "host (" + h1.slice(0, 2).map(v => v.toFixed(1)) + ") client (" + c1.slice(0, 2).map(v => v.toFixed(1)) + ")" : "no log");
  },
  abi() {
    // every struct-taking export honours the caller's size (older headers), arrays use the caller's stride, size 0 fails
    runCTest("abi", "abi_test", [TOOLCHAIN]);
  },
  async netphysics() {
    // Pushover (GPU components) over the network with "replicate": ["components", "physics"]: the host walks forward and fires the force gun
    // into the crates, the client only watches. A probe pass (tests/pushover_probe.glsl) added to a copy of the game
    // logs the crates' summed position and their largest distance from home every frame on both sides.
    // a fresh copy (without editor/cache folders, which other processes may hold open)
    let dir = path.join(OUT, "pushover_net");
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { dir = path.join(OUT, "pushover_net_" + process.pid); }
    fs.cpSync(path.join(NATIVE, "examples", "pushover"), dir, { recursive: true, filter: src => !/[\\/]\.(sbox|sgpu)([\\/]|$)/.test(src) });
    fs.copyFileSync(path.join(HERE, "pushover_probe.glsl"), path.join(dir, "probe.glsl"));
    const pj = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8"));
    pj.renderpass.splice(pj.renderpass.length - 1, 0, { type: "compute", name: "Probe", file: "probe.glsl", sgpu: { rate: "frame", dispatch: [1, 1, 1], local: [1, 1, 1] } });
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(pj, null, 2));
    const script = ["30:87:1", "400:87:0"];
    for (let f = 200; f <= 380; f += 30) script.push(f + ":1000:1", (f + 1) + ":1000:0");
    const port = String(27100 + Math.floor(Math.random() * 800));
    const common = ["--headless", "--validation", "--width", "480", "--height", "270", "--cache", path.join(OUT, "cache")];
    const hostShot = path.join(OUT, "netphys_host.png"), clientShot = path.join(OUT, "netphys_client.png");
    const host = playerAsync([dir, ...common, "--frames", "660", "--host", port, "--name", "host", "--input", script.join(";"), "--screenshot", hostShot], 180000);
    await new Promise(r => setTimeout(r, 700));
    const client = playerAsync([dir, ...common, "--frames", "540", "--join", "127.0.0.1:" + port, "--name", "client", "--screenshot", clientShot], 180000);
    const [h, c] = await Promise.all([host, client]);
    for (const [who, r] of [["host", h], ["client", c]]) {
      check("netphysics", who + " exits 0, validation clean", r.code === 0 && r.result && r.result.validation_errors === 0, "exit " + r.code + (r.result ? ", " + r.result.validation_errors + " validation errors" : ""));
      if (r.code !== 0) console.log(r.output.slice(-2000));
    }
    const last = out => { let m, v = null; const re = /shader log: 7 (\d+) 0 \(([^)]*)\)/g; while ((m = re.exec(out))) v = { n: +m[1], v: m[2].split(",").map(Number) }; return v; };
    const hp = last(h.output), cp = last(c.output);
    if (!hp || !cp) return check("netphysics", "probe logs", false);
    const fmt = p => p.n + " crates, sum (" + p.v.slice(0, 3).map(x => x.toFixed(2)).join(", ") + "), max moved " + p.v[3].toFixed(2) + " m";
    check("netphysics", "host pushed crates", hp.v[3] > 0.5, fmt(hp));
    check("netphysics", "client sees the pushed crates (physics replicated)", cp.v[3] > 0.5, fmt(cp));
    // without physics replication the client still drifts ~0.4 m (the host avatar arrives through sg_state) and its
    // sums differ by > 1 m: require the sums within 0.25 m and the largest displacement within 5 cm of the host
    const dsum = Math.max(...[0, 1, 2].map(i => Math.abs(hp.v[i] - cp.v[i])));
    check("netphysics", "crate positions agree after snapshots", hp.n === cp.n && dsum < 0.25 && Math.abs(hp.v[3] - cp.v[3]) < 0.05, "host " + fmt(hp) + " / client " + fmt(cp));
  },
  input() {
    // Mouse motion and key presses must reach tick passes exactly once per tick whatever the frame/tick ratio
    // (dt not a multiple of the tick): sums over all ticks (and over all frames) must equal the scripted input.
    const dir = path.join(OUT, "input_project");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({
      info: { name: "Input ticks" },
      sgpu: { tickRate: 60, state: { bytes: 256 } },
      renderpass: [
        { type: "compute", name: "TickSums", sgpu: { rate: "tick", dispatch: [1, 1, 1], local: [1, 1, 1] }, code: [
          "void mainCompute(uvec3 id) {",
          "  sgSetV2(0, sgStateV2(0) + sgInput(0).mouseDelta);",
          "  sgSetV2(2, sgStateV2(2) + iMouseDelta);",
          "  sgSetF(4, sgStateF(4) + sgPlayerKeyPressed(0, 32));",
          "  sgSetF(5, sgStateF(5) + sgKeyPressed(32));",
          "  sgSetI(6, sgStateI(6) + 1);",
          "}"].join("\n") },
        { type: "compute", name: "FrameSums", sgpu: { dispatch: [1, 1, 1], local: [1, 1, 1] }, code: [
          "void mainCompute(uvec3 id) {",
          "  sgSetV2(8, sgStateV2(8) + sgInput(0).mouseDelta);",
          "  sgSetV2(10, sgStateV2(10) + iMouseDelta);",
          "  sgSetF(12, sgStateF(12) + sgPlayerKeyPressed(0, 32));",
          "  sgSetF(13, sgStateF(13) + sgKeyPressed(32));",
          "  sgLog(0u, uint(sgStateI(6)), sgStateV4(0));",
          "  sgLog(1u, 0u, vec4(sgStateF(4), sgStateF(5), sgStateF(12), sgStateF(13)));",
          "  sgLog(2u, 0u, sgStateV4(8));",
          "}"].join("\n") },
        { type: "image", code: "void mainImage(out vec4 c, in vec2 f) { c = vec4(0.0, 0.0, 0.0, 1.0); }" },
      ],
    }, null, 2));
    // motion (3, -2) raw (y down) on frames 3..40, Space pressed on frames 5 and 20
    const script = [];
    for (let f = 3; f <= 40; f++) script.push(f + ":m:3:-2");
    script.push("5:32:1", "6:32:0", "20:32:1", "22:32:0");
    for (const [label, dt, frames] of [["144 fps (0.42 ticks/frame)", 1 / 144, 100], ["24 fps (2.5 ticks/frame)", 1 / 24, 50]]) {
      const r = player([dir, "--headless", "--validation", "--frames", String(frames), "--width", "64", "--height", "64",
        "--dt", String(dt), "--input", script.join(";")]);
      check("input", label + ": player exits 0, validation clean", r.code === 0 && r.result && r.result.validation_errors === 0, "exit " + r.code);
      const last = a => { let m, v = null; const re = new RegExp("shader log: " + a + " (\\d+) 0 \\(([^)]*)\\)", "g"); while ((m = re.exec(r.output))) v = { b: +m[1], v: m[2].split(",").map(Number) }; return v; };
      const t = last(0), k = last(1), fr = last(2);
      if (!t || !k || !fr) { check("input", label + ": sums logged", false, r.output.slice(-400)); continue; }
      check("input", label + ": ticks ran", t.b > 0, t.b + " ticks");
      check("input", label + ": tick passes saw the motion exactly once (sg_players)", near(t.v[0], 114, 1e-3) && near(t.v[1], 76, 1e-3), t.v.slice(0, 2));
      check("input", label + ": tick passes saw the motion exactly once (iMouseDelta)", near(t.v[2], 114, 1e-3) && near(t.v[3], 76, 1e-3), t.v.slice(2, 4));
      check("input", label + ": tick passes saw 2 presses (sg_players, keyboard)", k.v[0] === 2 && k.v[1] === 2, k.v.slice(0, 2));
      check("input", label + ": frame passes saw 2 presses (sg_players, keyboard)", k.v[2] === 2 && k.v[3] === 2, k.v.slice(2, 4));
      check("input", label + ": frame passes saw the motion once (sg_players, iMouseDelta)", fr.v.every((v, i) => near(v, i % 2 ? 76 : 114, 1e-3)), fr.v);
    }
  },
  channels() {
    // generated project: a 6-face cubemap (Shadertoy naming: sky.png, sky_1.png .. sky_5.png) and a "state" channel
    const dir = path.join(OUT, "channels_project");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const faces = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255]];   // +X -X +Y -Y +Z -Z
    faces.forEach((c, f) => { const px = Buffer.alloc(8 * 8 * 4); for (let i = 0; i < 64; i++) px.set([...c, 255], i * 4); writePng(path.join(dir, f ? `sky_${f}.png` : "sky.png"), 8, 8, px); });
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({
      info: { name: "Channels" },
      sgpu: { state: { bytes: 64 } },
      renderpass: [
        { type: "compute", name: "Fill", code: "void mainCompute(uvec3 id) { sgSetV4(0, vec4(0.25, 0.5, 0.75, 1.0)); }", sgpu: { dispatch: [1, 1, 1], local: [1, 1, 1] } },
        { type: "image", code: [
          "void mainImage(out vec4 c, in vec2 f) {",
          "  int s = int(f.x / (iResolution.x / 7.0));",
          "  vec3 d[6] = vec3[6](vec3(1,0,0), vec3(-1,0,0), vec3(0,1,0), vec3(0,-1,0), vec3(0,0,1), vec3(0,0,-1));",
          "  c = s < 6 ? vec4(texture(iChannel0, d[s]).rgb, 1.0) : vec4(texelFetch(iChannel1, ivec2(0, 0), 0).rgb, 1.0);",
          "}"].join("\n"),
          inputs: [{ channel: 0, type: "cubemap", src: "sky.png", sampler: { filter: "linear", wrap: "clamp", vflip: "false" } },
                   { channel: 1, type: "state", sampler: { filter: "nearest", wrap: "clamp", vflip: "false" } }] },
      ],
    }, null, 2));
    const shot = path.join(OUT, "channels.png");
    const r = player([dir, "--headless", "--validation", "--frames", "3", "--width", "140", "--height", "20", "--screenshot", shot]);
    check("channels", "player exits 0", r.code === 0, "exit " + r.code);
    check("channels", "validation clean", r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
    if (r.code !== 0) { console.log(r.output); return; }
    const img = readPng(shot);
    const names = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"];
    faces.forEach((c, f) => { const p = img.px(f * 20 + 10, 10); check("channels", "cubemap face " + names[f], p.every((v, i) => near(v, c[i], 1)), p); });
    const st = img.px(130, 10);
    check("channels", "state channel = sg_state words as RGBA32F texels", near(st[0], 64, 1) && near(st[1], 128, 1) && near(st[2], 191, 1), st);
  },
  backlog() {
    // sgpu.tickBacklog: a frame that falls more than N ticks behind runs one tick and drops the rest (no catch-up
    // spiral); 0 restores catching up to tickCatchup ticks per frame. 10 frames at --dt 0.2 = 12 ticks of time each.
    const dir = path.join(OUT, "backlog_project");
    const write = sgpu => {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ info: { name: "Backlog" }, sgpu: { tickRate: 60, state: { bytes: 64 }, ...sgpu },
        renderpass: [
          { type: "compute", name: "Ticks", sgpu: { rate: "tick", dispatch: [1, 1, 1], local: [1, 1, 1] }, code: "void mainCompute(uvec3 id) { sgSetI(0, sgStateI(0) + 1); }" },
          { type: "compute", name: "Report", sgpu: { dispatch: [1, 1, 1], local: [1, 1, 1] }, code: "void mainCompute(uvec3 id) { sgLog(5u, uint(sgStateI(0)), vec4(0.0)); }" },
          { type: "image", code: "void mainImage(out vec4 c, in vec2 f) { c = vec4(0.0, 0.0, 0.0, 1.0); }" },
        ] }, null, 2));
    };
    const ran = (sgpu, dt) => {
      write(sgpu);
      const r = player([dir, "--headless", "--validation", "--frames", "10", "--width", "32", "--height", "32", "--dt", String(dt)]);
      let m, last = -1;
      const re = /shader log: 5 (\d+) /g;
      while ((m = re.exec(r.output))) last = +m[1];
      return { r, ticks: r.result ? r.result.ticks : -1, gpuTicks: last };
    };
    const a = ran({}, 0.2);
    check("backlog", "default (tickBacklog 4): a frame 12 ticks behind runs one tick", a.r.code === 0 && a.ticks === 10 && a.gpuTicks === 10, `exit ${a.r.code}, ${a.ticks} ticks (GPU counted ${a.gpuTicks})`);
    check("backlog", "the drop is logged once", (a.r.output.match(/ticks behind: ran one, dropped the rest/g) || []).length === 1);
    const b = ran({ tickBacklog: 0 }, 0.2);
    check("backlog", "tickBacklog 0: catches up to tickCatchup (8) ticks per frame", b.r.code === 0 && b.ticks === 80, `exit ${b.r.code}, ${b.ticks} ticks`);
    const c = ran({}, 1 / 30);
    check("backlog", "2 ticks per frame (within the backlog) all run", c.r.code === 0 && c.ticks === 20 && !/dropped the rest/.test(c.r.output), `exit ${c.r.code}, ${c.ticks} ticks`);
    const d = ran({ tickBacklog: 12 }, 0.2);
    check("backlog", "tickBacklog 12: 12 ticks behind is within it (capped by tickCatchup 8)", d.r.code === 0 && d.ticks === 80, `exit ${d.r.code}, ${d.ticks} ticks`);
  },
  async coldcache() {
    // A cold shader cache, two players at once, passes with identical source compiled in parallel (one thread per
    // pass), and --tools given relative to the current directory: no "can't replace" from the temp-file renames, no
    // "could not start glslang", every pass ran, and the cache's tmp folder is left empty.
    const dir = path.join(OUT, "coldcache_project");
    const passes = [];
    for (let i = 0; i < 16; i++) {
      const k = i % 8;   // pairs of identical sources
      passes.push({ type: "compute", name: `P${i}`, sgpu: { dispatch: [1, 1, 1], local: [1, 1, 1] },
        code: `void mainCompute(uvec3 id) { atomicAdd(sg_state[${k}], 1u); }` });
    }
    passes.push({ type: "compute", name: "Report", sgpu: { dispatch: [1, 1, 1], local: [1, 1, 1] },
      code: "void mainCompute(uvec3 id) { sgLog(7u, sg_state[0] + sg_state[1] + sg_state[2] + sg_state[3] + sg_state[4] + sg_state[5] + sg_state[6] + sg_state[7], vec4(0.0)); }" });
    passes.push({ type: "image", code: "void mainImage(out vec4 c, in vec2 f) { c = vec4(0.0, 0.0, 0.0, 1.0); }" });
    for (let round = 0; round < 3; round++) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ info: { name: "Cold cache" }, sgpu: { state: { bytes: 64 } }, renderpass: passes }, null, 2));
      const run = () => new Promise(resolve => {
        const p = spawn(PLAYER, [path.relative(NATIVE, dir), "--headless", "--validation", "--frames", "2", "--width", "32", "--height", "32",
          "--tools", path.relative(NATIVE, TOOLCHAIN)], { cwd: NATIVE, env: { ...env, SGPU_TOOL_DIR: "" }, windowsHide: true });
        let output = "";
        p.stdout.on("data", d => output += d);
        p.stderr.on("data", d => output += d);
        p.on("close", code => resolve({ code, output }));
      });
      const rs = await Promise.all([run(), run()]);
      const label = `round ${round + 1}`;
      const bad = rs.map(r => r.output.split(/\r?\n/).filter(l => /can't replace|could not start|can't write|compile failed/.test(l))).flat();
      check("coldcache", `${label}: both players exit 0 without compile or cache errors`, rs.every(r => r.code === 0) && bad.length === 0,
        rs.map(r => r.code).join(",") + (bad.length ? " " + bad.slice(0, 2).join(" | ") : ""));
      const ran = rs.map(r => { const m = /shader log: 7 (\d+) /.exec(r.output); return m ? +m[1] : -1; });
      check("coldcache", `${label}: all 16 passes ran in both`, ran.every(n => n >= 16), ran.join(","));
      const tmp = path.join(dir, ".sgpu", "cache", "tmp");
      const left = fs.existsSync(tmp) ? fs.readdirSync(tmp) : [];
      check("coldcache", `${label}: no temp files left behind`, left.length === 0, left.slice(0, 3).join(" "));
    }
  },
  sound() {
    // Sound pass: blocks are rendered on the GPU and pushed to the audio stream (no device headless: nothing plays,
    // so the queue fills to the look-ahead and rendering stops there)
    const { r } = runExample("sound", [], 60, 320, 180);
    const frames = r.result ? r.result.sound_frames : 0;
    check("sound", "sound blocks rendered and streamed (>= 0.5 s queued)", frames >= 22050, frames + " frames");
    check("sound", "rendering stops at the look-ahead (not every frame)", frames <= 22050 + 3 * 4096, frames + " frames");
    check("sound", "GPU timestamps reported (gpu_ms > 0)", r.result && r.result.gpu_ms > 0, r.result && r.result.gpu_ms);
  },
  async net() {
    // two headless players in real time: the host holds W (its red dot goes up 30 px), the client holds D (its blue
    // dot goes right 30 px). The host must see the client's input; the client must see the host's replicated state.
    const port = String(27100 + Math.floor(Math.random() * 800));
    const project = path.join(NATIVE, "examples", "net-dots");
    const hostShot = path.join(OUT, "net_host.png"), clientShot = path.join(OUT, "net_client.png");
    for (const f of [hostShot, clientShot]) try { fs.unlinkSync(f); } catch { }
    const common = ["--headless", "--validation", "--width", "320", "--height", "180"];
    const host = playerAsync([project, ...common, "--frames", "420", "--host", port, "--name", "host", "--input", "150:87:1;210:87:0", "--screenshot", hostShot]);
    await new Promise(r => setTimeout(r, 700));
    const client = playerAsync([project, ...common, "--frames", "300", "--join", "127.0.0.1:" + port, "--name", "client", "--input", "60:68:1;120:68:0", "--screenshot", clientShot]);
    const [h, c] = await Promise.all([host, client]);
    for (const [who, r] of [["host", h], ["client", c]]) {
      check("net", who + " exits 0", r.code === 0, "exit " + r.code + ", " + r.ms + " ms");
      check("net", who + " validation clean", r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
      if (r.code !== 0) console.log(r.output);
    }
    check("net", "client joined (host saw player 1)", /player 1 \(client\) joined/.test(h.output));
    if (!fs.existsSync(hostShot) || !fs.existsSync(clientShot)) return check("net", "screenshots", false);
    const hi = readPng(hostShot), ci = readPng(clientShot);
    const red = [255, 0, 0], blue = [0, 0, 255];
    const hr = centroid(hi, red), hb = centroid(hi, blue), cr = centroid(ci, red), cb = centroid(ci, blue);
    const fmt = p => p ? "(" + p.x.toFixed(1) + ", " + p.y.toFixed(1) + ")" : "missing";
    // start positions (80, 90) and (160, 90); 60 ticks x 0.5 px
    // The host's own W hold is exact (its own ticks). The client's D hold lasts 60 client frames of wall-clock time,
    // which spans 60 +- a few host ticks depending on how the two real-time processes are scheduled: check that the
    // host applied it (moved right, not up/down) and that both sides agree exactly.
    check("net", "host moved its own dot (W)", hr && near(hr.x, 80, 2) && near(hr.y, 120, 3), fmt(hr));
    check("net", "host sees the client's input (player 1 moved right ~30 px)", hb && hb.x > 160 + 20 && hb.x < 160 + 45 && near(hb.y, 90, 2), fmt(hb));
    check("net", "client sees the host's replicated state (red moved up)", cr && hr && near(cr.x, hr.x, 1) && near(cr.y, hr.y, 1), fmt(cr) + " vs host " + fmt(hr));
    check("net", "client's own dot agrees with the host", cb && hb && near(cb.x, hb.x, 1) && near(cb.y, hb.y, 1), fmt(cb) + " vs host " + fmt(hb));
  },
  classic() {
    const { img } = runExample("classic", [], 10, 320, 180);
    if (!img) return check("classic", "screenshot", false);
    check("classic", "size", img.width === 320 && img.height === 180, `${img.width}x${img.height}`);
    const bl = img.px(4, 4), tr = img.px(315, 175);
    check("classic", "red marker bottom-left (fragCoord origin)", bl[0] === 255 && bl[1] === 0 && bl[2] === 0, bl);
    check("classic", "blue marker top-right", tr[0] === 0 && tr[1] === 0 && tr[2] === 255, tr);
    // Shadertoy's default: col = 0.5 + 0.5*cos(iTime + uv.xyx + vec3(0,2,4)) with iTime = 10/60
    const t = 10 / 60, uv = [100.5 / 320, 50.5 / 180];
    const want = [0.5 + 0.5 * Math.cos(t + uv[0]), 0.5 + 0.5 * Math.cos(t + uv[1] + 2), 0.5 + 0.5 * Math.cos(t + uv[0] + 4)].map(v => Math.round(v * 255));
    const got = img.px(100, 50);
    check("classic", "pixel matches the Shadertoy formula (UNORM, no sRGB)", got.every((v, i) => near(v, want[i], 2)), `got ${got} want ${want}`);
  },
  feedback() {
    const { img } = runExample("feedback", [], 30, 320, 180);
    if (!img) return check("feedback", "screenshot", false);
    const counter = img.px(3, 3), okBlock = img.px(12, 3);
    check("feedback", "Buffer A counted 30 frames through its own feedback", near(counter[0], 30, 1), counter);
    check("feedback", "counter == iFrame + 1 every frame", okBlock[1] === 255 && okBlock[0] === 0, okBlock);
    let lit = 0;
    for (let y = 10; y < 180; y++) for (let x = 0; x < 320; x++) { const p = img.px(x, y); if (p[0] + p[1] + p[2] > 150) lit++; }
    check("feedback", "trail drawn", lit > 400, `${lit} lit pixels`);
  },
  extension() {
    const { r, img } = runExample("extension", ["--input", "5:39:1;35:39:0;10:32:1;12:32:0"], 60, 320, 180);
    if (!img) return check("extension", "screenshot", false);
    check("extension", "60 ticks at 60 Hz over 60 frames", r.result && r.result.ticks === 60, r.result && r.result.ticks);
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const p = img.px(x, y); if (p[0] === 0 && p[1] === 255 && p[2] === 0) { sx += x; sy += y; n++; } }
    const cx = sx / Math.max(n, 1), cy = sy / Math.max(n, 1);
    check("extension", "dot moved right 30 ticks x 2 px (keyboard → compute → sg_state)", n > 50 && near(cx, 160 + 60, 2) && near(cy, 90, 2), `${n} px at (${cx.toFixed(1)}, ${cy.toFixed(1)})`);
    const a = img.px(3, 3), b = img.px(13, 3);
    check("extension", "sg_state tick counter == iTick", a.every(v => v === 255), a);
    check("extension", "fixed-size tick buffer counter == iTick", b.every(v => v === 255), b);
    check("extension", "Space → one user event (async readback)", r.result && r.result.user_events === 1, r.result && r.result.user_events);
    check("extension", "Space → one sound event", r.result && r.result.sound_events === 1, r.result && r.result.sound_events);
  },
  api() {
    const exe = path.join(NATIVE, "build", "api_test.exe");
    const c = spawnSync(ZIG, ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O1", "-Wall", "-I", path.join(NATIVE, "include"),
      "-o", exe, path.join(HERE, "api_test.c"), path.join(NATIVE, "build", "sgpu.lib")], { encoding: "utf8" });
    check("api", "api_test builds", c.status === 0, (c.stderr || "").trim().slice(0, 400));
    if (c.status !== 0) return;
    fs.copyFileSync(path.join(NATIVE, "build", "sgpu.dll"), path.join(NATIVE, "build", "sgpu.dll.test-copy"));
    const scratch = path.join(OUT, "api_project");
    fs.rmSync(scratch, { recursive: true, force: true });
    fs.mkdirSync(scratch, { recursive: true });
    const r = spawnSync(exe, [scratch, TOOLCHAIN], { env, encoding: "utf8", cwd: path.join(NATIVE, "build"), timeout: 300000 });
    fs.rmSync(path.join(NATIVE, "build", "sgpu.dll.test-copy"), { force: true });
    for (const line of (r.stdout || "").split(/\r?\n/)) {
      const m = /^(PASS|FAIL) (\S+)(?:: (.*))?$/.exec(line);
      if (m) check("api", m[2], m[1] === "PASS", m[3]);
    }
    check("api", "api_test exits 0", r.status === 0, `exit ${r.status}`);
    if (r.status !== 0) console.log(r.stdout, r.stderr);
  },
  shipped() {
    // a published game has no compilers: everything must come from the SPIR-V cache (filled by the classic test or
    // sg_compile_project), and a source change that was never compiled must fail with a clear message
    const src = path.join(NATIVE, "examples", "classic");
    const copy = path.join(OUT, "shipped_classic");
    fs.rmSync(copy, { recursive: true, force: true });
    fs.cpSync(src, copy, { recursive: true });
    const noTools = { ...env, SGPU_TOOL_DIR: path.join(OUT, "no-such-tool-dir") };
    const run = () => spawnSync(PLAYER, [copy, "--headless", "--validation", "--frames", "3", "--width", "64", "--height", "64"], { env: noTools, encoding: "utf8", windowsHide: true });
    let r = run();
    check("shipped", "runs from the SPIR-V cache without glslang", r.status === 0, `exit ${r.status}`);
    fs.appendFileSync(path.join(copy, "image.glsl"), "\n// changed after publishing\n");
    r = run();
    const out = (r.stdout || "") + (r.stderr || "");
    check("shipped", "uncompiled change fails clearly", r.status === 2 && /no precompiled SPIR-V/.test(out), out.split(/\r?\n/).find(l => /SPIR-V/.test(l)));
  },
  deps() {
    // shipped games: only system DLLs + the UCRT (vulkan-1.dll is loaded at runtime by volk); no .NET, no Source 2
    const allowed = /^(sgpu\.dll|kernel32\.dll|user32\.dll|gdi32\.dll|shell32\.dll|ws2_32\.dll|winmm\.dll|ole32\.dll|advapi32\.dll|api-ms-win-crt-[a-z0-9-]+\.dll)$/i;
    for (const f of ["sgpu-player.exe", "sgpu.dll"]) {
      const names = peImports(path.join(NATIVE, "build", f));
      const bad = names.filter(n => !allowed.test(n));
      check("deps", `${f} imports only system DLLs`, bad.length === 0, bad.length ? bad.join(", ") : names.join(", "));
    }
  },
  scene() {
    if (!fs.existsSync(path.join(NATIVE, "examples", "scene-basic"))) return check("scene", "examples/scene-basic exists", false);
    const { img } = runExample("scene-basic", [], 30, 640, 360);
    if (!img) return check("scene", "screenshot", false);
    const s = stats(img);
    check("scene", "scene rendered and presented (scene project without Image pass)", s.std > 10 && s.lum > 40, `luma ${s.lum.toFixed(1)} std ${s.std.toFixed(1)}`);
  },
  pushover() {
    const registered = fs.existsSync(path.join(NATIVE, "src", "physics")) &&
      fs.readdirSync(path.join(NATIVE, "src", "physics")).some(f => f.endsWith(".c") && /SG_MODULE_REGISTER/.test(fs.readFileSync(path.join(NATIVE, "src", "physics", f), "utf8")));
    if (!registered) { console.log("  skip (no physics module registered in src/physics yet)"); return; }
    const { img } = runExample("pushover", [], 120, 640, 360);
    if (img) { const s = stats(img); check("pushover", "frame rendered", s.std > 10, `luma ${s.lum.toFixed(1)} std ${s.std.toFixed(1)}`); }
  },
  ringgate() {
    const json = path.join(ASSETS, "shadertoy", "ringgate.json");
    if (!fs.existsSync(json)) return check("ringgate", "ringgate.json found", false, json);
    const shot = path.join(OUT, "ringgate.png");
    try { fs.unlinkSync(shot); } catch { }
    const r = player([json, "--assets-root", ASSETS, "--cache", path.join(OUT, "cache"), "--headless", "--validation",
      "--frames", "60", "--width", "960", "--height", "540", "--screenshot", shot]);
    const load = /loaded "Ringgate" \(3 passes\) in (\d+) ms/.exec(r.output);
    check("ringgate", "player exits 0", r.code === 0, `exit ${r.code}, ${r.ms} ms total, compile+load ${load ? load[1] : "?"} ms`);
    check("ringgate", "validation clean", r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
    if (r.code !== 0) { console.log(r.output); return; }
    const img = readPng(shot);
    const all = stats(img);
    const ground = stats(img, (x, y) => y < img.height * 0.2);
    const sky = stats(img, (x, y) => y > img.height * 0.85 && x < img.width * 0.4);
    check("ringgate", "a detailed frame (not flat)", all.std > 25 && all.lum > 30, `luma mean ${all.lum.toFixed(1)} std ${all.std.toFixed(1)}`);
    check("ringgate", "grass at the bottom (green dominant)", ground.mean[1] > ground.mean[0] && ground.mean[1] > ground.mean[2], ground.mean.map(v => v.toFixed(0)).join(","));
    check("ringgate", "sky/ring structure at the top is not black", sky.lum > 20, sky.lum.toFixed(1));
    // the "F  BOARD" prompt: light grey text over the grass, bottom middle
    let text = 0;
    for (let y = Math.floor(img.height * 0.15); y < img.height * 0.3; y++) for (let x = Math.floor(img.width * 0.4); x < img.width * 0.6; x++) {
      const p = img.px(x, y);
      if (p[0] > 190 && p[1] > 190 && p[2] > 180 && Math.abs(p[0] - p[2]) < 30) text++;
    }
    check("ringgate", "HUD prompt text drawn", text > 30, text + " text pixels");
  },
};

if (!fs.existsSync(PLAYER)) { console.error(`build first: node build.mjs (${PLAYER} missing)`); process.exit(1); }
const order = ["deps", "abi", "classic", "shipped", "feedback", "extension", "api", "input", "net", "netphysics", "predict", "rpc", "features", "resize", "sound", "channels", "backlog", "coldcache", "scene", "pushover", "ringgate"];
const selected = order.filter(t => (only.length ? only.includes(t) : true) && !(t === "ringgate" && flag("--no-ringgate")));
for (const t of selected) {
  console.log(`\n${t}`);
  try { await tests[t](); } catch (e) { check(t, "threw", false, e.stack); }
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map(f => `${f.test}/${f.name}`).join(", ")}` : ""}`);
console.log(`screenshots: ${OUT}`);
process.exit(failed.length ? 1 : 0);
