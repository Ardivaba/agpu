#!/usr/bin/env node
// Scenes ("sgpu.scenes", sg_game_load_scene, sgLoadScene / GPU# Scene.Load): examples/scenes run headless with scripted
// Space presses. Output in tests/scenes/out/.
//
//   node tests/scenes/run.mjs                        native
//   node tests/scenes/run.mjs --web [--runtime DIR]  also in headless Chrome: a web export of the same example
//                                                           (DIR: a web runtime build, default web/build)
//
// start    the game starts in the scene "sgpu.scene" names; Scene.Index says so
// switch   a press loads the other scene a few frames later, and the game starts over in it: the counter component
//          has lived only since then, started once, and sees the new index
// back     a second press returns to the first scene, again from a clean start
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const TOOLS = path.join(NATIVE, ".toolchain");
const EXAMPLE = path.join(NATIVE, "examples", "scenes");

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

function run(name, frames, input) {
  const dump = path.join(OUT, name + ".json");
  const args = [EXAMPLE, "--tools", TOOLS, "--headless", "--frames", String(frames), "--width", "640", "--height", "360",
    "--screenshot", path.join(OUT, name + ".png"), "--dump-components", dump, "--validation"];
  if (input) args.push("--input", input);
  const r = spawnSync(PLAYER, args, { encoding: "utf8" });
  const out = (r.stdout || "") + (r.stderr || "");
  const result = /SGPU_RESULT (\{.*\})/.exec(out);
  if (!result || !fs.existsSync(dump)) throw new Error(`${name}: the player failed\n${out}`);
  const stats = JSON.parse(result[1]);
  if (stats.validation_errors) throw new Error(`${name}: ${stats.validation_errors} Vulkan validation error(s)\n${out}`);
  const counter = JSON.parse(fs.readFileSync(dump, "utf8")).find(c => c.type === "Counter");
  return { counter, loads: (out.match(/scene \d+ '[^']*' loaded/g) || []).length };
}

// the same run in the browser: the export in OUT/web, the page's log and component dump
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const WEBTOOLS = path.join(NATIVE, "tools", "web");
const node = (script, args) => spawnSync(process.execPath, [path.join(WEBTOOLS, script), ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
function exportWeb() {
  const src = path.join(OUT, "project"), web = path.join(OUT, "web");
  fs.cpSync(EXAMPLE, src, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) });
  const runtime = opt("--runtime") ? ["--runtime", path.resolve(opt("--runtime"))] : [];
  const r = node("export.mjs", ["--game", src, "--out", web, "--compile", "--fresh", "--tools", ...runtime]);
  if (r.status !== 0) throw new Error(`web: the export failed\n${r.stdout}\n${r.stderr}`);
  return web;
}
function runWeb(web, name, frames, input) {
  const dump = path.join(OUT, "web-" + name + ".json");
  const args = [web, "--frames", String(frames), "--dt", "0.0166667", "--size", "640x360", "--dump", dump, "--shot", path.join(OUT, "web-" + name + ".png")];
  if (input) args.push("--input", input);
  const r = node("run.mjs", args);
  const out = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(OUT, "web-" + name + ".log"), out);
  if (r.status !== 0 || !fs.existsSync(dump)) throw new Error(`web ${name}: the page failed, see ${path.join(OUT, "web-" + name + ".log")}\n${out.split("\n").filter(l => /error|SGPU_WEB_RESULT/i.test(l)).join("\n").slice(0, 3000)}`);
  const counter = JSON.parse(fs.readFileSync(dump, "utf8")).find(c => c.type === "Counter");
  return { counter, loads: (out.match(/scene \d+ '[^']*' loaded/g) || []).length };
}

const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + detail}`); if (!ok) failures.push(name); };
try {
  const a = run("start", 90);
  check("start", a.counter.Ticks === 90 && a.counter.SceneSeen === 0 && a.loads === 0, JSON.stringify(a));
  const b = run("switch", 90, "30:32:1;31:32:0");
  // the request travels through the event ring: the new scene's first tick is a few frames after the press
  check("switch", b.loads === 1 && b.counter.SceneSeen === 1 && b.counter.Starts === 1 && b.counter.Ticks >= 50 && b.counter.Ticks <= 59, JSON.stringify(b));
  const c = run("back", 200, "30:32:1;31:32:0;120:32:1;121:32:0");
  check("back", c.loads === 2 && c.counter.SceneSeen === 0 && c.counter.Starts === 1 && c.counter.Ticks >= 70 && c.counter.Ticks <= 79, JSON.stringify(c));
} catch (e) {
  console.log(String(e.message || e));
  failures.push("run");
}
// The browser: Scene.Load's request comes back through the event ring's readback, which the web build read after the
// frame had emptied the ring (vkweb: a copy into readback memory was taken at the end of the submission), so no GPU
// event ever arrived and the scene never changed.
if (argv.includes("--web")) {
  try {
    const web = exportWeb();
    const a = runWeb(web, "start", 90);
    check("web start", a.counter.Ticks === 90 && a.counter.SceneSeen === 0 && a.loads === 0, JSON.stringify(a));
    const b = runWeb(web, "switch", 90, "30:32:1;31:32:0");
    check("web switch", b.loads === 1 && b.counter.SceneSeen === 1 && b.counter.Starts === 1 && b.counter.Ticks >= 50 && b.counter.Ticks <= 59, JSON.stringify(b));
    const c = runWeb(web, "back", 200, "30:32:1;31:32:0;120:32:1;121:32:0");
    check("web back", c.loads === 2 && c.counter.SceneSeen === 0 && c.counter.Starts === 1 && c.counter.Ticks >= 70 && c.counter.Ticks <= 79, JSON.stringify(c));
  } catch (e) {
    console.log(String(e.message || e));
    failures.push("web");
  }
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(", ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
