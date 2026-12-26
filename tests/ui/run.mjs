#!/usr/bin/env node
// The GPU UI kit end to end through the player (examples/ui-kit, Vulkan validation on), driven by scripted
// input (--input: "F:p:X:Y" pointer, "F:1000:down" left button, "F:KEY:down" keys):
//
//   node tests/ui/run.mjs
//
//   menu      the main menu draws (title pixels, the UI module came on), validation clean, no errors
//   click     the pointer on "Play" and a click: GameUi.Page 0 -> 2, Plays 1 (a button driven by input changes state)
//   keyboard  Down, Down, Enter opens Settings (Page 1); dragging the Volume slider sets 0.25; clicking the Music
//             toggle turns it off
//   hud       the HUD with Tab held: the scoreboard and the minimap (a view camera's feed) are on screen
//   kiosk     a click through the world on the kiosk's world-space button: Kiosk.Presses 1
//   unused    a project without UI (examples/views) leaves the module idle
//   compiler  gsc rejects Ui calls in draw methods; strings and formats compile
// Screenshots: tests/ui/out/*.png. Uses SGPU_TEST_PLAYER (default build/sgpu-player.exe) and the GPU#
// compiler from SGPU_GSC / build/gsharp.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", "sgpu-player.exe");
const GSC = process.env.SGPU_GSC || path.join(NATIVE, "..", "build", "gsharp", "gsc.exe");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl"), SGPU_TOOL_DIR: TOOLCHAIN };
const W = 1280, H = 720, S = H / 1080;   // UI units -> pixels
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
// share of pixels in a rect of UI units (1080 tall) matching a test
function share(img, [x, y, w, h], test) {
  let n = 0, hit = 0;
  for (let py = Math.round(y * S); py < Math.round((y + h) * S); py++)
    for (let px = Math.round(x * S); px < Math.round((x + w) * S); px++) {
      const i = (py * img.width + px) * 4;
      n++;
      if (test(img.data[i], img.data[i + 1], img.data[i + 2])) hit++;
    }
  return n ? hit / n : 0;
}
const white = (r, g, b) => r > 220 && g > 220 && b > 220;
const pct = v => `${(v * 100).toFixed(1)}%`;

// one run of a copy of the example: page to start on, scripted input, frames
function run(name, { page = 0, input = "", frames = 40, project = "ui-kit", validation = true } = {}) {
  const dir = path.join(OUT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(NATIVE, "examples", project), dir, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) });
  if (project === "ui-kit") {
    const scene = path.join(dir, "scene.json");
    fs.writeFileSync(scene, fs.readFileSync(scene, "utf8").replace(`"StartPage": 0`, `"StartPage": ${page}`));
  }
  const shot = path.join(OUT, `${name}.png`), dump = path.join(OUT, `${name}.json`);
  fs.rmSync(shot, { force: true });
  fs.rmSync(dump, { force: true });
  const args = [dir, "--headless", "--frames", String(frames), "--width", String(W), "--height", String(H), "--tools", TOOLCHAIN,
    "--screenshot", shot, "--dump-components", dump];
  if (validation) args.push("--validation");
  if (input) args.push("--input", input);
  const r = spawnSync(PLAYER, args, { env: { ...env, SGPU_GSC: GSC }, encoding: "utf8", timeout: 600000, windowsHide: true });
  const output = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(OUT, `${name}.log`), output);
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  const result = m ? JSON.parse(m[1]) : null;
  const errors = output.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/validation_errors/.test(l));
  const comps = fs.existsSync(dump) ? JSON.parse(fs.readFileSync(dump, "utf8")) : [];
  return { status: r.status, output, result, errors, img: fs.existsSync(shot) ? readPng(shot) : null, comp: t => comps.find(c => c.type === t) || {} };
}
function healthy(name, r) {
  check(`${name}: player exits 0`, r.status === 0, `exit ${r.status}`);
  check(`${name}: validation clean`, r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
  check(`${name}: no errors logged`, r.errors.length === 0, r.errors[0]);
}
const at = (x, y) => `${(x * S).toFixed(1)}:${(y * S).toFixed(1)}`;   // UI units -> a pointer position

console.log(`ui: examples/ui-kit at ${W}x${H}`);

// menu
{
  const r = run("menu", { frames: 30 });
  healthy("menu", r);
  check("menu: the ui module came on", /ui: on \(3 fonts/.test(r.output));
  if (r.img) {
    const v = share(r.img, [140, 160, 520, 100], white);
    check("menu: the title is drawn (white Poppins letters)", v > 0.15, pct(v));
    const b = share(r.img, [140, 420, 420, 78], (r_, g, b_) => r_ > 30 && r_ < 70 && b_ > 40 && b_ < 90);
    check("menu: the Play button's box", b > 0.5, pct(b));
  } else check("menu: screenshot", false);
  check("menu: still on page 0", r.comp("GameUi").Page === 0, r.comp("GameUi").Page);
  if (r.result) console.log(`  info: gpu_ms ${r.result.gpu_ms.toFixed(3)} with the menu`);
}

// click: the pointer onto Play (rect 140, 420, 420 x 78), press, release
{
  const r = run("click", { input: `10:p:${at(350, 459)};12:1000:down;14:1000:up`, frames: 30 });
  healthy("click", r);
  const g = r.comp("GameUi");
  check("click: Play was clicked: Page 0 -> 2", g.Page === 2, g.Page);
  check("click: Plays counted once", g.Plays === 1, g.Plays);
  check("click: the screen UI kept the click from the world kiosk behind it", r.comp("Kiosk").Presses === 0, r.comp("Kiosk").Presses);
}

// keyboard: Down (focus shows on Play), Down (Settings), Enter; then drag Volume and click Music
{
  const r = run("keyboard", {
    input: `10:40:down;11:40:up;13:40:down;14:40:up;16:13:down;17:13:up;` +
      `25:p:${at(560.2, 462)};27:1000:down;29:1000:up;` +
      `33:p:${at(500, 648)};35:1000:down;37:1000:up;40:p:${at(1500, 900)}`,
    frames: 50,
  });
  healthy("keyboard", r);
  const g = r.comp("GameUi");
  check("keyboard: Down, Down, Enter opened Settings (Page 1)", g.Page === 1, g.Page);
  check("keyboard: the Volume slider was dragged to 0.25", Math.abs(g.Volume - 0.25) < 1e-4, g.Volume);
  check("keyboard: the Music toggle was clicked off", g.Music === false, g.Music);
  check("keyboard: the keys drove only the menu (the world kiosk never had the keyboard)", r.comp("Kiosk").Presses === 0, r.comp("Kiosk").Presses);
}

// hud: playing, Tab held from frame 5 (scoreboard)
{
  const r = run("hud", { page: 2, input: "5:9:down", frames: 45 });
  healthy("hud", r);
  if (r.img) {
    const sb = share(r.img, [580, 410, 760, 330], (r_, g, b_) => r_ < 45 && g < 45 && b_ < 55);
    check("hud: the scoreboard panel", sb > 0.4, pct(sb));
    const t = share(r.img, [600, 425, 330, 50], white);
    check("hud: its title text", t > 0.05, pct(t));
    // the minimap: a view feed, not the panel colour: varied pixels inside it
    const map = [1080 * W / H - 340, 40, 300, 300];
    let lo = 255, hi = 0;
    for (let y = 60; y < 300; y += 7) for (let x = map[0] + 20; x < map[0] + 280; x += 7) {
      const i = (Math.round(y * S) * r.img.width + Math.round(x * S)) * 4, v = r.img.data[i + 1];
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    check("hud: the minimap shows the map camera's feed", hi - lo > 40 && hi > 120, `green ${lo}..${hi}`);
    const hp = share(r.img, [62, 106, 300, 26], (r_, g, b_) => g > 150 && r_ < 120);
    check("hud: the health bar (green)", hp > 0.2, pct(hp));
  } else check("hud: screenshot", false);
  if (r.result) console.log(`  info: gpu_ms ${r.result.gpu_ms.toFixed(3)} with the HUD + scoreboard`);
}

// kiosk: the world panel's button, clicked through the world (HUD page: nothing on screen over it)
{
  const r = run("kiosk", { page: 2, input: `10:p:322:333;12:1000:down;14:1000:up`, frames: 30 });
  healthy("kiosk", r);
  const k = r.comp("Kiosk");
  check("kiosk: the world-space button was pressed through the world", k.Presses === 1, k.Presses);
}

// unused: a project without UI keeps the module idle
{
  const r = run("unused", { project: "views", frames: 20 });
  check("unused: player exits 0", r.status === 0, `exit ${r.status}`);
  check("unused: the ui module stays off", !/ui: on/.test(r.output));
}

// compiler: rules and strings
{
  const dir = path.join(OUT, "gsc");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const bad = path.join(dir, "Bad.gs"), good = path.join(dir, "Good.gs");
  fs.writeFileSync(bad, `public sealed class Bad : GpuComponent\n{\n\t[Draw( After = Stage.Lighting )]\n\tColor Hud( in ScreenPixel px ) { Ui.Begin(); Ui.End(); return px.Color; }\n}\n`);
  fs.writeFileSync(good, `public sealed class Good : GpuComponent\n{\n\t[Local] float T = 3.25f;\n\tstatic readonly string[] Names = { "a", "b" };\n` +
    `\tprotected override void OnUpdate()\n\t{\n\t\tstring s = $"{T:F1} {(int)T:D3} {T:P0} {Names[1]} " + 7 + T.ToString( "F2" );\n\t\ts += "!";\n` +
    `\t\tUi.Begin(); Ui.Text( new Rect( 0, 0, 100, 40 ), s.Length > 3 ? s.ToUpper() : Format.Time( T ) ); Ui.End();\n\t}\n}\n`);
  const b = spawnSync(GSC, ["--check", bad], { encoding: "utf8" });
  check("compiler: Ui in a draw method is an error", /the UI runs in OnUpdate/.test((b.stdout || "") + (b.stderr || "")));
  const g = spawnSync(GSC, ["--check", good], { encoding: "utf8" });
  const gout = (g.stdout || "") + (g.stderr || "");
  fs.writeFileSync(path.join(dir, "Good.out.txt"), gout);
  check("compiler: strings, interpolation and formats compile", g.status === 0 && !/error/.test(gout), gout.split("\n").find(l => /error/.test(l)));
  check("compiler: pieces are appended in place: {T:F1} -> _X(T, 1, ..), {x:D3} -> _I(x, 3, ..), {T:P0} -> _A(sgTextPercent)",
    /_text\d+_X\(T, 1, 0u\)/.test(gout) && /_text\d+_I\(int\(T\), 3, 0u\)/.test(gout) && /_text\d+_A\(sgTextPercent\(T, 0\)\)/.test(gout));
}

console.log(failed ? `ui: ${failed} FAILED` : "ui: all passed");
process.exit(failed ? 1 : 0);
