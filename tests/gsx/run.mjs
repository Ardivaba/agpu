#!/usr/bin/env node
// GSX end to end (docs/gsx.md): the compiler front end, then examples/gsx through the player with Vulkan
// validation on, driven by scripted input (--input: "F:p:X:Y" pointer, "F:1000:down" left button, "F:w:N" wheel notches).
//
//   node tests/gsx/run.mjs [--compiler]      --compiler: only the part that needs no GPU
//
//   compiler  .gsx lowers to GPU# and compiles; errors point at the .gsx line and column (a GPU# error inside an
//             {expression}, an unknown style, a tag that is never closed, a mount without Gsx.Begin); stylesheet
//             errors point at the .css
//   menu      the menu draws (title, cards), validation clean, no errors, nothing dropped
//   tabs      a click on the City tab: PalmCityUi.Page 0 -> 1 (onClick changes a field)
//   buy       a click on a car's price: Cash drops by the price (a handler in a keyed component of a loop)
//   settings  the Settings tab, a drag on the volume slider, a click on the Subtitles switch (inputs with onChange)
//   dialog    Quit opens the dialog (a layer over the page); Stay closes it (hook state, UseAnimation)
//   sign      a click through the world on the sign's button: Sign.Visits 1 (GSX on a world panel)
// Screenshots and logs: tests/gsx/out. Uses SGPU_TEST_PLAYER (default build/sgpu-player.exe) and the
// GPU# compiler from SGPU_GSC / build/gsharp.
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
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl"), SGPU_TOOL_DIR: TOOLCHAIN, SGPU_GSC: GSC };
const W = 1280, H = 720, S = H / 1080;   // UI units -> pixels
fs.mkdirSync(OUT, { recursive: true });

let failed = 0;
function check(name, cond, detail) {
  if (!cond) failed++;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}

// ---------------------------------------------------------------- compiler

function gsc(name, files, extra = []) {
  const dir = path.join(OUT, "compiler", name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  const r = spawnSync(GSC, ["--check", ...extra, ...Object.keys(files)], { cwd: dir, encoding: "utf8", windowsHide: true });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
const component = body => `public sealed class Panel : GpuComponent\n{\n${body}\n}\n`;

console.log("gsx: compiler");
{
  const code = path.join(NATIVE, "examples", "gsx", "Code");
  const files = Object.fromEntries(fs.readdirSync(code).filter(f => /\.(gsx|css)$/.test(f)).map(f => [f, fs.readFileSync(path.join(code, f), "utf8")]));
  const r = gsc("example", files);
  check("the example compiles", r.status === 0 && /sgGsxMount/.test(r.out), r.out.split("\n").find(l => /error/.test(l)));
  check("no warnings in the example", !/warning/.test(r.out), r.out.split("\n").find(l => /warning/.test(l)));

  const lowered = gsc("lowered", { "Panel.gsx": component(`\tElement Render() =>\n\t\t<div style={{ Padding = 8 }}>\n\t\t\t<span>Hi {1 + 2}</span>\n\t\t</div>;`) }, ["--lowered"]);
  check("an element lowers to Gsx.Open and setters", /Gsx\.Open\( Gsx\.K\.Box/.test(lowered.out) && /Gsx\.SetEdges\( Gsx\.N\.Padding/.test(lowered.out));
  check("the lowered file maps back with #line", /#line \(\d+,\d+\)-\(\d+,\d+\) "Panel\.gsx"/.test(lowered.out));
  check("a Render method gets its OnUpdate", /if \( Gsx\.Begin\(\) \) Gsx\.Mount\( Render\(\) \);/.test(lowered.out));

  const cases = [
    ["a GPU# error inside an expression is at its place in the .gsx",
      { "Panel.gsx": component(`\tElement Render() =>\n\t\t<div>\n\t\t\t<span>{Missing + 1}</span>\n\t\t</div>;`) }, /^Panel\.gsx:5:11: error: .*Missing/m],
    ["an unknown style names itself",
      { "Panel.gsx": component(`\tElement Render() => <div style={{ Wibble = 3 }} />;`) }, /^Panel\.gsx:3:36: error: 'Wibble' isn't a style property/m],
    ["a bad CSS value in a style is an error",
      { "Panel.gsx": component(`\tElement Render() => <div style={{ Width = "wide" }} />;`) }, /^Panel\.gsx:3:\d+: error: 'wide' isn't a length/m],
    ["a tag that is never closed",
      { "Panel.gsx": component(`\tElement Render() => <div><span>text</div>;`) }, /^Panel\.gsx:3:\d+: error: <\/div> closes <span>/m],
    ["a mount without Gsx.Begin",
      { "Panel.gsx": component(`\tElement Board() => <div />;\n\tprotected override void OnUpdate() { Ui.Begin(); Gsx.Mount( Board() ); Ui.End(); }`) }, /^Panel\.gsx:4:\d+: error: call Gsx\.Begin\(\)/m],
    ["a stylesheet error points at the .css",
      { "Panel.gsx": component(`\tElement Render() => <div class="box" />;`), "look.css": `.box {\n\tcolor: #12;\n}\n` }, /^look\.css:2:2: error: '#12' isn't a colour/m],
    ["a class without a rule is a warning",
      { "Panel.gsx": component(`\tElement Render() => <div class="ghost" />;`) }, /^Panel\.gsx:3:\d+: warning: no stylesheet rule for class 'ghost'/m],
    ["an unsupported selector is a warning, not a silent drop",
      { "Panel.gsx": component(`\tElement Render() => <div class="a" />;`), "look.css": `.a { color: #fff; }\n.a > .b { color: #000; }\n` }, /^look\.css:2:1: warning: selector '\.a > \.b' isn't supported/m],
  ];
  for (const [name, files_, expect] of cases) {
    const c = gsc(name.replace(/[^a-z]+/gi, "-").slice(0, 40), files_);
    check(name, expect.test(c.out), c.out.split("\n").find(l => /error|warning/.test(l)) ?? "no diagnostics");
  }

  const hooks = gsc("hooks", { "Panel.gsx": component(`\t[Local] public int Total;
\tstatic Element Row( string label, int index, Element children = default )
\t{
\t\tvar open = UseState( false );
\t\treturn <div class:open={open} onClick={() => open.Set( !open )}>{label} {index:D2} {children}</div>;
\t}
\tElement Render()
\t{
\t\tvar (count, setCount) = UseState( 0 );
\t\tvar glow = UseAnimation( count > 2 ? 1f : 0f, 6f );
\t\tUseEffect( () => { Total += count; }, [count] );
\t\tElement rows = default;
\t\tfor ( int i = 0; i < 3; i++ ) rows = Gsx.Append( rows, <Row key={i} label="Row" index={i} /> );
\t\treturn
\t\t\t<>
\t\t\t\t<button onClick={() => setCount( c => c + 1 )} style={{ Opacity = 0.5f + 0.5f * glow }}>Count {count}</button>
\t\t\t\t{count > 0 ? <b>some</b> : null}
\t\t\t\t{rows}
\t\t\t\t{for ( int i = 0; i < count; i++ ) <Row key={i} label="More" index={i}><i>!</i></Row>}
\t\t\t</>;
\t}`), "look.css": `.open { background: #234; }\nbutton:hover { background: #456; transition: 0.1s; }\n` });
  const drag = gsc("drag", { "Panel.gsx": component(`\t[Local] public int Held;
\t[Local] public Vector2 At;
\t[Property] public Texture Icons { get; set; } = "textures/items.png";
\tElement Render() =>
\t\t<div class="grid" onDrop={( item, at ) => { Held = item; At = at; }} onDragOver={( item, at ) => At = at}>
\t\t\t<div class="item" draggable={3} onContextMenu={at => Held = -1}>
\t\t\t\t<img src={Icons} uv={new Vector4( 0f, 0f, 0.5f, 0.5f )} />
\t\t\t</div>
\t\t\t{Gsx.Dragging && <div style={{ Position = "absolute", Left = Gsx.Pointer.x, Top = Gsx.Pointer.y }}>{Gsx.DragPayload}</div>}
\t\t</div>;`), "look.css": `.grid { grid: 68px 1px rgba(255, 255, 255, 0.1); }\n.grid:drag-over { border: 1px solid #fff; }\n.item:dragging { opacity: 0.3; }\n` });
  check("drag and drop, the right click, a grid and atlas icons compile", drag.status === 0 && /sgGsxDraggable\(/.test(drag.out) && /SG_GSX_I_DROP/.test(drag.out)
    && /SG_GSX_N_GRIDCELL/.test(drag.out) && /sgGsxSetUv\(/.test(drag.out), drag.out.split("\n").find(l => /error/.test(l)));
  check("hooks, keys, fragments, loops and children compile", hooks.status === 0, hooks.out.split("\n").find(l => /error/.test(l)));
  check("UseEffect runs on its dependencies", /sgGsxUseChanged\(/.test(hooks.out) && /sgGsxDep\(/.test(hooks.out));
  check("a setter with an updater reads the current value", /sgGsxSetState\(setCount, \(int\(setCount\.v\.x\) \+ 1\)\)/.test(hooks.out), hooks.out.split("\n").find(l => /sgGsxSetState\(setCount/.test(l)));
}

if (process.argv.includes("--compiler")) {
  console.log(failed ? `\ngsx: ${failed} check(s) FAILED` : "\ngsx: all compiler checks passed");
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------- the example through the player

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
    for (let x = 0; x < width; x++) {
      out[(y * width + x) * 4] = line[x * bpp]; out[(y * width + x) * 4 + 1] = line[x * bpp + 1];
      out[(y * width + x) * 4 + 2] = line[x * bpp + 2]; out[(y * width + x) * 4 + 3] = 255;
    }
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
const pct = v => `${(v * 100).toFixed(1)}%`;
const at = (x, y) => `${(x * S).toFixed(1)}:${(y * S).toFixed(1)}`;   // UI units -> a pointer position
const click = (frame, x, y) => `${frame}:p:${at(x, y)};${frame + 4}:1000:down;${frame + 6}:1000:up`;

// the example is copied once: its runs share the compiled shaders
const project = path.join(OUT, "project");
fs.rmSync(project, { recursive: true, force: true });
fs.cpSync(path.join(NATIVE, "examples", "gsx"), project, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) });
const signOnly = path.join(project, "sign.json");
{
  const scene = JSON.parse(fs.readFileSync(path.join(project, "scene.json"), "utf8"));
  scene.entities = scene.entities.filter(e => e.name !== "Menu");
  scene.camera = { position: [0, 1.8, 3.0], target: [0, 1.8, 0], fov: 60, near: 0.1, far: 500 };
  for (const e of scene.entities) if (e.name === "Sign") e.position = [0, 1.8, 0];
  fs.writeFileSync(path.join(project, "sign-scene.json"), JSON.stringify(scene));
  const manifest = JSON.parse(fs.readFileSync(path.join(project, "project.json"), "utf8"));
  manifest.sgpu.scene = "sign-scene.json";
  fs.writeFileSync(signOnly, JSON.stringify(manifest));
}

function run(name, { input = "", frames = 40, manifest = path.join(project, "project.json") } = {}) {
  const shot = path.join(OUT, `${name}.png`), dump = path.join(OUT, `${name}.json`);
  fs.rmSync(shot, { force: true });
  fs.rmSync(dump, { force: true });
  const args = [manifest, "--headless", "--frames", String(frames), "--width", String(W), "--height", String(H), "--tools", TOOLCHAIN,
    "--screenshot", shot, "--dump-components", dump, "--validation"];
  if (input) args.push("--input", input);
  const r = spawnSync(PLAYER, args, { env, encoding: "utf8", timeout: 900000, windowsHide: true });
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
const sand = (r, g, b) => r > 235 && g > 195 && b < 190 && r > b + 60;   // the title and headings
const teal = (r, g, b) => g > 190 && b > 160 && r < 140;                   // the accent
const dark = (r, g, b) => r < 60 && g < 80 && b < 90;

console.log(`gsx: examples/gsx at ${W}x${H}`);

{
  const r = run("menu", { frames: 30 });
  healthy("menu", r);
  check("menu: the ui module came on", /ui: on/.test(r.output));
  if (r.img) {
    check("menu: the title is drawn", share(r.img, [56, 50, 280, 52], sand) > 0.15, pct(share(r.img, [56, 50, 280, 52], sand)));
    check("menu: the page is two cards side by side", share(r.img, [700, 760, 600, 200], dark) > 0.9 && share(r.img, [1450, 600, 400, 300], dark) > 0.9);
    check("menu: the first car is selected (its border)", share(r.img, [84, 221, 252, 4], teal) > 0.2, pct(share(r.img, [84, 221, 252, 4], teal)));
    check("menu: the stat bars are filled", share(r.img, [1464, 300, 200, 6], teal) > 0.8);
  } else check("menu: screenshot", false);
  check("menu: on the garage page", r.comp("PalmCityUi").Page === 0, r.comp("PalmCityUi").Page);
  if (r.result) console.log(`  info: gpu_ms ${r.result.gpu_ms.toFixed(3)} with the menu`);
}
{
  const r = run("tabs", { input: click(10, 569, 76), frames: 30 });
  healthy("tabs", r);
  check("tabs: the City tab opens its page", r.comp("PalmCityUi").Page === 1, r.comp("PalmCityUi").Page);
}
{
  // the City page's list of 14 rows of 45 units in a box of 180: two notches of the wheel scroll it by four rows
  const r = run("scroll", { input: [click(10, 569, 76), `24:p:${at(1640, 700)}`, "30:w:-2", click(40, 1640, 683)].join(";"), frames: 60 });
  healthy("scroll", r);
  check("scroll: the wheel moved the list (the row clicked is the fifth)", r.comp("PalmCityUi").Event === 4, r.comp("PalmCityUi").Event);
  const still = run("scroll-elsewhere", { input: [click(10, 569, 76), `24:p:${at(600, 700)}`, "30:w:-2", click(40, 1640, 683)].join(";"), frames: 60 });
  check("scroll: the wheel away from the list leaves it", still.comp("PalmCityUi").Event === 0, still.comp("PalmCityUi").Event);
}
{
  const r = run("buy", { input: click(10, 477, 430), frames: 30 });
  healthy("buy", r);
  check("buy: the car's price left the wallet", r.comp("PalmCityUi").Cash === 12500 - 2600, r.comp("PalmCityUi").Cash);
  if (r.img) check("buy: the car shows OWNED where its price was", share(r.img, [366, 406, 226, 44], (r_, g, b) => r_ > 30 && r_ < 50 && g > 70 && b > 80) < 0.3);
}
{
  const r = run("settings", { input: [click(10, 689, 76), `24:p:${at(600, 250)}`, "28:1000:down", `32:p:${at(350, 250)}`, "36:1000:up", click(44, 1095, 324)].join(";"), frames: 64 });
  healthy("settings", r);
  const ui = r.comp("PalmCityUi");
  check("settings: the page", ui.Page === 2, ui.Page);
  check("settings: the slider follows the pointer", ui.Volume > 0.15 && ui.Volume < 0.35, ui.Volume);
  check("settings: the switch turns on", ui.Subtitles === true, ui.Subtitles);
  check("settings: the untouched values stay", ui.Music === true && Math.abs(ui.Sensitivity - 1.5) < 1e-3, `${ui.Music} ${ui.Sensitivity}`);
}
{
  // the Settings page's text field: a click takes the keyboard, the keys M I A M I are typed (P and O are the recorder's keys), the handler reads the text
  const keys = [77, 73, 65, 77, 73].map((k, i) => `${50 + i * 6}:${k}:down;${52 + i * 6}:${k}:up`).join(";");
  const r = run("text", { input: [click(10, 689, 76), click(30, 1440, 398), keys].join(";"), frames: 90 });
  healthy("text", r);
  const ui = r.comp("PalmCityUi");
  check("text: five characters were typed", ui.Typed === 5, ui.Typed);
  check("text: the handler read MIAMI and paid", ui.Redeemed === true && ui.Cash === 13000, `${ui.Redeemed} ${ui.Cash}`);
}
{
  const open = run("dialog", { input: click(10, 1815, 76), frames: 60 });
  healthy("dialog", open);
  if (open.img) {
    check("dialog: it is over the page", share(open.img, [704, 424, 512, 232], (r, g, b) => r < 40 && g > 35 && g < 70 && b > 45 && b < 80) > 0.6);
    check("dialog: the page behind it is veiled", share(open.img, [100, 240, 200, 100], (r, g, b) => r + g + b < 110) > 0.9);
  }
  const closed = run("dialog-closed", { input: [click(10, 1815, 76), click(40, 1009, 597)].join(";"), frames: 90 });
  healthy("dialog-closed", closed);
  if (closed.img) check("dialog: Stay closes it", share(closed.img, [100, 240, 200, 100], (r, g, b) => r + g + b < 110) < 0.5);
}
{
  const r = run("sign", { manifest: signOnly, input: `10:p:640:384;18:1000:down;20:1000:up`, frames: 40 });
  healthy("sign", r);
  check("sign: the button on the world panel is clicked through the world", r.comp("Sign").Visits === 1, r.comp("Sign").Visits);
}

console.log(failed ? `\ngsx: ${failed} check(s) FAILED` : "\ngsx: all checks passed");
process.exit(failed ? 1 : 0);
