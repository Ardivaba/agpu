#!/usr/bin/env node
// GPU# (.gs) end-to-end tests: the compiler (tools/gsharp, gsc) through the components module and the player,
// with Vulkan validation on. Output in tests/gsharp/out/.
//
//   node tests/gsharp/run.mjs            all tests
//   node tests/gsharp/run.mjs citizen    only the named tests
//
// traced    examples/traced-sphere with TracedSphere.gs instead of .glsl: pixel-identical screenshot
// citizen   CitizenController.gs vs examples/citizen's CitizenController.glsl, scripted input: identical screenshot + state
// example   examples/gsharp: messages between components (pickups, hazard), inheritance, traced draws
// player    the Player.cs design sketch: mesh/screen/traced draws, [Message], [Rpc(Owner)], [Local]
// audio     OnAudio: Hum.gs vs Hum.glsl rendered to WAV, sample for sample
// sounds    Sound.Loop2D / Loop / Stop (voice slots): Looper.gs vs the onaudio Looper.glsl rendered to WAV
// interop   a [GlslBuiltins] helper class with [Include]: the include reaches its users, macros by name, ref/out args
// pushover  PushoverRound.gs + PushoverCrate.gs in Pushover (GLSL player, HUD pass reading them): identical state
// field     PhysicsStep.Body( i ): a force field over another body inside the solver; Scene.SetLight from the GPU
// clone     GameObject.Clone: run-time clones with CloneIndex / CloneTag / CloneSource, the original's state kept
// cube      examples/cube: a bouncy hole (Rpc) swallows and flings balls through the analytic walls, lasers, rooms; the laser dices Terry
// gibs      what the dicing is made of: SG_JOINT ids, JointPosition, CopyPose, Physics.SpawnBox, TwoSided draws, FrontFacing, Discard
// errors    GPU# rule, C# and glslang errors are reported at the .gs file and line
// shipped   no compilers: runs from the generated-GLSL + SPIR-V caches; an uncompiled .gs change fails clearly
// reload    hot reload: editing a .gs file while the game runs swaps the component in
// precompile CPU-only cold GPU# project compilation through the public API, with an explicit tool directory
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const ROOT = NATIVE;
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl"), SGPU_TOOL_DIR: TOOLCHAIN };
const only = process.argv.slice(2).filter(a => !a.startsWith("--"));

fs.mkdirSync(OUT, { recursive: true });

// ------------------------------------------------------------------ helpers
const results = [];
function check(test, name, cond, detail) {
  results.push({ test, name, ok: !!cond, detail });
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}

function player(dir, args, opts = {}) {
  const t0 = Date.now();
  const r = spawnSync(PLAYER, [dir, "--headless", ...args], { env: opts.env || env, encoding: "utf8", timeout: 600000, windowsHide: true });
  const output = (r.stdout || "") + (r.stderr || "");
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  return { code: r.status, output, result: m ? JSON.parse(m[1]) : null, ms: Date.now() - t0 };
}

function fresh(name, from) {
  const dir = path.join(OUT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  if (from) fs.cpSync(from, dir, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) && !s.includes(`${path.sep}.sbox`) });   // .sbox: an open editor locks it
  else fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readPng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, width = 0, height = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), name = buf.toString("latin1", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9]; }
    if (name === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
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
    for (let x = 0; x < width; x++) for (let k = 0; k < 3; k++) out[(y * width + x) * 4 + k] = line[x * bpp + k];
    prev = line;
  }
  return { width, height, data: out };
}

function imageDiff(a, b) {
  const A = readPng(a), B = readPng(b);
  if (A.width !== B.width || A.height !== B.height) return { max: 255, count: -1 };
  let max = 0, count = 0;
  for (let i = 0; i < A.data.length; i++) { const d = Math.abs(A.data[i] - B.data[i]); if (d) count++; if (d > max) max = d; }
  return { max, count };
}

const dump = file => JSON.parse(fs.readFileSync(file, "utf8"));
const instances = (d, type) => d.filter(x => x.type === type);

function runOk(test, r) {
  check(test, "player exits 0", r.code === 0, `exit ${r.code}, ${r.ms} ms`);
  check(test, "validation clean", r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
  const errors = r.output.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/validation_errors/.test(l));
  check(test, "no errors logged", errors.length === 0, errors[0]);
  if (r.code !== 0 || errors.length) console.log(r.output.slice(-3000));
}

// ------------------------------------------------------------------ tests
const tests = {
  precompile() {
    const r = spawnSync(path.join(TOOLCHAIN, "python", "python.exe"), [path.join(HERE, "precompile.py"), PLAYER],
      { encoding: "utf8", windowsHide: true, timeout: 180000, env: { ...env, SGPU_GSC: "", SGPU_TOOL_DIR: "" } });
    console.log((r.stdout || "") + (r.stderr || ""));
    check("precompile", "cold explicit-tool compilation and cache-only fallback pass without Vulkan", r.status === 0, `exit ${r.status}`);
  },

  build() {
    // the compiler: build/gsharp/gsc.exe (incremental dotnet build)
    const win = process.platform === "win32";
    const dotnetDir = path.join(ROOT, "sgpu", ".tools", "dotnet");
    const home = path.join(process.env.HOME || "", ".dotnet", "dotnet");
    const dotnet = fs.existsSync(path.join(dotnetDir, "dotnet.exe")) ? path.join(dotnetDir, "dotnet.exe") : !win && fs.existsSync(home) ? home : "dotnet";
    const project = [path.join(ROOT, "tools", "gsharp", "gsc", "gsc.csproj"), path.join(ROOT, "engine", "Tools", "GSharp", "gsc", "gsc.csproj")].find(p => fs.existsSync(p));
    const r = spawnSync(dotnet, ["build", project, "-c", "Release", "-nologo", "-v", "q", "-m:4"],
      { encoding: "utf8", env: fs.existsSync(dotnetDir) ? { ...process.env, DOTNET_ROOT: dotnetDir } : process.env, windowsHide: true });
    check("build", "gsc builds", r.status === 0, r.status === 0 ? undefined : (r.stdout + r.stderr).split(/\r?\n/).find(l => /error/.test(l)));
    check("build", "gsc exists", fs.existsSync(path.join(ROOT, "build", "gsharp", win ? "gsc.exe" : "gsc")));
  },

  traced() {
    const glsl = fresh("traced-glsl", path.join(NATIVE, "examples", "traced-sphere"));
    const gs = fresh("traced-gs", path.join(NATIVE, "examples", "traced-sphere"));
    fs.rmSync(path.join(gs, "Code", "TracedSphere.glsl"));
    fs.copyFileSync(path.join(HERE, "traced", "TracedSphere.gs"), path.join(gs, "Code", "TracedSphere.gs"));
    const args = ["--validation", "--frames", "30", "--width", "640", "--height", "360", "--tools", TOOLCHAIN];
    const a = player(glsl, [...args, "--screenshot", path.join(OUT, "traced-glsl.png")]);
    const b = player(gs, [...args, "--screenshot", path.join(OUT, "traced-gs.png")]);
    runOk("traced", b);
    check("traced", "two component types (TracedSphere.gs + the GLSL PaletteProbe reading it)", /components: 2 type\(s\)/.test(b.output));
    const d = imageDiff(path.join(OUT, "traced-glsl.png"), path.join(OUT, "traced-gs.png"));
    check("traced", "screenshot identical to the GLSL version", a.code === 0 && d.max === 0, `${d.count} channels differ, max ${d.max}`);
    check("traced", "generated GLSL cached next to the SPIR-V", fs.existsSync(path.join(gs, ".sgpu", "cache", "gsharp")));
  },

  citizen() {
    const fox = path.join(NATIVE, "examples", "skinning", "Fox.glb");
    const glsl = fresh("citizen-glsl", path.join(HERE, "citizen"));
    fs.rmSync(path.join(glsl, "CitizenController.gs"));
    fs.copyFileSync(path.join(NATIVE, "examples", "citizen", "Code", "CitizenController.glsl"), path.join(glsl, "Code", "CitizenController.glsl"));
    fs.copyFileSync(fox, path.join(glsl, "Fox.glb"));
    const gs = fresh("citizen-gs", path.join(HERE, "citizen"));
    fs.renameSync(path.join(gs, "CitizenController.gs"), path.join(gs, "Code", "CitizenController.gs"));
    fs.copyFileSync(fox, path.join(gs, "Fox.glb"));
    // walk, look around, run, jump, strafe into the wall, back up, ragdoll (R), first person (V)
    const input = "5:87:down;10:m:40:5;20:m:-25:10;60:16:down;90:32:down;92:32:up;120:65:down;150:16:up;160:87:up;170:m:80:0;" +
      "200:65:up;210:68:down;240:68:up;250:86:down;252:86:up;260:83:down;300:83:up;320:82:down;322:82:up";
    const args = ["--validation", "--frames", "400", "--dt", "0.0166666667", "--width", "640", "--height", "360", "--tools", TOOLCHAIN, "--input", input];
    const a = player(glsl, [...args, "--screenshot", path.join(OUT, "citizen-glsl.png"), "--dump-components", path.join(OUT, "citizen-glsl.json")]);
    const b = player(gs, [...args, "--screenshot", path.join(OUT, "citizen-gs.png"), "--dump-components", path.join(OUT, "citizen-gs.json")]);
    runOk("citizen", a);
    runOk("citizen", b);
    const d = imageDiff(path.join(OUT, "citizen-glsl.png"), path.join(OUT, "citizen-gs.png"));
    check("citizen", "screenshot identical to the GLSL version", d.max === 0, `${d.count} channels differ, max ${d.max}`);
    const A = instances(dump(path.join(OUT, "citizen-glsl.json")), "CitizenController")[0];
    const B = instances(dump(path.join(OUT, "citizen-gs.json")), "CitizenController")[0];
    const fields = Object.keys(A || {}).filter(k => k !== "type");
    const diff = fields.filter(k => JSON.stringify(A[k]) !== JSON.stringify(B?.[k]));
    check("citizen", `all ${fields.length} fields identical after 400 ticks`, A && B && diff.length === 0, diff.length ? diff.map(k => `${k}: ${JSON.stringify(A[k])} vs ${JSON.stringify(B?.[k])}`).join("; ") : undefined);
    check("citizen", "the citizen moved", A && Math.hypot(A.Feet[0], A.Feet[1]) > 50, A && JSON.stringify(A.Feet));
  },

  example() {
    const dir = fresh("example", path.join(NATIVE, "examples", "gsharp"));
    // walk forward, turn left onto health pack A, then right into the hazard and stop there
    const input = "5:87:down;10:m:-300:60;100:m:360:0;150:87:up";
    const r = player(dir, ["--validation", "--frames", "300", "--width", "640", "--height", "360", "--tools", TOOLCHAIN, "--input", input,
      "--screenshot", path.join(OUT, "example.png"), "--dump-components", path.join(OUT, "example.json")]);
    runOk("example", r);
    check("example", "8 component types", /components: 8 type\(s\)/.test(r.output), (/components: (\d+) type/.exec(r.output) || [])[1]);
    const d = dump(path.join(OUT, "example.json"));
    const packA = instances(d, "HealthPack").find(x => x.entity === 20);
    check("example", "Collector → HealthPack.Collect: pack A collected (message, polymorphic loop over Pickup)", packA && packA.Collected >= 1, packA && packA.Collected);
    const runner = instances(d, "Runner")[0];
    check("example", "Hazard → Runner.Damage: the runner was hurt", runner && runner.Health < 100, runner && runner.Health);
    const hazard = instances(d, "Hazard")[0];
    check("example", "Time.Delta in OnFixedUpdate is the tick", hazard && Math.abs(hazard.Phase - ((300 / 60 / 1.5) % 1)) < 0.02, hazard && hazard.Phase);
  },

  player() {
    const dir = fresh("player", path.join(HERE, "player"));
    fs.copyFileSync(path.join(NATIVE, "examples", "skinning", "Fox.glb"), path.join(dir, "Fox.glb"));
    fs.mkdirSync(path.join(dir, "textures"), { recursive: true });
    fs.copyFileSync(path.join(NATIVE, "examples", "gsharp", "textures", "noise_rgba.png"), path.join(dir, "textures", "skin_detail.png"));
    // walk, throw a flashbang (G = the project's "Flashbang" action), look around
    const r = player(dir, ["--validation", "--frames", "90", "--width", "640", "--height", "360", "--tools", TOOLCHAIN,
      "--input", "5:87:down;30:71:down;32:71:up;60:m:100:0", "--screenshot", path.join(OUT, "player.png"), "--dump-components", path.join(OUT, "player.json")]);
    runOk("player", r);
    const d = instances(dump(path.join(OUT, "player.json")), "Player");
    const me = d.find(x => x.Slot === 0), other = d.find(x => x.Slot === 1);
    check("player", "[Rpc(Owner)] Flashbang reached this player ([Local] FlashTime set)", me && me.FlashTime > 0, me && me.FlashTime);
    check("player", "... and the other player in range (its owner slot isn't connected: the host)", other && other.FlashTime > 0, other && other.FlashTime);
    check("player", "the player moved", me && me.Velocity[0] > 50, me && JSON.stringify(me.Velocity));
    // Move on an entity whose capsule is centred 0.9 m above the feet: the entity stays at the height it was sent to
    // (sgMoveEntitySbox used to add the body's centre offset on top of the one the kinematic target command adds)
    check("player", "Move keeps a centred body's entity at its feet height", me && other && Math.abs(me.PreviousPosition[2]) < 0.5 && Math.abs(other.PreviousPosition[2]) < 0.5,
      me && other && `${me.PreviousPosition[2]}, ${other.PreviousPosition[2]}`);
  },

  pushover() {
    // PushoverRound.gs (an exact port) and PushoverCrate.gs (scores through messages) in place of the GLSL ones, next
    // to the GLSL PushoverPlayer (given a [Message] AddScore) and the HUD pass that reads PushoverRound's accessors
    const glsl = fresh("pushover-glsl", path.join(NATIVE, "examples", "pushover"));
    const gs = fresh("pushover-gs", path.join(NATIVE, "examples", "pushover"));
    for (const f of ["PushoverRound", "PushoverCrate"]) {
      fs.rmSync(path.join(gs, "Code", f + ".glsl"));
      fs.copyFileSync(path.join(HERE, "pushover", f + ".gs"), path.join(gs, "Code", f + ".gs"));
    }
    for (const dir of [glsl, gs]) {
      const p = path.join(dir, "Code", "PushoverPlayer.glsl");
      fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("[State] int Score;", "[State] int Score;\n[Message] void AddScore(int points) { Score += points; }"));
    }
    const input = "10:87:down;20:1000:down;60:m:120:0;90:1000:up;120:87:up;130:68:down;200:68:up";
    const args = ["--validation", "--frames", "240", "--dt", "0.0166666667", "--width", "640", "--height", "360", "--tools", TOOLCHAIN, "--input", input];
    const a = player(glsl, [...args, "--screenshot", path.join(OUT, "pushover-glsl.png"), "--dump-components", path.join(OUT, "pushover-glsl.json")]);
    const b = player(gs, [...args, "--screenshot", path.join(OUT, "pushover-gs.png"), "--dump-components", path.join(OUT, "pushover-gs.json")]);
    runOk("pushover", a);
    runOk("pushover", b);
    const A = dump(path.join(OUT, "pushover-glsl.json")), B = dump(path.join(OUT, "pushover-gs.json"));
    const same = (type) => JSON.stringify(instances(A, type)) === JSON.stringify(instances(B, type));
    check("pushover", "PushoverRound state identical", same("PushoverRound"));
    check("pushover", "PushoverCrate state identical", same("PushoverCrate"), `${instances(A, "PushoverCrate").length} crates`);
    check("pushover", "PushoverPlayer state identical", same("PushoverPlayer"));
    const d = imageDiff(path.join(OUT, "pushover-glsl.png"), path.join(OUT, "pushover-gs.png"));
    // (the HUD prints this machine's measured frame rate, and a few edge pixels vary run to run even between two runs of
    // the same GLSL game: the component state above is the exact comparison)
    check("pushover", "screenshot matches within run-to-run noise (< 0.1% of channels)", d.count >= 0 && d.count < 640 * 360 * 3 / 1000, `${d.count} channels differ, max ${d.max}`);
  },

  audio() {
    // OnAudio: Hum.gs vs the onaudio test's Hum.glsl, rendered to WAV (--audio-capture, paced by --dt)
    const glsl = fresh("audio-glsl", path.join(NATIVE, "tests", "onaudio", "tone"));
    const gs = fresh("audio-gs", path.join(NATIVE, "tests", "onaudio", "tone"));
    fs.rmSync(path.join(gs, "Code", "Hum.glsl"));
    fs.copyFileSync(path.join(HERE, "audio", "Hum.gs"), path.join(gs, "Code", "Hum.gs"));
    const args = ["--validation", "--frames", "120", "--dt", "0.0166666667", "--width", "64", "--height", "64", "--tools", TOOLCHAIN];
    const a = player(glsl, [...args, "--audio-capture", path.join(OUT, "audio-glsl.wav")]);
    const b = player(gs, [...args, "--audio-capture", path.join(OUT, "audio-gs.wav")]);
    runOk("audio", a);
    runOk("audio", b);
    const A = fs.existsSync(path.join(OUT, "audio-glsl.wav")) ? fs.readFileSync(path.join(OUT, "audio-glsl.wav")) : Buffer.alloc(0);
    const B = fs.existsSync(path.join(OUT, "audio-gs.wav")) ? fs.readFileSync(path.join(OUT, "audio-gs.wav")) : Buffer.alloc(0);
    let loud = 0;
    for (let i = 44; i + 4 <= A.length; i += 4) loud = Math.max(loud, Math.abs(A.readFloatLE(i)));
    check("audio", "the GLSL version is audible", loud > 0.1, loud.toFixed(3));
    check("audio", "captured samples identical to the GLSL version", A.length > 44 && A.equals(B), `${A.length} vs ${B.length} bytes`);
  },

  async sounds() {
    // Sound.Loop2D / Loop / Stop (voice slots): Looper.gs vs the onaudio test's Looper.glsl, rendered to WAV
    const { writeTone220 } = await import("file://" + path.join(NATIVE, "tests", "onaudio", "tone_wav.mjs").replace(/\\/g, "/"));
    const glsl = fresh("sounds-glsl", path.join(NATIVE, "tests", "onaudio", "loops"));
    const gs = fresh("sounds-gs", path.join(NATIVE, "tests", "onaudio", "loops"));
    for (const d of [glsl, gs]) writeTone220(path.join(d, "tone220.wav"));
    fs.rmSync(path.join(gs, "Code", "Looper.glsl"));
    fs.copyFileSync(path.join(HERE, "sounds", "Looper.gs"), path.join(gs, "Code", "Looper.gs"));
    const args = ["--validation", "--frames", "170", "--dt", "0.0166666667", "--width", "64", "--height", "64", "--tools", TOOLCHAIN];
    const a = player(glsl, [...args, "--audio-capture", path.join(OUT, "sounds-glsl.wav")]);
    const b = player(gs, [...args, "--audio-capture", path.join(OUT, "sounds-gs.wav")]);
    runOk("sounds", a);
    runOk("sounds", b);
    const read = f => fs.existsSync(f) ? fs.readFileSync(f) : Buffer.alloc(0);
    const A = read(path.join(OUT, "sounds-glsl.wav")), B = read(path.join(OUT, "sounds-gs.wav"));
    const rms = (buf, ch, t0, t1) => {
      let s = 0; const i0 = Math.round(t0 * 48000), i1 = Math.round(t1 * 48000);
      for (let i = i0; i < i1 && 44 + i * 8 + 8 <= buf.length; i++) { const v = buf.readFloatLE(44 + i * 8 + ch * 4); s += v * v; }
      return Math.sqrt(s / (i1 - i0));
    };
    check("sounds", "the GLSL version: flat loop, then the positional one on the left", rms(A, 0, 0.2, 0.9) > 0.15 && rms(A, 0, 1.8, 2.1) > 0.1 && rms(A, 1, 1.8, 2.1) < 1e-3,
      `${rms(A, 0, 0.2, 0.9).toFixed(3)} / ${rms(A, 0, 1.8, 2.1).toFixed(3)} ${rms(A, 1, 1.8, 2.1).toFixed(3)}`);
    // the same voices at the same times: 20 ms RMS envelopes per channel, each allowed one tick of offset (under GPU
    // load an event readback can complete a frame later, so that event starts a frame later in one of the captures)
    const envDiff = (X, Y) => {
      if (X.length !== Y.length || X.length <= 44) return Infinity;
      const win = 960, n = Math.floor((X.length - 44) / 8 / win), env = (buf, ch, w, off) => rms(buf, ch, (w * win + off) / 48000, ((w + 1) * win + off) / 48000);
      let worst = 0;   /* each window may match up to a tick early or late (one event delivered a frame later) */
      for (let w = 2; w < n - 2; w++) for (const ch of [0, 1])
        worst = Math.max(worst, Math.min(...[-800, 0, 800].map(off => Math.abs(env(X, ch, w, 0) - env(Y, ch, w, off)))));
      return worst;
    };
    const dAB = envDiff(A, B);
    check("sounds", "the GPU# version sounds the same (envelopes within 0.01)", dAB < 0.01, `${A.length} vs ${B.length} bytes, envelope difference ${dAB.toFixed(4)}`);

    // Sound.Play2D( id, volume, pitch, channel ): Narrator.gs vs the onaudio test's Narrator.glsl
    const cg = fresh("channels-glsl", path.join(NATIVE, "tests", "onaudio", "channels"));
    const cs = fresh("channels-gs", path.join(NATIVE, "tests", "onaudio", "channels"));
    for (const d of [cg, cs]) writeTone220(path.join(d, "tone220.wav"));
    fs.rmSync(path.join(cs, "Code", "Narrator.glsl"));
    fs.copyFileSync(path.join(HERE, "sounds", "Narrator.gs"), path.join(cs, "Code", "Narrator.gs"));
    const cargs = ["--validation", "--frames", "120", "--dt", "0.0166666667", "--width", "64", "--height", "64", "--tools", TOOLCHAIN];
    runOk("sounds", player(cg, [...cargs, "--audio-capture", path.join(OUT, "channels-glsl.wav")]));
    runOk("sounds", player(cs, [...cargs, "--audio-capture", path.join(OUT, "channels-gs.wav")]));
    const C = read(path.join(OUT, "channels-glsl.wav")), D = read(path.join(OUT, "channels-gs.wav"));
    // (overlapping copies of one tone: a tick of readback jitter changes their phase, so check behaviour, not envelopes)
    for (const [name, X] of [["GLSL", C], ["GPU#", D]])
      check("sounds", `channels (${name}): cuts channel 1, overlaps channels 2 and 3`,
        rms(X, 0, 0.1, 0.25) > 0.15 && Math.abs(rms(X, 0, 0.5, 0.75) - 0.0354) < 0.008 && rms(X, 0, 1.65, 1.95) > 0.13,
        `${rms(X, 0, 0.1, 0.25).toFixed(3)} / ${rms(X, 0, 0.5, 0.75).toFixed(4)} / ${rms(X, 0, 1.65, 1.95).toFixed(3)}`);
  },

  interop() {
    // a [GlslBuiltins] helper class with [Include]: its include reaches the component using it, a macro property is
    // emitted by name (not compiled from its C# stub body), ref/out arguments pass as GLSL inout/out
    const dir = fresh("interop", path.join(HERE, "interop"));
    const r = player(dir, ["--validation", "--frames", "5", "--width", "64", "--height", "64", "--tools", TOOLCHAIN,
      "--dump-components", path.join(OUT, "interop.json")]);
    runOk("interop", r);
    const gen = path.join(dir, ".sgpu", "cache", "gsharp");
    const glsl = fs.existsSync(gen) ? fs.readdirSync(gen).map(h => path.join(gen, h, "Interop.glsl")).filter(f => fs.existsSync(f)) : [];
    const text = glsl.length ? fs.readFileSync(glsl[0], "utf8") : "";
    check("interop", "the helper class's [Include] is in the component's GLSL", /#include "ext_math\.glsl"/.test(text));
    check("interop", "the macro property is emitted by name", /EXT_SCALE/.test(text) && !/ExtMath_get_EXT_SCALE/.test(text));
    const it = instances(dump(path.join(OUT, "interop.json")), "Interop")[0];
    check("interop", "macro and function: Twice = 15", it && Math.abs(it.Twice - 15) < 1e-4, it && it.Twice);
    check("interop", "inout/out arguments: (8, 2, 10)", it && it.Swapped && Math.abs(it.Swapped[0] - 8) < 1e-4 && Math.abs(it.Swapped[1] - 2) < 1e-4
      && Math.abs(it.Swapped[2] - 10) < 1e-4, it && JSON.stringify(it.Swapped));
  },

  field() {
    // tests/gsharp/field: Field.gs pushes every dynamic body up from its own OnPhysicsStep (the ball has no component)
    // and moves the scene's only light over itself, red
    const dir = fresh("field", path.join(HERE, "field"));
    const r = player(dir, ["--validation", "--frames", "90", "--dt", "0.0166666667", "--width", "320", "--height", "180", "--tools", TOOLCHAIN,
      "--screenshot", path.join(OUT, "field.png"), "--dump-components", path.join(OUT, "field.json")]);
    runOk("field", r);
    const f = fs.existsSync(path.join(OUT, "field.json")) ? instances(dump(path.join(OUT, "field.json")), "Field")[0] : null;
    check("field", "the step sees the one dynamic body (BodyCount, IsDynamic)", f && f.Seen === 1, f && f.Seen);
    check("field", "StepBody.Radius in inches (0.254 m = 10 in)", f && Math.abs(f.Radius - 10) < 0.01, f && f.Radius);
    check("field", "AddForce on another body lifts it against gravity", f && f.BallAt && f.BallAt[2] > 100, f && JSON.stringify(f.BallAt));
    const img = fs.existsSync(path.join(OUT, "field.png")) ? readPng(path.join(OUT, "field.png")) : null;
    let red = 0, green = 0;
    if (img) for (let i = 0; i < img.data.length; i += 4) { red += img.data[i]; green += img.data[i + 1]; }
    check("field", "Scene.SetLight recoloured the light (the floor is lit red)", img && red > 4 * green && red > 0, `red ${red}, green ${green}`);
  },

  clone() {
    // tests/gsharp/clone: Spawner clones the Soldier 5 times at tick 5 (GameObject.Clone, tag 7); every clone's Marcher
    // gets CloneIndex / CloneTag / CloneSource and places itself in a row; the original's Speed, changed by the game, is
    // kept across the clones' rebuild
    const dir = fresh("clone", path.join(HERE, "clone"));
    const r = player(dir, ["--validation", "--frames", "40", "--dt", "0.0166666667", "--width", "320", "--height", "180", "--tools", TOOLCHAIN,
      "--screenshot", path.join(OUT, "clone.png"), "--dump-components", path.join(OUT, "clone.json")]);
    runOk("clone", r);
    const m = fs.existsSync(path.join(OUT, "clone.json")) ? instances(dump(path.join(OUT, "clone.json")), "Marcher") : [];
    const clones = m.filter(x => x.CloneIndex >= 0).sort((a, b) => a.CloneIndex - b.CloneIndex);
    const original = m.find(x => x.CloneIndex < 0);
    check("clone", "5 clones of the Soldier, each a Marcher of its own", m.length === 6 && clones.length === 5, `${m.length} Marchers`);
    check("clone", "CloneIndex 0..4, CloneTag 7, CloneSource 2 (the source)", clones.map(c => c.CloneIndex).join(",") === "0,1,2,3,4" &&
      clones.every(c => c.CloneTag === 7 && c.CloneSource === 2 && c.entity > 3), clones.map(c => `${c.entity}:${c.CloneIndex}/${c.CloneTag}/${c.CloneSource}`).join(" "));
    check("clone", "each clone started and placed itself (OnStart: y = 40 (i + 1))", clones.length === 5 && clones.every(c => c.started &&
      Math.abs(c.Placed[1] - 40 * (c.CloneIndex + 1)) < 0.01 && c.Ticks > 0 && c.Now && Math.abs(c.Now[1] - c.Placed[1]) < 0.01),
      clones.map(c => `${c.Placed && c.Placed[1].toFixed(1)}/${c.Now && c.Now[1].toFixed(1)}`).join(","));
    check("clone", "the original kept its run-time Speed and its ticks across the rebuild", original && original.Speed === 3 &&
      original.Ticks > Math.max(0, ...clones.map(c => c.Ticks)), original && `Speed ${original.Speed}, ${original.Ticks} ticks`);
  },

  kernels() {
    // tests/gsharp/kernels: [Kernel] methods over [Buffer] arrays (a fill, a Count-limited kernel, atomics), a prefix scan
    // in three kernels with [Shared] memory and barriers, other components' array elements, OnPhysicsBody lifting the
    // 16 balls inside its box (s&box y > 0) while the other 16 rest, and the draw gate (asleep screen / traced passes)
    const dir = fresh("kernels", path.join(HERE, "kernels"));
    const r = player(dir, ["--validation", "--frames", "90", "--dt", "0.0166666667", "--width", "320", "--height", "180", "--tools", TOOLCHAIN,
      "--screenshot", path.join(OUT, "kernels.png"), "--dump-components", path.join(OUT, "kernels.json")]);
    runOk("kernels", r);
    const d = fs.existsSync(path.join(OUT, "kernels.json")) ? dump(path.join(OUT, "kernels.json")) : [];
    const fi = instances(d, "Filler")[0], sc = instances(d, "Scanner")[0], rd = instances(d, "Reader")[0], pu = instances(d, "Pusher")[0];
    check("kernels", "a 4096-thread kernel fills its [Buffer] (Squares[i] = i * i)", fi && fi.Squares && fi.Squares.length === 4096 && fi.Squares.every((v, i) => v === (i * i) >>> 0),
      fi && fi.Squares && JSON.stringify(fi.Squares.slice(0, 6)));
    check("kernels", "Count = Live runs exactly the first 1000 threads (Partial)", fi && fi.Partial && fi.Partial.every((v, i) => v === (i < 1000 ? 1 : 0)),
      fi && fi.Partial && `${fi.Partial.lastIndexOf(1)} ${fi.Partial.indexOf(0)}`);
    check("kernels", "Atomic.Add from every thread: 4096 per tick", fi && fi.HitsPerTick === 4096 && fi.Ticks > 60, fi && `${fi.HitsPerTick}, ${fi.Ticks} ticks`);
    check("kernels", "Vector3 [Buffer] elements (std430 stride 16)", fi && fi.Points && fi.Points[5][0] === 5 && fi.Points[5][1] === 10, fi && fi.Points && JSON.stringify(fi.Points[5]));
    let run = 0;
    const want = Array.from({ length: 4096 }, (_, i) => (run += (i * 7 + 3) % 11));
    check("kernels", "prefix scan in three kernels ([Shared] + Kernel.Barrier) matches the CPU", sc && sc.Prefix && sc.Prefix.every((v, i) => v === want[i]),
      sc && sc.Prefix && (() => { const k = sc.Prefix.findIndex((v, i) => v !== want[i]); return `first mismatch ${k}: ${sc.Prefix[k]} vs ${want[k]}`; })());
    check("kernels", "another component's [Buffer] element (Scan.Prefix[4095]) and array element (Fill.Small[3])", rd && rd.Last === want[4095] && rd.Square10 === 100 && Math.abs(rd.Small3 - 4.5) < 1e-6 && rd.PointY5 === 10 && rd.Length === 4096,
      rd && JSON.stringify([rd.Last, rd.Square10, rd.Small3, rd.PointY5, rd.Length]));
    const wd = instances(d, "Wide")[0];
    check("kernels", "a type with 100 fields (60 inherited) runs: more than the old limit of 64", wd && wd.S0 === 1 && wd.S59 === 59 && wd.W0 === 100 && wd.W39 === 139,
      wd && JSON.stringify([wd.S0, wd.S59, wd.W0, wd.W39]));
    const ov = instances(d, "Overflow")[0];
    check("kernels", "array indices past the end clamp to the last element (the next field is untouched)", ov && ov.After === 7 && ov.Small[3] === 105 && ov.Read5 === 105,
      ov && JSON.stringify([ov.Small, ov.After, ov.Read5]));
    const balls = instances(d, "Probe");
    const inside = balls.filter(b => b.At && b.At[1] > 0), outside = balls.filter(b => b.At && b.At[1] < 0);
    check("kernels", "OnPhysicsBody lifts the 16 dynamic bodies in its box", inside.length === 16 && inside.every(b => b.At[2] > 100), `${inside.length} inside, min z ${Math.min(...inside.map(b => b.At[2])).toFixed(1)}`);
    check("kernels", "bodies outside the box are left alone (resting)", outside.length === 16 && outside.every(b => b.At[2] < 12), `${outside.length} outside, max z ${Math.max(...outside.map(b => b.At[2])).toFixed(1)}`);
    check("kernels", "one call per body in the box per substep (Atomic.Add on a field)", pu && pu.LastVisits > 0 && pu.LastVisits % 16 === 0, pu && pu.LastVisits);
    const img = fs.existsSync(path.join(OUT, "kernels.png")) ? readPng(path.join(OUT, "kernels.png")) : null;
    const px = (x, y) => { const o = (y * img.width + x) * 4; return [img.data[o], img.data[o + 1], img.data[o + 2]]; };
    if (img) {
      const corner = px(8, 8), side = px(Math.round(img.width * 0.65), Math.round(img.height * 0.5)), centre = px(img.width >> 1, img.height >> 1);
      check("kernels", "draw gate: the asleep screen pass is skipped, the two awake ones chain (no red; green and blue)", corner[0] < 25 && corner[1] > 50 && corner[2] > 40, JSON.stringify(corner));
      check("kernels", "draw gate: the asleep traced type isn't drawn (no magenta beside the centre)", side[0] < 25, JSON.stringify(side));
      check("kernels", "the first traced type still draws (yellow ball in the centre)", centre[0] > 120, JSON.stringify(centre));
    } else check("kernels", "screenshot", false);
    // an odd number of awake screen passes (GreenTint asleep too): the chain ends in the second image and is copied back
    const scene = JSON.parse(fs.readFileSync(path.join(dir, "scene.json"), "utf8"));
    scene.entities.find(e => e.id === 6).components.find(c => c.type === "GreenTint").Awake = false;
    fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(scene));
    const r2 = player(dir, ["--validation", "--frames", "4", "--dt", "0.0166666667", "--width", "320", "--height", "180", "--tools", TOOLCHAIN,
      "--screenshot", path.join(OUT, "kernels_odd.png")]);
    runOk("kernels", r2);
    const img2 = fs.existsSync(path.join(OUT, "kernels_odd.png")) ? readPng(path.join(OUT, "kernels_odd.png")) : null;
    const c2 = img2 ? [0, 1, 2].map(k => img2.data[(8 * img2.width + 8) * 4 + k]) : null;
    check("kernels", "draw gate, one awake screen pass: copied back (blue only)", c2 && c2[0] < 25 && c2[1] < 60 && c2[2] > 40, c2 && JSON.stringify(c2));
  },

  collide() {
    // tests/gsharp/collide: OnCollisionStart / OnCollisionStop from the GPU physics' contact events, Physics.Contacts.
    // A ball dropped 2 m (centre at 2.25 m, radius 0.25) lands once at ~sqrt(2 g h) = 246.6 in/s and comes to rest;
    // a bouncy ball starts and stops several times; a box dropped on another box (pin on pin) hits it first
    const dir = fresh("collide", path.join(HERE, "collide"));
    const r = player(dir, ["--validation", "--frames", "180", "--dt", "0.0166666667", "--width", "320", "--height", "180", "--tools", TOOLCHAIN,
      "--dump-components", path.join(OUT, "collide.json")]);
    runOk("collide", r);
    const d = fs.existsSync(path.join(OUT, "collide.json")) ? dump(path.join(OUT, "collide.json")) : [];
    const thuds = instances(d, "Thud");
    const ball = thuds[0], bouncer = thuds[1], low = thuds[2], high = thuds[3];
    const floor = instances(d, "Floor")[0];
    const v = Math.sqrt(2 * 9.81 * 2) / 0.0254;
    check("collide", "the dropped ball starts touching exactly once (it rests, sleeps: no stop, no repeat)", ball && ball.Starts === 1 && ball.Stops === 0, ball && `${ball.Starts} starts, ${ball.Stops} stops`);
    check("collide", "impact speed ~ sqrt(2 g h)", ball && Math.abs(ball.FirstSpeed - v) < 0.12 * v, ball && `${ball.FirstSpeed.toFixed(1)} in/s, expected ${v.toFixed(1)}`);
    check("collide", "normal from the ball towards the floor (-Z), contact point under the ball", ball && ball.FirstNormal[2] < -0.95 && Math.abs(ball.FirstPoint[2]) < 2 && Math.hypot(ball.FirstPoint[0], ball.FirstPoint[1]) < 2,
      ball && `n ${JSON.stringify(ball.FirstNormal.map(x => +x.toFixed(2)))}, p ${JSON.stringify(ball.FirstPoint.map(x => +x.toFixed(1)))}`);
    check("collide", "Other is the floor's GameObject; the floor has no Thud", ball && ball.FirstOther === 1 && !ball.OtherIsThud, ball && `${ball.FirstOther}, ${ball.OtherIsThud}`);
    const m = 1000 * 4 / 3 * Math.PI * 0.25 ** 3;
    check("collide", "impulse ~ m v (kg in/s)", ball && ball.FirstImpulse > 0.75 * m * v && ball.FirstImpulse < 1.35 * m * v, ball && `${ball.FirstImpulse.toFixed(0)}, m v = ${(m * v).toFixed(0)}`);
    check("collide", "Physics.Contacts / ContactCount list the floor while the ball rests", ball && ball.Touching === 1 && ball.TouchCount === 1, ball && `${ball.Touching} / ${ball.TouchCount}`);
    check("collide", "the floor sees the landing too, with the normal from the floor up", floor && floor.Starts >= 4 && floor.BallNormal[2] > 0.95, floor && `${floor.Starts} starts, ${JSON.stringify(floor.BallNormal)}`);
    check("collide", "a bouncing ball starts and stops on each bounce", bouncer && bouncer.Starts >= 2 && bouncer.Stops >= 1 && bouncer.Starts - bouncer.Stops <= 1 && bouncer.Starts - bouncer.Stops >= 0,
      bouncer && `${bouncer.Starts} starts, ${bouncer.Stops} stops`);
    check("collide", "pin on pin: the upper box first hits the lower one (a Thud), at ~sqrt(2 g 0.8 m)", high && low && high.FirstOther === 5 - 1 && high.OtherIsThud && Math.abs(high.FirstSpeed - Math.sqrt(2 * 9.81 * 0.8) / 0.0254) < 0.15 * Math.sqrt(2 * 9.81 * 0.8) / 0.0254 && low.Starts >= 2,
      high && low && `high: other ${high.FirstOther} speed ${high.FirstSpeed.toFixed(1)}; low: ${low.Starts} starts`);
    // Random: integer hashes, bit for bit lowbias32 (the same everywhere: native, web, every driver)
    const h = x => { x >>>= 0; x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) >>> 0; x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) >>> 0; x ^= x >>> 16; return x >>> 0; };
    const h2 = (a, b) => h((a ^ ((h(b) + 0x9e3779b9 + (a << 6) + (a >>> 2)) >>> 0)) >>> 0);
    const dice = instances(d, "Dice")[0];
    const want = { H1: h(12345), H2: h2(7, 9), F1: (h(42) >>> 8) / 16777216, I1: -5 + (h(99) % 10) };
    check("collide", "Random.Hash / Float / Int match lowbias32 exactly", dice && dice.H1 === want.H1 && dice.H2 === want.H2 && dice.F1 === Math.fround(want.F1) && dice.I1 === want.I1 && Math.abs(dice.Len - 1) < 1e-5,
      dice && `${JSON.stringify([dice.H1, dice.H2, dice.F1, dice.I1, dice.Len])} vs ${JSON.stringify(want)}`);
  },

  gibs() {
    // tests/gsharp/gibs: a Fox copies another's pose (CopyPose), joint ids are the runtime skeleton's (SG_JOINT_fox_*),
    // a box spawned from GPU# falls onto the floor and is destroyed; two sheets draw both sides (TwoSided): the one facing
    // away shows its back (red), the one facing the camera its front (green), their upper halves are discarded
    const dir = fresh("gibs", path.join(HERE, "gibs"));
    const fox = path.join(NATIVE, "examples", "skinning", "Fox.glb");
    fs.copyFileSync(fox, path.join(dir, "Fox.glb"));
    const r = player(dir, ["--validation", "--frames", "90", "--dt", "0.0166666667", "--width", "320", "--height", "180", "--tools", TOOLCHAIN,
      "--screenshot", path.join(OUT, "gibs.png"), "--dump-components", path.join(OUT, "gibs.json")]);
    runOk("gibs", r);
    const g = fs.existsSync(path.join(OUT, "gibs.json")) ? instances(dump(path.join(OUT, "gibs.json")), "Gibs")[0] : null;
    // the runtime's joint order: glTF skin joints, stable-sorted by depth (parents first)
    const b = fs.readFileSync(fox), j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
    const joints = j.skins[0].joints, parent = {};
    j.nodes.forEach((n, i) => (n.children || []).forEach(c => { parent[c] = i; }));
    const depth = joints.map(n => { let d = 0; for (let p = parent[n]; p !== undefined; p = parent[p]) if (joints.includes(p)) d++; return d; });
    const order = [];
    for (let d = 0; order.length < joints.length; d++) joints.forEach((n, i) => { if (depth[i] === d) order.push(j.nodes[n].name); });
    check("gibs", "SG_JOINT_fox_* are the runtime joint indices", g && g.Head === order.indexOf("b_Head_05") && g.Hip === order.indexOf("b_Hip_01") && g.JointCount === joints.length,
      g && `head ${g.Head}/${order.indexOf("b_Head_05")}, hip ${g.Hip}/${order.indexOf("b_Hip_01")}, count ${g.JointCount}`);
    check("gibs", "JointPosition: the head is well away from the hip", g && Math.hypot(...g.HeadAbove) > 10, g && JSON.stringify(g.HeadAbove));
    const dh = g ? Math.hypot(...g.SourceHead.map((v, i) => v - g.CopyHead[i])) : 1e9;
    const moved = g ? Math.hypot(...g.RestHead.map((v, i) => v - g.CopyHead[i])) : 0;
    check("gibs", "CopyPose: the copy left its rest pose for the source's", g && dh < 0.05 && moved > 0.2, `${dh.toFixed(4)} in from the source, ${moved.toFixed(2)} in from rest`);
    check("gibs", "SpawnBox: the box fell onto the floor (half extents 5 in)", g && g.BoxIsBox && Math.abs(g.BoxAt[2] - 5) < 1.5 && Math.abs(g.BoxExtent[0] - 5) < 0.01,
      g && `at ${JSON.stringify(g.BoxAt)}, extent ${JSON.stringify(g.BoxExtent)}`);
    check("gibs", "Destroy removes the body", g && g.AliveBeforeDestroy && !g.AliveAfterDestroy);
    const img = fs.existsSync(path.join(OUT, "gibs.png")) ? readPng(path.join(OUT, "gibs.png")) : null;
    const count = (x0, x1, y0, y1, ch) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * img.width + x) * 4; if (img.data[o + ch] > 120 && img.data[o + (ch + 1) % 3] < 60) n++; } return n; };
    if (img) {
      const W = img.width, H = img.height;
      const backLow = count(0, W / 2, H / 2, H, 0), backHigh = count(0, W / 2, 0, H / 2, 0), frontLow = count(W / 2, W, H / 2, H, 1), blue = count(0, W, 0, H, 2);
      check("gibs", "TwoSided: the sheet facing away shows its back (FrontFacing false: red)", backLow > 200, backLow);
      check("gibs", "the sheet facing the camera shows its front (green)", frontLow > 200, frontLow);
      check("gibs", "Discard: their upper halves are gone", backHigh < backLow / 10, `${backHigh} vs ${backLow}`);
      check("gibs", "Vertex.Index counts from the mesh's first vertex", blue === 0, blue);
    } else check("gibs", "screenshot", false);
  },

  cube() {
    // examples/cube: punch a hole into the floor under the home room's ball cluster (left click = Cube.Dent, an [Rpc]);
    // the balls bounce on the analytic walls (rooms collide with nothing in the solver) and the hole flings them
    // its prisoners are s&box's citizen (models/citizen.glb, its clips and joint names drive the dicing), which is
    // s&box content left out of this repository: without the model the case is skipped, not failed
    if (!fs.existsSync(path.join(NATIVE, "examples", "cube", "models", "citizen.glb"))) {
      console.log("  SKIP cube: examples/cube/models/citizen.glb is not in the repository (s&box content, removed at the extraction)");
      return;
    }
    const dir = fresh("cube", path.join(NATIVE, "examples", "cube"));
    const args = ["--validation", "--dt", "0.0166666667", "--width", "640", "--height", "360", "--tools", TOOLCHAIN];
    const r = player(dir, [...args, "--frames", "200", "--input", "5:m:136:126;100:1:down;102:1:up", "--screenshot", path.join(OUT, "cube.png"),
      "--dump-components", path.join(OUT, "cube.json")]);
    runOk("cube", r);
    const d = fs.existsSync(path.join(OUT, "cube.json")) ? dump(path.join(OUT, "cube.json")) : [];
    const rooms = instances(d, "Cube"), me = instances(d, "Prisoner").find(p => p.Slot === 0);
    const home = rooms.find(c => c.NextHole === 1);
    check("cube", "18 rooms, 4 prisoners", rooms.length === 18 && instances(d, "Prisoner").length === 4, rooms.length);
    check("cube", "the click dented the home room (Rpc Dent)", home && home.HoleAge[0] > 1 && home.HoleAge[0] < 2, home && JSON.stringify(home.HoleAge));
    check("cube", "the prisoner stands on the home floor (Cube.Push)", me && Math.abs(me.Feet[2] + 192) < 2 && me.Grounded, me && JSON.stringify(me.Feet));
    check("cube", "gravity everywhere is 800 in/s² down at the start", rooms.every(c => c.Kind === 2 || Math.abs(c.Gravity[2] + 800) < 1));

    // walk through the +X hatch into the laser room and wait: the grid cuts Terry at tick 875 and dices him
    const r2 = player(dir, [...args, "--frames", "1060", "--input", "5:87:down;90:32:down;92:32:up;200:87:up", "--screenshot", path.join(OUT, "cube-diced.png"),
      "--dump-components", path.join(OUT, "cube-diced.json")]);
    runOk("cube", r2);
    const d2 = fs.existsSync(path.join(OUT, "cube-diced.json")) ? dump(path.join(OUT, "cube-diced.json")) : [];
    const terry = instances(d2, "Prisoner").find(p => p.Slot === 0), gibs = instances(d2, "Gib").filter(g => g.Active);
    check("cube", "the laser killed the prisoner (Sliced) and the host cut him", terry && terry.Dead && terry.CutId === terry.DeathId && terry.CellCount > 40,
      terry && `dead ${terry.Dead}, cells ${terry.CellCount}`);
    check("cube", "every cell became a GPU-spawned box", terry && gibs.length === terry.CellCount && gibs.every(g => g.PieceBody !== 0xFFFFFFFF), `${gibs.length} pieces`);
    const floor = terry ? terry.DeathFeet[2] : 0, low = gibs.filter(g => g.bodyPos[2] < floor + 14 && g.bodyPos[2] > floor - 1);
    check("cube", "the pieces fell onto the floor skin and stay in the room (Cube.Corners)", gibs.length && low.length > gibs.length * 0.8, `${low.length}/${gibs.length} low`);
    const room = instances(d2, "Cube").find(c => c.SinceKill < 99);
    check("cube", "the room went back to real time after the slow motion", room && Math.abs(room.TimeScale - 1) < 1e-3, room && room.TimeScale);
  },

  errors() {
    const cases = [
      ["RuleError", [/Code\/RuleError\.gs:9:3: error: while\/do loops aren't allowed/, /Code\/RuleError\.gs:10:3: error: can't change 'Speed' of another RuleError/]],
      ["CSharpError", [/Code\/CSharpError\.gs:5:33: error: The name 'notDeclared' does not exist/]],
      ["GlslError", [/Code\/GlslError\.gs:8: error: 'noSuchFunction' : no matching overloaded function/]],
      // the runtime's field limit, reported by gsc with the base class's share
      ["FieldLimit", [/Code\/FieldLimit\.gs:\d+:\d+: error: FieldLimit has 280 fields, more than the 256 a component type can hold/, /WideBase 150 \(B0, B1/]],
      ["IndexError", [/Code\/IndexError\.gs:8:9: error: index 4 is outside 'Small' \(length 4\)/]],
    ];
    for (const [name, patterns] of cases) {
      const dir = fresh(`errors-${name}`);
      fs.mkdirSync(path.join(dir, "Code"));
      fs.copyFileSync(path.join(HERE, "errors", `${name}.gs`), path.join(dir, "Code", `${name}.gs`));
      fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ info: { name }, renderpass: [], sgpu: { scene: "scene.json", components: "Code" } }));
      fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify({ schema: 1, entities: [{ id: 1, name: "A", components: [{ type: name }] }] }));
      const r = player(dir, ["--frames", "2", "--width", "64", "--height", "64", "--tools", TOOLCHAIN]);
      for (const p of patterns) check("errors", `${name}: ${p.source.replace(/\\/g, "")}`, p.test(r.output), p.test(r.output) ? undefined : r.output.split(/\r?\n/).filter(l => /error/.test(l)).slice(0, 3).join(" | "));
    }
  },

  shipped() {
    // a published game: the traced-gs folder (its .sgpu/cache holds the generated GLSL and SPIR-V), no compilers
    const src = path.join(OUT, "traced-gs");
    if (!fs.existsSync(path.join(src, ".sgpu"))) tests.traced();
    const dir = path.join(OUT, "shipped");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.cpSync(src, dir, { recursive: true });
    const noTools = { ...env, SGPU_TOOL_DIR: path.join(OUT, "no-such-tool-dir") };
    let r = player(dir, ["--validation", "--frames", "3", "--width", "64", "--height", "64"], { env: noTools });
    check("shipped", "runs without gsc or glslang", r.code === 0 && /components: 2 type/.test(r.output), `exit ${r.code}`);
    fs.appendFileSync(path.join(dir, "Code", "TracedSphere.gs"), "\n// changed after publishing\n");
    r = player(dir, ["--frames", "3", "--width", "64", "--height", "64"], { env: noTools });
    check("shipped", "an uncompiled .gs change fails clearly", /no generated GLSL for the GPU# \(\.gs\) sources/.test(r.output), r.output.split(/\r?\n/).find(l => /error/.test(l)));
  },

  async reload() {
    // edit a .gs file while the game runs (realtime player); the module polls, recompiles through gsc and swaps it in
    const dir = fresh("reload", path.join(NATIVE, "examples", "traced-sphere"));
    fs.rmSync(path.join(dir, "Code", "TracedSphere.glsl"));
    const file = path.join(dir, "Code", "TracedSphere.gs");
    fs.copyFileSync(path.join(HERE, "traced", "TracedSphere.gs"), file);
    const shots = path.join(OUT, "reload-shots");
    fs.rmSync(shots, { recursive: true, force: true });
    fs.mkdirSync(shots);
    const child = spawn(PLAYER, [dir, "--headless", "--realtime", "--frames", "900", "--width", "320", "--height", "180", "--tools", TOOLCHAIN,
      "--dump-components", path.join(OUT, "reload.json")], { env, windowsHide: true });
    let output = "";
    child.stdout.on("data", d => output += d);
    child.stderr.on("data", d => output += d);
    await new Promise(r => setTimeout(r, 4000));
    // a new [State] field the original doesn't have, set every frame
    let text = fs.readFileSync(file, "utf8");
    text = text.replace("protected override void OnUpdate()\n\t{", "[State] public float Reloaded;\n\n\tprotected override void OnUpdate()\n\t{\n\t\tReloaded = 42;");
    text = text.replace("protected override void OnUpdate()\r\n\t{", "[State] public float Reloaded;\r\n\r\n\tprotected override void OnUpdate()\r\n\t{\r\n\t\tReloaded = 42;");
    fs.writeFileSync(file, text);
    const code = await new Promise(r => child.on("exit", r));
    check("reload", "player exits 0", code === 0, `exit ${code}`);
    check("reload", "components reloaded", /components: reloaded/.test(output), output.split(/\r?\n/).filter(l => /reload|error/.test(l)).slice(0, 3).join(" | "));
    const spheres = fs.existsSync(path.join(OUT, "reload.json")) ? instances(dump(path.join(OUT, "reload.json")), "TracedSphere") : [];
    check("reload", "the new field runs (Reloaded = 42)", spheres.length && spheres.every(s => s.Reloaded === 42), spheres.map(s => s.Reloaded).join(","));
  },
};

const order = ["build", "precompile", "traced", "citizen", "example", "player", "pushover", "audio", "sounds", "interop", "field", "clone", "kernels", "collide", "gibs", "cube", "errors", "shipped", "reload"];
for (const t of order) {
  if (only.length && !only.includes(t)) continue;
  console.log(`\n[${t}]`);
  try { await tests[t](); } catch (e) { check(t, "threw", false, e.stack); }
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
for (const f of failed) console.log(`  FAIL ${f.test}: ${f.name}${f.detail !== undefined ? ` (${f.detail})` : ""}`);
process.exit(failed.length ? 1 : 0);
