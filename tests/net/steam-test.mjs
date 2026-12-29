#!/usr/bin/env node
// Sessions through Steam (src/net/net_steam.c) against a stand-in for Valve's library (steam_fake.c), real players on this
// machine:   node tests/net/steam-test.mjs [NAME...] [--player FOLDER]
//   code      the joiner has only the room code; the room must be found on "Steam", entered, and the datagrams go through it
//   friend    the joiner takes the host's Steam id ("steam:<id>", what the list of friends' rooms hands out)
//   invited   the joiner's game is started by Steam: +connect_lobby <id>
//   none      Steam isn't running for the joiner: the code still works as an address on this network
//   wrong     a code nobody has: it says so, tries the network, and gives up with "not found"
//   nosteam   a friend's room, but Steam isn't running: it says so at once
//   full      the lobby is full: it says so at once
//   other     the joiner has another version of the game: it is told so and gives up after some seconds, though it would wait longer for a host
//   otherinvited  the same for a game that Steam started, which never gives up by itself: it isn't let in, the host plays on
//   direct    both are in one network (this PC): Steam only lets them find each other, the datagrams go straight
//   nodirect  the host tells where it is, but nobody answers there: over Steam, after two seconds
//   againdirect  again, for two who play straight
//   stranger  somebody who isn't in the lobby knocks: the host doesn't let them in
//   rough     5 % of the datagrams get lost, 50 to 66 ms each way
//   breaks    Steam loses the way between the two for two seconds: they find each other again and play on
//   kicked    the host's connection to Steam breaks, its lobby is gone: it opens another, the game goes on, and somebody new gets in
//   window    Steam's own window opens over the game and closes again (Shift + Tab): both times every key is let go, and they play on
//   again     the host's game is killed and started anew: the guest finds the new room by itself
// --player: the sgpu-player.exe and sgpu.dll of another build (an older one: which of these it doesn't pass).
// Prints "SGPU_NET_STEAM {json}"; exit 0 when all did. Not a minute: six at once, and a host ends with its guests.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..", "..");
if (process.platform !== "win32") { console.log("SGPU_NET_STEAM {\"skipped\":\"Windows only\"}"); process.exit(0); }
const args = process.argv.slice(2), at = args.indexOf("--player");
const folder = at >= 0 ? path.resolve(args.splice(at, 2)[1]) : path.join(ROOT, "build");
const out = path.join(ROOT, "build", "tests"), dll = path.join(out, "steam_fake.dll");
fs.mkdirSync(out, { recursive: true });
const b = spawnSync(path.join(ROOT, ".toolchain", "zig", "zig.exe"), ["cc", "-target", "x86_64-windows-gnu", "-shared", "-O1", "-Wall", "-Wno-deprecated-declarations", "-o", dll, path.join(HERE, "steam_fake.c"), "-lws2_32"], { stdio: "inherit" });
if (b.status !== 0) process.exit(1);
const project = path.join(HERE, "rollback_project"), another = path.join(out, "rollback_project_other");
fs.rmSync(another, { recursive: true, force: true }); fs.cpSync(project, another, { recursive: true, filter: (f) => path.basename(f) !== ".sgpu" });
{ const p = path.join(another, "project.json"); fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("Rollback Check", "Rollback Check, another version")); }      // (project.json, the scene and Code/ make a version)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const player = (id, dir, seconds, more, extra = {}) => {
  const env = { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1", SGPU_NET_STEAM: "809710", SGPU_NET_STEAM_DIRECT: "0", SGPU_STEAM_DLL: dll, FAKE_STEAM_ID: id, FAKE_STEAM_DIR: dir, SGPU_ROLLBACK_REPORT: "1", SGPU_SAVE_DIR: path.join(dir, "pc-" + id), ...extra };      // (a PC of its own: a host has one seat for each)
  fs.mkdirSync(env.SGPU_SAVE_DIR, { recursive: true });
  const p = spawn(path.join(folder, "sgpu-player.exe"), [extra.PROJECT ?? project, "--tools", path.join(ROOT, ".toolchain"), "--headless", "--realtime", "--width", "64", "--height", "36", "--frames", String(seconds * 60), "--dt", "0.0166667", ...more], { env });
  p.text = ""; p.stdout.on("data", (d) => p.text += d); p.stderr.on("data", (d) => p.text += d);
  p.done = new Promise((r) => p.on("close", r));
  const guard = setTimeout(() => p.kill(), (seconds + 25) * 1000);      // (one that hangs doesn't stay)
  p.done.then(() => clearTimeout(guard));
  return p;
};
const until = async (p, re, ms) => { for (let t = 0; t < ms; t += 50) { const m = re.exec(p.text); if (m) return m; await sleep(50); } return null; };
const said = async (p, re, ms) => !!await until(p, re, ms);
const last = (p, re, other) => Number([...p.text.matchAll(re)].at(-1)?.[1] ?? other);      // (a guest that goes into another room reports on each)
const checks = (p) => last(p, /"hash_checks":(\d+)/g, 0), wrong = (p) => last(p, /"hash_mismatches":(\d+)/g, -1);
const played = (p, least = 100) => checks(p) > least && wrong(p) === 0;

async function run(name) {
  const i = all.indexOf(name), port = String(27310 + i * 20), HOST = "765611900000001" + (10 + i), GUEST = "765611900000002" + (10 + i), THIRD = "765611900000003" + (10 + i);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "steam-fake-")), r = {}, all_players = [];
  const start = (...a) => { const p = player(...a); all_players.push(p); return p; };
  const rough = { FAKE_STEAM_LOSS: "0.05", FAKE_STEAM_DELAY: "50" };
  const hostFor = { breaks: 24, kicked: 26, again: 30, againdirect: 30 }[name] ?? 18;
  const host = start(HOST, dir, hostFor, ["--host", port], name === "rough" ? rough : name === "kicked" ? { FAKE_STEAM_KICK: "10000" } : name === "breaks" ? { FAKE_STEAM_BREAK: "9000:11000" } : name.endsWith("direct") ? { SGPU_NET_STEAM_DIRECT: "1" } : {});
  const code = (await until(host, /net: room ([A-Z0-9]+) \(/, 9000))?.[1];
  r.listed = !!await until(host, /is on Steam/, 5000);
  const lobby = fs.readdirSync(dir).find((f) => f.endsWith(".open"))?.split(".")[0] ?? "0";
  const join = (more, seconds = 8, extra = {}, who = GUEST) => start(who, dir, seconds, more, { SGPU_NET_JOIN_WAIT: "20", ...extra });
  const text = (re, p) => re.test(p.text);
  if (name === "code") { const g = join(["--join", code]); await g.done; r.found = text(/found on Steam/, g); r.link = text(/Steam connects us with .* directly/, g); r.checks = checks(g); r.ok = r.found && r.link && played(g); }
  else if (name === "friend") { const g = join(["--join", "steam:" + HOST]); await g.done; r.checks = checks(g); r.ok = played(g); }
  else if (name === "invited") { const g = join(["+connect_lobby", lobby]); await g.done; r.checks = checks(g); r.ok = played(g); }
  else if (name === "none") { const g = join(["--join", code], 8, { FAKE_STEAM_ID: "0" }); await g.done; r.checks = checks(g); r.ok = !text(/found on Steam/, g) && played(g); }
  else if (name === "wrong") { const g = join(["--join", "HHHH"], 11, { SGPU_NET_JOIN_WAIT: "9" }); await g.done; r.ok = text(/not on Steam, trying this network/, g) && text(/giving up/, g) && text(/net: joining failed \(reason 11\)/, g) && !checks(g); }
  else if (name === "nosteam") { const g = join(["--join", "steam:" + HOST], 4, { FAKE_STEAM_ID: "0" }); await g.done; r.ok = text(/net: joining failed \(reason 13\)/, g) && !checks(g); }
  else if (name === "full") { const g = join(["--join", code], 6, { FAKE_STEAM_ENTER: "4" }); await g.done; r.ok = text(/it is full/, g) && text(/net: joining failed \(reason 5\)/, g) && !checks(g); }
  else if (name === "other") {
    const g = join(["--join", code], 12, { PROJECT: another }), from = Date.now();
    r.told = !!await until(g, /runs another version of the game/, 9000); r.over = await said(g, /net: joining failed \(reason 7\)/, 11000) ? (Date.now() - from) / 1000 : null;
    await g.done; r.ok = r.told && !!r.over && !checks(g) && !text(/player 1 .*joined/, host);
  } else if (name === "otherinvited") {
    const g = join(["+connect_lobby", lobby], 12, { PROJECT: another, SGPU_NET_JOIN_WAIT: "0" });
    await g.done; r.link = text(/Steam connects us with/, g); r.ok = r.link && !checks(g) && !text(/player 1 .*joined/, host) && !text(/giving up/, g);
  }
  else if (name === "direct" || name === "nodirect") {
    const g = join(["--join", code], 11, { SGPU_NET_STEAM_DIRECT: "1", ...(name === "direct" ? {} : { SGPU_NET_NO_PUNCH: "1" }) }), from = Date.now();
    await until(g, name === "direct" ? /punched through to .* \(room Steam\)/ : /no way to them but Steam/, 9000); r.took = (Date.now() - from) / 1000;
    await g.done; r.checks = checks(g); r.straight = text(/punched through to/, g); r.ok = r.straight === (name === "direct") && text(name === "direct" ? /room Steam/ : /nobody answers at their addresses/, g) && played(g);
  }
  else if (name === "stranger") { const g = join(["--join", code], 8, { FAKE_STEAM_ENTER: "0", SGPU_NET_JOIN_WAIT: "0" }); await g.done; r.checks = checks(g); r.ok = !checks(g) && !text(/player 1 .*joined/, host) && await said(host, /is not in the room wanted in/, 6000); }
  else if (name === "window") { const g = join(["--join", code], 8, { FAKE_STEAM_WINDOW: "120" }); await g.done; r.let = [...g.text.matchAll(/window over the game opened or closed/g)].length; r.ok = r.let === 2 && !text(/window over the game/, host) && played(g); }
  else if (name === "rough") { const g = join(["--join", code], 11, rough); await g.done; r.checks = checks(g); r.ok = played(g, 200); }
  else if (name === "breaks") {
    const g = join(["--join", code], 18); await g.done;
    r.lost = text(/Steam lost the way/, host); r.checks = checks(g); r.ok = r.lost && played(g, 500);
  } else if (name === "kicked") {
    const g = join(["--join", code], 14);
    r.reopened = !!await until(host, /is on Steam[\s\S]*is on Steam/, 20000);
    const h = join(["--join", code], 6, {}, THIRD);
    await Promise.all([g.done, h.done]);
    r.checks = [checks(g), checks(h)]; r.ok = r.reopened && played(g, 500) && played(h);
  } else if (name === "again" || name === "againdirect") {
    const straight = name === "again" ? {} : { SGPU_NET_STEAM_DIRECT: "1" }, g = join(["--join", code], 22, { SGPU_NET_JOIN_WAIT: "0", ...straight });
    await until(host, /player 1 .*joined/, 10000); await sleep(1500);
    host.kill(); await host.done; await sleep(500);
    for (const f of fs.readdirSync(dir)) if (f === `${lobby}.in-${HOST}` || f === lobby + ".open" || f === lobby + ".agpu_code") fs.rmSync(path.join(dir, f));      // Steam notices that the program is gone; the guest is still in there
    const second = start(HOST, dir, 24, ["--host", port], straight), from = Date.now(), took = async (re, p, ms) => (await until(p, re, ms)) ? (Date.now() - from) / 1000 : null;
    [r.asked, r.open, r.back] = await Promise.all([took(/looking for its room again/, g, 20000), took(/is on Steam/, second, 20000), took(/player 1 .*joined/, second, 20000)]);      // (seconds after the host's new start)
    r.searched = name === "againdirect" || text(/looking for its room again/, g);      // (straight, the same address answers again)
    await g.done; r.checks = checks(g); r.ok = !!r.back && r.searched && played(g);
  }
  for (const p of all_players) p.kill();
  await Promise.all(all_players.map((p) => p.done));
  r.line = all_players.map((p) => /net: in all .*/.exec(p.text)?.[0].trim()).filter(Boolean);
  if (!r.ok) r.log = all_players.map((p) => p.text.split(/\r?\n/).filter((l) => /net:|rror|player:|ROLLBACK/.test(l)).slice(0, 25).map((l) => l.slice(0, 300)));
  fs.rmSync(dir, { recursive: true, force: true });
  return r;
}
const all = ["again", "kicked", "breaks", "code", "friend", "rough", "invited", "none", "wrong", "nosteam", "full", "other", "otherinvited", "direct", "nodirect", "againdirect", "stranger", "window"];
const names = args.length ? args : all, result = {}, waiting = [...names];
if (names.some((n) => !all.includes(n))) { console.error("there are: " + all.join(" ")); process.exit(1); }
await Promise.all(Array.from({ length: 6 }, async () => { for (let n; (n = waiting.shift());) result[n] = await run(n); }));      // (each with accounts of its own)
const good = names.every((n) => result[n].ok);
console.log("SGPU_NET_STEAM " + JSON.stringify({ ok: good, ...Object.fromEntries(names.map((n) => [n, result[n]])) }, null, 1));
process.exit(good ? 0 : 1);
