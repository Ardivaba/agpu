// Real GPU regression: the same deformed cutout sheet with no, solid, and alpha-tested shadows.
// Run after building native + gsc: node tests/meshshadows/run.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const out = path.join(here, "out");
const toolchain = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(toolchain, "vvl") };
fs.mkdirSync(out, { recursive: true });

function crc32(data) {
  let crc = 0xffffffff;
  for (const b of data) { crc ^= b; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(name, data) {
  const type = Buffer.from(name), size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([size, type, data, crc]);
}
function maskPng() {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(16); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(16 * 65);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const p = y * 65 + 1 + x * 4;
    raw[p] = raw[p + 1] = raw[p + 2] = 255; raw[p + 3] = x % 4 < 2 ? 255 : 0;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
function readPng(file) {
  const png = fs.readFileSync(file), idat = [];
  let w, h, bpp;
  for (let pos = 8; pos < png.length;) {
    const n = png.readUInt32BE(pos), name = png.toString("ascii", pos + 4, pos + 8), data = png.subarray(pos + 8, pos + 8 + n);
    if (name === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bpp = data[9] === 6 ? 4 : 3; }
    if (name === "IDAT") idat.push(data);
    pos += n + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, rgb = new Uint8Array(w * h * 3);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = previous[x], c = x >= bpp ? previous[x - bpp] : 0;
      let predict = 0;
      if (f === 1) predict = a;
      if (f === 2) predict = b;
      if (f === 3) predict = (a + b) >> 1;
      if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); predict = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[x] = (line[x] + predict) & 255;
    }
    for (let x = 0; x < w; x++) rgb.set(line.subarray(x * bpp, x * bpp + 3), (y * w + x) * 3);
    previous = line;
  }
  return rgb;
}

const images = {};
for (const mode of ["none", "solid", "cutout", "material"]) {
  const dir = path.join(out, mode);
  fs.mkdirSync(path.join(dir, "Code"), { recursive: true });
  fs.copyFileSync(path.join(here, "Code/Cutout.gs"), path.join(dir, "Code/Cutout.gs"));
  fs.writeFileSync(path.join(dir, "mask.png"), maskPng());
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code" } }));
  const scene = {
    schema: 1,
    camera: { position: [0, 9, 9], target: [0, 0, 0], fov: 50 },
    environment: { sun: { direction: [-1.5, -1, 0], color: [1, 1, 1], intensity: 3, shadows: true }, ambient: [0.08, 0.08, 0.08], shadows: { distance: 30, bias: 0.015, normalBias: 0.015, softness: 0.5 } },
    materials: [{ name: "ground", color: [0.6, 0.6, 0.6, 1], roughness: 0.9 }, { name: "leaf", color: [0.12, 0.55, 0.08, 1], roughness: 0.9 }],
    meshes: [{ name: "ground", primitive: "plane", size: [16, 16] }, { name: "sheet", primitive: "plane", size: [3, 3] }],
    entities: [{ id: 1, mesh: "ground", material: "ground" }, { id: 2, mesh: "sheet", material: "leaf", position: [0, 2, 0], castShadows: mode !== "none", components: [{ type: "Cutout", SolidShadow: mode === "solid" || mode === "material" }] }]
  };
  // The material path exercises the native texture-array binding before the hook's early return.
  if (mode === "material") Object.assign(scene.materials[1], { texture: "mask.png", alphaTest: true });
  fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(scene));
  const screenshot = path.join(out, `${mode}.png`);
  const result = spawnSync(player, [dir, "--tools", toolchain, "--headless", "--validation", "--frames", "3", "--width", "512", "--height", "384", "--screenshot", screenshot], { env, encoding: "utf8", timeout: 180000, windowsHide: true });
  const log = (result.stdout || "") + (result.stderr || "");
  fs.writeFileSync(path.join(out, `${mode}.log`), log);
  const stats = /SGPU_RESULT (\{.*\})/.exec(log);
  if (result.status !== 0 || !stats || JSON.parse(stats[1]).validation_errors || /\berror:/i.test(log)) throw new Error(`${mode}: ${log}`);
  images[mode] = readPng(screenshot);
}

let shadowed = 0, transmitted = 0, kept = 0, outsideChanges = 0;
for (let i = 0; i < images.none.length; i += 3) {
  const delta = (a, b) => (images[a][i] + images[a][i + 1] + images[a][i + 2] - images[b][i] - images[b][i + 1] - images[b][i + 2]) / 3;
  const solidDarkening = delta("none", "solid"), cutoutDarkening = delta("none", "cutout");
  if (solidDarkening > 20) {
    shadowed++;
    if (cutoutDarkening < 4) transmitted++;
    if (cutoutDarkening > 20) kept++;
  } else if (Math.abs(cutoutDarkening) > 8 && Math.abs(solidDarkening) < 2) outsideChanges++;
}
console.log(JSON.stringify({ shadowed, transmitted, kept, outsideChanges }));
if (shadowed < 500 || transmitted < shadowed * 0.25 || kept < shadowed * 0.25 || outsideChanges > 20)
  throw new Error("Cutout shadow must both transmit and block sunlight, while leaving the visible caster and rest of the scene unchanged.");
console.log("PASS: deformed GPU# texture cutouts cast matching partial shadows; Vulkan validation clean.");
let materialDifference = 0;
for (let i = 0; i < images.cutout.length; i++) if (Math.abs(images.cutout[i] - images.material[i]) > 8) materialDifference++;
if (materialDifference > images.cutout.length * 0.005) throw new Error(`Material alpha and component alpha shadows differ in ${materialDifference} channels.`);
console.log("PASS: standard material alpha testing matches component cutouts in the shadow pass.");
