#!/usr/bin/env node
// What is the player's own and outlasts the game (project.json "save": { "own": [...] }, sg_game_save_own): a component's
// [Local] fields in a file of their own. Headless players on projects written into tests/ownfiles/out.
//
//   node tests/ownfiles/run.mjs        about half a minute
//
// afresh    "load": false: the run's file is written, but the next start begins with a new run; the player's own is back all the same
// round     1920 words, every bit of them, are back after a new start; a run's file beside them holds none of it
// guest     a player who joined keeps and gets its own; the host's stay the host's
// grown     a later version with more and longer rows finds every row again
// damaged   half a file, a foreign one: the fields as they begin, the file put aside, the game runs
// reset     the scene starts again: what was written is still there
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..", ".."), OUT = path.join(HERE, "out"), WIN = process.platform === "win32";
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(ROOT, "build", WIN ? "sgpu-player.exe" : "sgpu-player");
fs.rmSync(OUT, { recursive: true, force: true });
let failed = 0;
const check = (ok, what, more = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || !more ? "" : ": " + more}`); if (!ok) failed++; };

// Writes when the arrow is pressed, as a game would when the player says "save": a number that names the writer, and all
// kinds of bits behind it (not a number, minus zero, all ones)
// (one list, as components have it; [Shape] says that it is rows of so many words, as GPU#'s [Size( Rows * Words )] does)
const code = (rows, words) => `[Local, Shape(${rows}, ${words})] uint Kept[${rows * words}];
[State] int Run;
void OnFixedUpdate()
{
    Run++;
}
void OnUpdate()
{
    if (sgPlayerKeyPressed(iPlayer, SG_KEY_RIGHT) < 0.5) return;
    for (int r = 0; r < ${rows}; r++)
        for (int w = 0; w < ${words}; w++)
            Kept[r * ${words} + w] = w == 0 ? uint(1000 + iPlayer * 100 + r) : w == 1 ? 0x7FC00001u : w == 2 ? 0x80000000u : w == 3 ? 0xFFFFFFFFu : uint(r * 100000 + w) * 2654435761u;
}
`;
const wanted = (rows, words, player, inRows = rows, inWords = words) => {
  const all = [];
  for (let r = 0; r < rows; r++) for (let w = 0; w < words; w++)
    all.push(r >= inRows || w >= inWords ? 0 : w === 0 ? 1000 + player * 100 + r : w === 1 ? 0x7FC00001 : w === 2 ? 0x80000000 : w === 3 ? 0xFFFFFFFF : Math.imul(r * 100000 + w, 2654435761 | 0) >>> 0);
  return all;
};
function project(name, rows, words, more = {}) {
  const dir = path.join(OUT, name);
  fs.mkdirSync(path.join(dir, "Code"), { recursive: true });
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ info: { name: "Own Files" }, renderpass: [], sgpu: {
    tickRate: 60, players: 4, scene: "scene.json", components: "Code", net: { mode: "rollback", inputDelay: 1, rollbackWindow: 12, correction: "mismatch" },
    save: { file: "run.sav", every: 1, version: 1, only: ["Clock"], local: false, own: [{ file: "mine.sav", only: ["Mine"], every: 0.2, version: 1 }] }, ...more } }));
  fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify({ schema: 1, camera: { position: [0, 2, 6], target: [0, 0, 0], fov: 55 }, meshes: [],
    entities: [{ id: 1, name: "Mine", components: [{ type: "Mine" }] }, { id: 2, name: "Clock", components: [{ type: "Clock" }] }] }));
  fs.writeFileSync(path.join(dir, "Code", "Mine.glsl"), code(rows, words));
  fs.writeFileSync(path.join(dir, "Code", "Clock.glsl"), "[State] int Ticks;\nvoid OnFixedUpdate() { Ticks++; }\n");
  return dir;
}
function play(dir, saves, frames, { press = 0, reset = 0, args = [], env = {} } = {}) {
  const dump = path.join(OUT, `dump-${Math.random().toString(36).slice(2)}.json`), keys = press ? ["--input", `${press}:39:${WIN ? "DOWN" : 1};${press + 5}:39:${WIN ? "UP" : 0}` + (reset ? `;${reset}:78:${WIN ? "DOWN" : 1};${reset + 1}:78:${WIN ? "UP" : 0}` : "")] : [];
  return new Promise((resolve) => {
    const p = spawn(PLAYER, [dir, "--tools", path.join(ROOT, ".toolchain"), "--headless", "--realtime", "--width", "64", "--height", "64", "--frames", String(frames), "--save-dir", path.join(OUT, saves), "--dump-components", dump, ...keys, ...args],
      { windowsHide: true, env: { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1", ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    const t = setTimeout(() => p.kill(), 60000);
    p.on("close", (exit) => {
      clearTimeout(t);
      const all = fs.existsSync(dump) ? JSON.parse(fs.readFileSync(dump, "utf8")) : [], of = (type) => all.find((c) => c.type === type) || {};
      const find = (o, k) => (o && typeof o === "object" ? (k in o ? o[k] : Object.values(o).map((v) => find(v, k)).find((v) => v !== undefined)) : undefined);
      const kept = find(of("Mine"), "Kept");
      resolve({ exit, out, kept: Array.isArray(kept) ? kept.flat(3).map((v) => v >>> 0) : null, ticks: find(of("Clock"), "Ticks") });
    });
  });
}
const same = (a, b) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
const differs = (r, b) => `exit ${r.exit}, ${r.kept ? `${r.kept.length} words, first other at ${r.kept.findIndex((v, i) => v !== b[i])}` : "no fields in the dump"}\n${r.out.slice(-900)}`;
const file = (saves, name) => path.join(OUT, saves, name);
const folder = (name) => { fs.mkdirSync(path.join(OUT, name), { recursive: true }); return name; };

// ("load": false: a run's file that is written, and never put back)
const afreshSave = { file: "run.sav", every: 1, version: 1, only: ["Clock"], local: false, load: false, own: [{ file: "mine.sav", only: ["Mine"], every: 0.2, version: 1 }] };
const small = project("small", 40, 48), large = project("large", 50, 64), port = 27900 + Math.floor(Math.random() * 60);
async function afresh() {
  const dir = project("afresh", 40, 48), at = path.join(dir, "project.json"), p = JSON.parse(fs.readFileSync(at, "utf8")), s = folder("s-afresh"), all = wanted(40, 48, 0);
  p.sgpu.save = afreshSave; fs.writeFileSync(at, JSON.stringify(p));
  const first = await play(dir, s, 150, { press: 60 }), was = fs.existsSync(file(s, "run.sav")) ? fs.readFileSync(file(s, "run.sav")) : Buffer.alloc(0);
  check(was.includes("Clock") && first.ticks > 100, "afresh: the run's file is written", `${was.length} bytes, ticks ${first.ticks}`);
  const again = await play(dir, s, 60);
  check(again.ticks > 0 && again.ticks < 100, "afresh: the next start begins with a new run", `ticks ${again.ticks}`);
  check(same(again.kept, all), "afresh: the player's own is back all the same", differs(again, all));
  check(fs.existsSync(file(s, "run.sav.before")) && fs.readFileSync(file(s, "run.sav.before")).equals(was) && !fs.readFileSync(file(s, "run.sav")).equals(was), "afresh: the old run lies beside the new one");
}
async function round() {
  const s = folder("s-round"), all = wanted(40, 48, 0);
  const first = await play(small, s, 150, { press: 60 });
  check(same(first.kept, all), "round: written in the game", differs(first, all));
  const again = await play(small, s, 60);
  check(same(again.kept, all), "round: every bit is back after a new start", differs(again, all));
  const run = fs.existsSync(file(s, "run.sav")) ? fs.readFileSync(file(s, "run.sav")) : Buffer.alloc(0), mine = fs.existsSync(file(s, "mine.sav")) ? fs.readFileSync(file(s, "mine.sav")) : Buffer.alloc(0);
  check(run.includes("Clock") && !run.includes("Mine") && mine.includes("Mine") && !mine.includes("Clock"), "round: the run's file and the player's hold their own only", `${run.length} and ${mine.length} bytes`);
  check(again.ticks > 150, "round: the run goes on as before", `ticks ${again.ticks}`);
  // damaged and foreign files, on copies of these
  const good = mine;
  const spoil = async (name, bytes) => {
    const d = folder("s-" + name); fs.writeFileSync(file(d, "mine.sav"), bytes);
    const r = await play(small, d, 60), none = wanted(40, 48, 0, 0);
    check(r.exit === 0 && same(r.kept, none), `damaged: ${name}, the fields as they begin`, differs(r, none));
    check(fs.existsSync(file(d, "mine.sav.old")) && fs.readFileSync(file(d, "mine.sav.old")).equals(bytes), `damaged: ${name}, put aside whole`);
  };
  const grown = async () => {
    const d = folder("s-grown"); fs.writeFileSync(file(d, "mine.sav"), good);
    const r = await play(large, d, 60), more = wanted(50, 64, 0, 40, 48);
    check(same(r.kept, more), "grown: more and longer rows, every row at its place", differs(r, more));
  };
  await Promise.all([spoil("half", good.subarray(0, good.length >> 1)), spoil("foreign", Buffer.from("this is no save\n")), grown()]);
}
async function guest() {
  const h = folder("s-host"), g = folder("s-guest"), at = String(port), host = play(small, h, 420, { press: 200, args: ["--host", at] });
  await new Promise((r) => setTimeout(r, 1500));
  const first = await play(small, g, 240, { press: 150, args: ["--join", "127.0.0.1:" + at] }), all = wanted(40, 48, 1);
  check(same(first.kept, all), "guest: written by a guest", differs(first, all));
  check(fs.existsSync(file(g, "mine.sav")) && !fs.existsSync(file(g, "run.sav")), "guest: its own is kept, the host's run isn't");
  const hosts = await host;
  check(same(hosts.kept, wanted(40, 48, 0)), "guest: the host's is the host's", differs(hosts, wanted(40, 48, 0)));
  const again = await play(small, g, 60, { args: ["--join", "127.0.0.1:" + at] });
  check(same(again.kept, all), "guest: back at the next start, also while the host is away", differs(again, all));
}
async function reset() {
  const s = folder("s-reset"), all = wanted(40, 48, 0), r = await play(small, s, 170, { press: 60, reset: 100 });
  check(r.ticks < 120, "reset: the scene did start again", `ticks ${r.ticks}`);
  check(same(r.kept, all), "reset: what the player keeps is still there", differs(r, all));
}
await Promise.all([round(), afresh(), guest(), reset()]);
console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exit(failed ? 1 : 0);
