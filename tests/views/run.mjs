#!/usr/bin/env node
// Secondary views (GPU view cameras) end to end through the player, Vulkan validation on: examples/views.
//
//   node tests/views/run.mjs
//
// One headless screenshot of examples/views checks, by pixel colour inside each surface's screen rectangle:
//   direct    the Monitor shows view camera 0 directly (Render.ShowView, fitted to its screen): the red set
//   texture   the Feed Monitor samples "view:1" (320x180, every 2nd frame): the green set
//   pip       Picture in Picture samples the same view in a screen draw: the green set, top right
//   portal    the Portal shows view 2 as a window (main camera moved to the exit) with an oblique near plane: the blue
//             wall beyond the exit, never the yellow blocker between the moved eye and the exit plane
//   main      the main camera itself sees none of the coloured sets (they are behind it)
// Uses SGPU_TEST_PLAYER (default build/sgpu-player.exe) and the GPU# compiler from SGPU_GSC / build/gsharp.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", "sgpu-player.exe");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl"), SGPU_TOOL_DIR: TOOLCHAIN };
fs.mkdirSync(OUT, { recursive: true });

let failed = 0;
function check(name, cond, detail) {
  if (!cond) failed++;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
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

const kinds = {
  red: (r, g, b) => r > 90 && g < 50 && b < 50,
  green: (r, g, b) => g > 80 && r < 60 && b < 60,
  blue: (r, g, b) => b > 120 && r < 90 && g < 120,
  yellow: (r, g, b) => r > 120 && g > 100 && b < 50,
};
// fraction of pixels of a kind inside a rectangle given in fractions of the image (x0, y0, x1, y1; y from the top)
function share(img, kind, rect, invert = false) {
  const [x0, y0, x1, y1] = rect.map((v, i) => Math.round(v * (i % 2 ? img.height : img.width)));
  let n = 0, hit = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
      if (inside === invert) continue;
      const i = (y * img.width + x) * 4;
      n++;
      if (kinds[kind](img.data[i], img.data[i + 1], img.data[i + 2])) hit++;
    }
  return n ? hit / n : 0;
}

// screen rectangles of the example's surfaces at 960x540 (fractions; the screens' inner parts)
const R = {
  direct: [280 / 960, 212 / 540, 450 / 960, 312 / 540],
  texture: [512 / 960, 212 / 540, 684 / 960, 312 / 540],
  pip: [706 / 960, 16 / 540, 936 / 960, 140 / 540],
  portal: [376 / 960, 352 / 540, 584 / 960, 482 / 540],
};

const dir = path.join(OUT, "views");
fs.rmSync(dir, { recursive: true, force: true });
fs.cpSync(path.join(NATIVE, "examples", "views"), dir, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) });
const shot = path.join(OUT, "views.png");
fs.rmSync(shot, { force: true });
console.log("views: examples/views, 30 frames at 960x540");
const r = spawnSync(PLAYER, [dir, "--headless", "--validation", "--frames", "30", "--width", "960", "--height", "540", "--tools", TOOLCHAIN,
  "--screenshot", shot], { env, encoding: "utf8", timeout: 600000, windowsHide: true });
const output = (r.stdout || "") + (r.stderr || "");
fs.writeFileSync(path.join(OUT, "views.log"), output);
const m = /SGPU_RESULT (\{.*\})/.exec(output);
const result = m ? JSON.parse(m[1]) : null;
check("player exits 0", r.status === 0, `exit ${r.status}`);
check("validation clean", result && result.validation_errors === 0, result ? result.validation_errors : "no result");
const errors = output.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/validation_errors/.test(l));
check("no errors logged", errors.length === 0, errors[0]);
check("a texture view slot", /texture slot \d+ = view 1 \(320x180/.test(output));
if (fs.existsSync(shot)) {
  const img = readPng(shot);
  const pct = v => `${(v * 100).toFixed(1)}%`;
  let v;
  v = share(img, "red", R.direct); check("direct: the Monitor shows view 0 (red set)", v > 0.25, pct(v));
  v = share(img, "green", R.texture); check("texture: the Feed Monitor shows view:1 (green set)", v > 0.2, pct(v));
  v = share(img, "green", R.pip); check("pip: the screen draw shows view:1 (green set)", v > 0.25, pct(v));
  v = share(img, "blue", R.portal); check("portal: the blue wall beyond the exit", v > 0.25, pct(v));
  v = share(img, "yellow", R.portal); check("portal: oblique near plane hides the blocker behind the exit", v < 0.002, pct(v));
  for (const k of ["red", "green", "blue", "yellow"]) {
    // outside every surface (with a margin) the main camera sees no coloured set
    let n = 0, hit = 0;
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const fx = x / img.width, fy = y / img.height;
        if (Object.values(R).some(q => fx > q[0] - 0.03 && fx < q[2] + 0.03 && fy > q[1] - 0.04 && fy < q[3] + 0.04)) continue;
        const i = (y * img.width + x) * 4;
        n++;
        if (kinds[k](img.data[i], img.data[i + 1], img.data[i + 2])) hit++;
      }
    check(`main: no ${k} outside the surfaces`, hit / n < 0.001, pct(hit / n));
  }
} else check("screenshot written", false);

// control: the same portal without its clip plane shows the blocker (so the check above means something)
{
  const scene = path.join(dir, "scene.json");
  fs.writeFileSync(scene, fs.readFileSync(scene, "utf8").replace(`"type": "Portal", "View": 2, "Exit": 41`, `"type": "Portal", "View": 2, "Exit": 41, "Clip": false`));
  const shot2 = path.join(OUT, "views-noclip.png");
  fs.rmSync(shot2, { force: true });
  const r2 = spawnSync(PLAYER, [dir, "--headless", "--validation", "--frames", "30", "--width", "960", "--height", "540", "--tools", TOOLCHAIN,
    "--screenshot", shot2], { env, encoding: "utf8", timeout: 600000, windowsHide: true });
  check("control run exits 0", r2.status === 0, `exit ${r2.status}`);
  if (fs.existsSync(shot2)) {
    const v = share(readPng(shot2), "yellow", R.portal);
    check("control: without the clip plane the blocker fills the portal", v > 0.5, `${(v * 100).toFixed(1)}%`);
  }
}
console.log(failed ? `views: ${failed} check(s) failed` : "views: all checks passed");
process.exit(failed ? 1 : 0);
