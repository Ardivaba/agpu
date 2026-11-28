// A real UI draw/input and two manual particle bursts must share a frame without aliasing buffers.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const repo = native;
const out = path.join(here, "out");
const fixture = path.join(out, "fixture");
const compiler = process.env.SGPU_GSC || path.join(repo, "build/gsharp/gsc.exe");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const tools = path.join(native, ".toolchain");
fs.mkdirSync(fixture, { recursive: true });
fs.cpSync(path.join(here, "Code"), path.join(fixture, "Code"), { recursive: true });
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({
  renderpass: [{ type: "image", name: "Image", file: "present.glsl", inputs: [{ channel: 0, type: "scene" }] }],
  sgpu: { scene: "scene.json", components: "Code", tickRate: 60, particles: { capacity: 8192 } }
}));
fs.writeFileSync(path.join(fixture, "present.glsl"), "void mainImage(out vec4 color, in vec2 pixel) { color = texture(iChannel0, pixel / iResolution.xy); }\n");
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify({
  schema: 1,
  camera: { position: [0, 3, 8], target: [0, 1, 0] },
  entities: [{ id: 30, components: [
    { type: "UiParticleProbe" },
    { type: "ParticleEmitter", Rate: 0, Burst: 0, Reserve: 128, Lifetime: [10, 10],
      Speed: [0, 0], Gravity: [0, 0, 0], Size: [2, 2, 2, 2], Sprite: "builtin:soft" }
  ] }, { id: 40, components: [
    { type: "StartupParticleProbe" },
    { type: "ParticleEmitter", Rate: 0, Burst: 4096, Lifetime: [0, 0],
      Speed: [0, 0], Gravity: [0, 0, 0], Size: [0, 0, 0, 0] }
  ] }]
}));

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 180000, ...options });
}

const compile = run(compiler, [path.join(fixture, "Code"), "--out", path.join(out, "compiled"), "--project", fixture]);
fs.writeFileSync(path.join(out, "compile.log"), (compile.stdout || "") + (compile.stderr || ""));
assert.equal(compile.status, 0, "GSharp compile failed; see out/compile.log");
if (process.argv.includes("--prepare-only")) {
  console.log("Prepared UI and particle coexistence fixture.");
  process.exit(0);
}

const guard = run("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"]);
assert.ok(guard.status === 0 && Number(guard.stdout.trim()) === 0, "Another player owns the GPU lane; leave it untouched.");
const screenshot = path.join(out, "combined.png"), dump = path.join(out, "components.json");
const execution = run(player, [fixture, "--headless", "--validation", "--tools", tools,
  "--width", "160", "--height", "90", "--frames", "48", "--dt", ".0166666667",
  "--input", "12:p:100:25;14:1000:1;15:1000:0", "--screenshot", screenshot, "--dump-components", dump], {
  env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, "vvl") }
});
const log = (execution.stdout || "") + (execution.stderr || "");
fs.writeFileSync(path.join(out, "run.log"), log);
const match = /SGPU_RESULT (\{.*\})/.exec(log);
assert.ok(execution.status === 0 && match, "Native run failed; see out/run.log");
const result = JSON.parse(match[1]);
assert.equal(result.validation_errors, 0);
assert.equal(result.frames, 48);
assert.ok(!/\[error\]/i.test(log), "Native errors logged");
assert.match(log, /ui: on/, "UI module must actually initialize");
assert.match(log, /particles: pool/, "Particle module must actually initialize");
const components = JSON.parse(fs.readFileSync(dump, "utf8"));
const state = components.find(x => x.type === "UiParticleProbe");
const startup = components.find(x => x.type === "StartupParticleProbe");
assert.ok(state, "Probe state missing");
assert.equal(state.Ticks, 48);
assert.equal(state.UiFrames, 48);
assert.equal(state.FixedBursts, 1);
assert.equal(state.Clicks, 1, "UI input must remain functional while particle requests are written");
assert.ok(state.ValidEmitterTicks >= 45, "Gameplay must see the real particle emitter map");
assert.equal(startup?.MaximumAlive, 4096, "The first dt=0 simulation and its next positive-dt frame must emit the startup burst only once");
assert.equal(state.MaximumAlive, 96, "64 fixed-update particles plus32 from the UI click must remain alive");

function readRgb(file) {
  const png = fs.readFileSync(file), compressed = [];
  let width = 0, height = 0, channels = 0;
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at), tag = png.toString("ascii", at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (tag === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); channels = data[9] === 6 ? 4 : 3; }
    if (tag === "IDAT") compressed.push(data);
    at += length + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(compressed)), stride = width * channels;
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x;
      const a = x >= channels ? pixels[at - channels] : 0;
      const b = y ? pixels[at - stride] : 0;
      const c = y && x >= channels ? pixels[at - stride - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      if (filter === 2) predictor = b;
      if (filter === 3) predictor = (a + b) >> 1;
      if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      assert.ok(filter <= 4, "Unsupported PNG row filter");
      pixels[at] = (raw[y * (stride + 1) + 1 + x] + predictor) & 255;
    }
  }
  return { width, height, channels, pixels };
}

const image = readRgb(screenshot);
assert.equal(image.width, 160);
assert.equal(image.height, 90);
let green = 0;
for (let y = 12; y < 38; y++) for (let x = 12; x < 48; x++) {
  const at = (y * image.width + x) * image.channels;
  if (image.pixels[at] < 70 && image.pixels[at + 1] > 180 && image.pixels[at + 2] < 90) green++;
}
assert.ok(green > 26 * 36 * .95, "The UI rectangle must be visibly drawn after the manual bursts");
console.log(JSON.stringify({ passed: true, state, startup, greenPixels: green, validationErrors: 0 }, null, 2));
