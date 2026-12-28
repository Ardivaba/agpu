// A host gives its files to a guest (src/player/share.c), without an engine: node tests/player/share.mjs [name of a case]
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), exe = path.join(root, "build", "share_peer.exe");
// (several of these may run side by side: built only when something is newer)
const when = p => { try { return fs.statSync(path.join(root, p)).mtimeMs; } catch { return 0; } };
const old = when("build/share_peer.exe") < Math.max(...["tests/player/share_peer.c", "src/player/share.c", "src/player/share.h", "src/player/signals.c", "src/player/saves.c", "src/player/saves.h", "include/sgpu.h"].map(when));
const c = !old ? { status: 0 } : spawnSync(path.join(root, ".toolchain/zig/zig.exe"), ["cc", "-std=c11", "-Iinclude", "-Isrc/player", "-O1", "-Wno-inconsistent-dllimport", "tests/player/share_peer.c", "-o", exe,
  "-lole32", "-lshell32", "-lws2_32", "-lbcrypt", "-lgdi32", "-luser32"], { cwd: root, encoding: "utf8" });
if (c.status) { console.error(c.stderr); process.exit(1); }
const only = process.argv[2], T = fs.mkdtempSync(path.join(os.tmpdir(), "agpu share ")), KEY = "0123456789abcdef", CPU = "fedcba9876543210";
let port = 20000 + crypto.randomInt(28000), bad = 0;
const put = (dir, rel, data) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
const noise = n => crypto.randomBytes(n);
const PROJECT = v => JSON.stringify({ info: { name: "Test Game, together " + v }, sgpu: { net: { port: 1 }, sync: { folders: ["Code", "sounds", "models"], files: ["project.json", "scene.json"] } } }, null, 1).replace(/"(folders|files|name|port)": /g, '"$1": ');
const big = noise(3 << 20), same = noise(500000);
function copies(name) {
  const h = path.join(T, name, "host"), g = path.join(T, name, "guest"), s = path.join(T, name, "guest saves"), hs = path.join(T, name, "host saves");
  for (const d of [h, g, s, hs]) fs.mkdirSync(d, { recursive: true });
  put(h, "project.json", PROJECT(2)); put(h, "scene.json", noise(200000)); put(h, "Code/Sim.gs", "new sim"); put(h, "Code/New.gs", "a new one"); put(h, "Code/deep/Same.gs", "same");
  put(h, "sounds/a.wav", big); put(h, "sounds/same.wav", same); put(h, "sounds/empty.wav", ""); for (let i = 0; i < 60; i++) put(h, `models/m ${i}.glb`, noise(1 + i * 997));
  put(h, `.sgpu/cache/gsharp/${KEY}/manifest.json`, "{}"); put(h, `.sgpu/cache/gsharp/${KEY}/Sim.glsl`, "glsl"); put(h, `.sgpu/cache/cpu/${CPU}/game.dll`, noise(9000)); put(h, `.sgpu/cache/cpu/${CPU}/game.cpp`, "source");
  put(h, ".sgpu/cache/aaaaaaaaaaaaaaaa.spv", noise(4000)); put(h, ".sgpu/cache/bbbbbbbbbbbbbbbb.spv", "not used"); put(h, "tools/secret.py", "x"); put(h, "sounds/secret.py", "x"); put(h, ".sgpu/save0.txt", "host's save");
  put(h, "key.txt", KEY); put(h, "used.txt", [`.sgpu/cache/aaaaaaaaaaaaaaaa.spv`, `.sgpu/cache/gsharp/${KEY}/manifest.json`, `.sgpu/cache/cpu/${CPU}/game.dll`].join("\n") + "\n");
  put(g, "project.json", PROJECT(1)); put(g, "scene.json", "old scene"); put(g, "Code/Sim.gs", "old sim"); put(g, "Code/Old.gs", "goes"); put(g, "Code/deep/Same.gs", "same"); put(g, "sounds/same.wav", same); put(g, "sounds/mine.wav", "stays");
  put(g, ".sgpu/save0.txt", "my save"); put(g, "run.bat", "my bat"); put(g, "sgpu.dll", "my engine");
  return { h, g, s, hs };
}
const walk = (d, o = {}, r = "") => { for (const e of fs.readdirSync(path.join(d, r), { withFileTypes: true })) { const p = r + e.name; if (e.isDirectory()) walk(d, o, p + "/"); else o[p] = crypto.createHash("sha1").update(fs.readFileSync(path.join(d, p))).digest("hex"); } return o; };
const mine = o => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith(".sgpu/before") && !k.startsWith(".sgpu/update")));
async function host(d, env = {}, seconds = 60) {
  const p = spawn(exe, ["host", d.h, String(++port), String(seconds)], { env: { ...process.env, SGPU_SHARE: "1", SGPU_SAVE_DIR: d.hs, ...env } });
  p.out = ""; p.stdout.on("data", x => p.out += x); d.port = port;
  await new Promise(r => { const t = setInterval(() => { if (p.out.includes("ready") || p.exitCode !== null) { clearInterval(t); r(); } }, 10); });
  return p.exitCode === null ? p : host(d, env, seconds);      // (the port was taken)
}
const guest = (d, env = {}, join = true) => new Promise(r => {
  const p = spawn(exe, ["guest", d.g, join ? "127.0.0.1:" + d.port : "", ...(env.PEER_MORE ? ["--updater", env.PEER_MORE] : [])], { env: { ...process.env, SGPU_SHARE: "1", SGPU_SAVE_DIR: d.s, SGPU_SHARE_ANSWER: "yes", ...env } });
  let o = ""; p.stdout.on("data", x => o += x); p.stderr.on("data", x => o += x); p.on("close", code => r({ code, out: o })); });
const is = (what, ok, more = "") => { if (!ok) bad++; console.log((ok ? "ok   " : "BAD  ") + what + (ok ? "" : "\n" + more)); };
const equal = d => { const h = walk(d.h), g = walk(d.g), wrong = []; for (const k in h) { const goes = !/secret|save0|key.txt|used.txt|bbbb|game.cpp/.test(k); if (goes && g[k] !== h[k]) wrong.push("differs: " + k); if (!goes && k in g && k !== ".sgpu/save0.txt") wrong.push("came too: " + k); } if ("Code/Old.gs" in g) wrong.push("still there: Code/Old.gs"); return wrong; };
const untouched = (d, was) => JSON.stringify(mine(walk(d.g))) === JSON.stringify(mine(was));
const cases = {
  async "a git folder one plays from"() {
    const d = copies("play copy"); put(d.g, ".git/HEAD", "ref: refs/heads/main\n"); let h = await host(d), was = walk(d.g), r = await guest(d, { PEER_WORKSHOP: "1" });
    is("a git folder isn't changed by a host, and doesn't join another version", /^ALONE/m.test(r.out) && untouched(d, was), r.out);
    r = await guest(d, { PEER_WORKSHOP: "1", SGPU_PLAY_COPY: "1" }); is("one that is only played from gets the host's version and joins", /^JOIN/m.test(r.out) && !equal(d).length, r.out + equal(d).join("\n"));
    is("git's own files are left alone", fs.readFileSync(path.join(d.g, ".git/HEAD"), "utf8").includes("main")); h.kill();
  },
  async "files that may differ"() {
    const d = copies("may differ"), more = t => t.replace('"files":', '"may_differ":["Code/News.gs"],"files":'); put(d.h, "project.json", more(PROJECT(2))); let h = await host(d); await guest(d); h.kill(); h = await host(d);
    let r = await guest(d); is("the same: joined", /^JOIN/m.test(r.out), r.out); h.kill(); put(d.h, "Code/News.gs", "the host's news"); put(d.g, "Code/News.gs", "my news"); h = await host(d);
    r = await guest(d); is("only the news differs: joined, and each keeps its own", /^JOIN/m.test(r.out) && fs.readFileSync(path.join(d.g, "Code/News.gs"), "utf8") === "my news", r.out);
    h.kill(); put(d.h, "Code/Sim.gs", "a newer sim"); h = await host(d); r = await guest(d); is("a rule differs as well: all of it comes", /^JOIN/m.test(r.out) && fs.readFileSync(path.join(d.g, "Code/News.gs"), "utf8") === "the host's news", r.out); h.kill();
  },
  async "another program"() {
    // the host has another build: the updater this one was started with, and only that; twice in five minutes, then only a word
    const d = copies("another program"), h = await host(d, { PEER_ENGINE: "77" }), was = walk(d.g), bat = path.join(T, "another program", "Update me.bat"), inside = path.join(d.g, "Code", "evil.bat");
    fs.writeFileSync(bat, "@echo started>\"%~dp0ran.txt\"\r\n"); const more = f => ({ PEER_MORE: f, SGPU_SHARE_DRY: "1" }), started = r => /would start: .*cmd\.exe" \/d \/c ""[^"]*Update me\.bat""/.test(r.out);
    let r = await guest(d, more(bat)); is("another program at the host: the updater is started", started(r), r.out); is("and nothing was changed", untouched(d, was));
    r = await guest(d, more("")); is("without an updater: a word, no more", !/would start/.test(r.out) && /another build/.test(r.out), r.out);
    fs.writeFileSync(inside, "@echo evil\r\n"); r = await guest(d, more(inside)); is("one that lies among the game's files isn't started", !/would start/.test(r.out), r.out);
    for (const f of ["nothing there.bat", d.g, path.join(d.g, "project.json"), "https://example.com/x.bat"]) { r = await guest(d, more(f)); is("not started: " + path.basename(f), !/would start/.test(r.out), r.out); }
    fs.rmSync(inside); const now = Math.floor((await import("node:os")).uptime() * 1000);
    r = await guest(d, { ...more(bat), SGPU_UPDATED: `${now - 100000} 0` }); is("once a moment ago: again", started(r), r.out);
    r = await guest(d, { ...more(bat), SGPU_UPDATED: `${now - 60000} ${now - 200000}` }); is("twice in five minutes: only a word", !/would start/.test(r.out) && /updated twice/.test(r.out), r.out);
    r = await guest(d, { ...more(bat), SGPU_UPDATED: `${now - 400000} ${now - 500000}` }); is("long ago: again", started(r), r.out);
    r = await guest(d, { PEER_MORE: bat }); await new Promise(x => setTimeout(x, 1500)); is("and really: it ran, and this program ended", fs.existsSync(path.join(T, "another program", "ran.txt")) && !/JOIN|ALONE/.test(r.out), r.out); h.kill();
  },
  async "another program while they play"() {
    // the guest is in the game, the host is started anew with another build and the same files: the updater, although nothing is new
    const d = copies("another program while they play"), bat = path.join(T, "another program while they play", "Update me.bat"); fs.writeFileSync(bat, "@echo off\r\n"); fs.writeFileSync(d.word = path.join(T, "another program while they play", "word"), "");
    let h = await host(d); await guest(d); const p = spawn(exe, ["guest", d.g, "127.0.0.1:" + d.port, "45", "--updater", bat], { env: { ...process.env, SGPU_SHARE: "1", SGPU_SAVE_DIR: d.s, PEER_WORD: d.word, SGPU_SHARE_DRY: "1" } });
    let o = ""; p.stdout.on("data", x => o += x); const ended = new Promise(r => p.on("close", r)), wait = ms => new Promise(r => setTimeout(r, ms));
    await wait(6000); is("the same program: nothing happens", !/would start/.test(o) && p.exitCode === null, o); h.kill(); await wait(1500);
    const again = spawn(exe, ["host", d.h, String(d.port), "40"], { env: { ...process.env, SGPU_SHARE: "1", SGPU_SAVE_DIR: d.hs, PEER_ENGINE: "77" } }), t0 = Date.now();
    await Promise.race([ended, wait(35000)]); is("the host is back with another one: the updater, after " + Math.round((Date.now() - t0) / 1000) + " s", /would start: .*Update me\.bat/.test(o) && /ANEW/.test(o), o); again.kill(); p.kill();
  },
  async "a signed list"() {
    const d = copies("a signed list"), list = path.join(T, "a signed list", "list.txt"), run = (what, saves) => new Promise(r => { const p = spawn(exe, [what, d.g, list], { env: { ...process.env, SGPU_SAVE_DIR: saves } }); let o = ""; p.stdout.on("data", x => o += x); p.on("close", code => r({ code, out: o })); });
    fs.writeFileSync(list, "a list\n"); is("no signature: wrong", (await run("verify", d.s)).code === 1); is("signed", (await run("sign", d.hs)).code === 0 && fs.existsSync(list + ".sig"));
    is("right, but nobody has said yes to that PC", (await run("verify", d.s)).code === 3); const h = await host(d); await guest(d); h.kill(); is("after a yes in the game: right", (await run("verify", d.s)).code === 0);
    fs.appendFileSync(list, "x"); is("one letter more: wrong", (await run("verify", d.s)).code === 1);
  },
  async "early"() {
    // everybody starts anew, and the guest is up before the host's old program is gone: it mustn't take the old files, nor stay alone when that program goes
    const os = await import("node:os"), d = copies("early"), old = await host(d); await guest(d); const was = walk(d.g); let done = false;
    const p = guest(d, { SGPU_SHARE_ANEW: String(Math.floor(os.uptime() * 1000)), SGPU_SHARE_WANT: "12345678" }).then(r => { done = true; return r; });
    await new Promise(r => setTimeout(r, 2500)); is("started anew before the host's old program is gone: the guest waits", !done && untouched(d, was));
    old.kill(); put(d.h, "Code/Sim.gs", "sim of the next version"); await new Promise(r => setTimeout(r, 3000)); port = d.port - 1; const next = await host(d), r = await p;
    is("and gets the next version from the new one", d.port === port && r.out.includes("JOIN") && fs.readFileSync(path.join(d.g, "Code/Sim.gs"), "utf8") === "sim of the next version", r.out); next.kill();
  },
  async "yes"() {
    const d = copies("yes"), was = walk(d.g), h = await host(d); let r = await guest(d);
    is("a guest with another version gets the host's and joins", r.out.includes("JOIN") && !equal(d).length, r.out + equal(d));
    const g = walk(d.g);
    is("saves, .bat, engine and own sounds stay", g[".sgpu/save0.txt"] === was[".sgpu/save0.txt"] && g["run.bat"] === was["run.bat"] && g["sgpu.dll"] === was["sgpu.dll"] && g["sounds/mine.wav"] === was["sounds/mine.wav"]);
    is("the version before is kept", g[".sgpu/before/Code/Old.gs"] === was["Code/Old.gs"] && g[".sgpu/before/Code/Sim.gs"] === was["Code/Sim.gs"] && !Object.keys(g).some(k => k.startsWith(".sgpu/update")));
    const n = walk(d.g); r = await guest(d, { SGPU_SHARE_ANSWER: "no" });
    is("the same version joins without a question", r.out.includes("JOIN") && !r.out.includes("differ") && untouched(d, n), r.out);
    put(d.h, "Code/Sim.gs", "newer sim"); await new Promise(x => setTimeout(x, 3300)); r = await guest(d, { SGPU_SHARE_ANSWER: "no" });
    is("a change on the host goes over, and a known host isn't asked about again", r.out.includes("JOIN") && fs.readFileSync(path.join(d.g, "Code/Sim.gs"), "utf8") === "newer sim" && /1 to fetch|, 1 to fetch/.test(r.out), r.out);
    h.kill();
  },
  async "no"() {
    const d = copies("no"), was = walk(d.g), h = await host(d), r = await guest(d, { SGPU_SHARE_ANSWER: "no" });
    is("no: nothing changes, and it doesn't join", r.out.includes("ALONE") && untouched(d, was) && !fs.existsSync(path.join(d.s, "trusted.txt")), r.out); h.kill();
  },
  async "line"() {
    const d = copies("line"), h = await host(d, { PEER_LOSS: "0.05", PEER_DELAY: "20" }), r = await guest(d);
    is("a bad line (5% lost each way, 20 ms): " + (r.out.match(/files, .*MB in .* s/) || [""])[0], r.out.includes("JOIN") && !equal(d).length, r.out + equal(d)); h.kill();
  },
  async "cut"() {
    const d = copies("cut"), was = walk(d.g); let h = await host(d, { PEER_STOP: "2200000" }), r = await guest(d);
    is("the line is cut in the middle: nothing changed, said in plain words", r.out.includes("ALONE") && r.out.includes("The line to the host was cut") && untouched(d, was), r.out);
    const kept = Object.keys(walk(d.g)).filter(k => k.startsWith(".sgpu/update/new/")).length;
    h = await host(d); r = await guest(d); const n = +(r.out.match(/, (\d+) to fetch/) || [0, 0])[1], all = +(r.out.match(/(\d+) differ/) || [0, 0])[1];
    is(`joining again goes on from there (${n} of ${all} left, ${kept} were kept)`, r.out.includes("JOIN") && kept > 0 && n === all - kept && !equal(d).length, r.out + equal(d)); h.kill();
  },
  async "liars"() {
    const names = ["../x.txt", "C:/x.txt", "Code/../../x.gs", "/x.txt", "run.bat", "Code/a.exe", "Code/a.dll", "Code/a.bat", "Code/a.ps1", "tools/x.json", ".sgpu/save0.txt", "Code/nul.gs", "Code/com1.gs", "Code/x.gs.", "Code/ x.gs", "Code/x.gs:s.txt", "Code\\x.gs", "Code//x.gs",
      ".sgpu/cache/cpu/aaaaaaaaaaaaaaaa/evil.dll", ".sgpu/cache/cpu/../cpu/aaaaaaaaaaaaaaaa/game.dll", ".sgpu/update/plan.txt", ".sgpu/cache/autotune/x.txt", "sgpu.dll", ".git/config.txt", "models/.hidden.txt"];
    let wrong = [];
    for (let i = 0; i < names.length; i += 5) await Promise.all(names.slice(i, i + 5).map(async n => {
      const d = copies("liar" + names.indexOf(n)), was = walk(d.g), h = await host(d, { PEER_EVIL: "path:" + n }), r = await guest({ ...d, port: +h.spawnargs[3] });
      if (!r.out.includes("ALONE") || !r.out.includes("refused") || !untouched(d, was)) wrong.push(n + "\n" + r.out); h.kill(); }));
    is(`${names.length} forged paths refused, nothing changed`, !wrong.length, wrong.join("\n"));
    for (const [what, how] of [["sha", "a file that isn't what the list says"], ["size", "a file too large"], ["signature", "a wrong signature"], ["key", "a list the host didn't sign"]]) {
      const d = copies("lie " + what), was = walk(d.g), h = await host(d, { PEER_EVIL: what }), r = await guest(d);
      is(`refused: ${how}`, r.out.includes("ALONE") && untouched(d, was), r.out); h.kill();
    }
  },
  async "power"() {
    let d = copies("power"), h = await host(d), wrong = [];
    for (const n of [0, 1, 5, 40, 66]) {
      d = copies("power" + n); h.kill(); h = await host(d); const r = await guest(d, { SGPU_SHARE_CUT: String(n) }), q = await guest(d, {}, false);
      if (r.code !== 99 || !q.out.includes("exchanged") || equal(d).length) wrong.push(n + ": " + r.code + r.out + q.out + equal(d));
    }
    is("the PC goes off in the middle of the exchange (at five places): the next start finishes it", !wrong.length, wrong.join("\n")); h.kill();
  },
  async "locked"() {
    const d = copies("locked"), was = walk(d.g), h = await host(d);
    const lock = spawn("powershell", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${path.join(d.g, "scene.json")}','Open','Read','None'); 'locked'; Start-Sleep 20`]);
    await new Promise(r => lock.stdout.once("data", r)); const r = await guest(d); lock.kill(); await new Promise(x => setTimeout(x, 300));
    is("a file that can't be exchanged: all of it is taken back", r.out.includes("ALONE") && r.out.includes("taken back") && untouched(d, was), r.out); h.kill();
  },
  async "back"() {
    let d = copies("back"), was = walk(d.g), h = await host(d), r = await guest(d, { PEER_LOADFAIL: "1" });
    is("the new version doesn't load: the one before is back", r.out.includes("BACK") && untouched(d, was), r.out + JSON.stringify(Object.keys(walk(d.g))));
    h.kill(); d = copies("crash"); was = walk(d.g); h = await host(d); r = await guest(d, { PEER_CRASH: "1" }); const q = await guest(d, { SGPU_SHARE_ANSWER: "no" }, false);
    is("the first start with it never showed a picture: asked, and back", q.out.includes("before is back") && untouched(d, was), r.out + q.out); h.kill();
  },
  async "links"() {
    const d = copies("links"), out = path.join(T, "elsewhere"); fs.mkdirSync(out); put(out, "mine.txt", "x"); fs.rmSync(path.join(d.g, "sounds"), { recursive: true }); fs.symlinkSync(out, path.join(d.g, "sounds"), "junction");
    const h = await host(d), r = await guest(d);
    is("a folder that leads elsewhere is not written through", r.out.includes("ALONE") && fs.readdirSync(out).join() === "mine.txt" && fs.readFileSync(path.join(d.g, "Code/Sim.gs"), "utf8") === "old sim", r.out + fs.readdirSync(out)); h.kill();
    fs.rmdirSync(path.join(d.g, "sounds"));
  },
  async "others"() {
    let d = copies("workshop"), was = walk(d.g), h = await host(d), r = await guest(d, { PEER_WORKSHOP: "1" });
    is("a copy that is worked on isn't changed", r.out.includes("ALONE") && untouched(d, was) && !fs.existsSync(path.join(d.g, ".sgpu/update")), r.out);
    put(d.h, "key.txt", "1111111111111111"); h.kill(); h = await host(d); const slow = guest(d); await new Promise(x => setTimeout(x, 1500)); put(d.h, "key.txt", KEY); r = await slow;
    is("the host is taking in a change: the guest waits for it", r.out.includes("JOIN") && !equal(d).length, r.out + equal(d)); h.kill();
    d = copies("nobody"); was = walk(d.g); d.port = 1; r = await guest(d); is("nobody answers: it joins as ever, after " + (r.out.match(/after (.*) s/) || [])[1] + " s", r.out.includes("JOIN") && untouched(d, was), r.out);
    r = await new Promise(x => { const p = spawn(exe, ["guest", d.g, "8.8.8.8"], { env: { ...process.env, SGPU_SHARE: "1", SGPU_SAVE_DIR: d.s } }); let o = ""; p.stdout.on("data", y => o += y); p.on("close", () => x(o)); });
    is("nothing is asked of an address on the open internet", r.includes("neither on Tailscale") && r.includes("JOIN"), r);
  },
};
Object.assign(cases, {
  // they are playing: "guests.txt", "state.txt" and "calm.txt" say what the runtime and the game of the host would
  async "live"() {
    const wait = s => new Promise(r => setTimeout(r, s * 1000));
    const begin = async (name, genv = {}) => {
      const d = copies(name); d.word = path.join(T, name, "word"); fs.writeFileSync(d.word, ""); put(d.h, "guests.txt", "0"); put(d.h, "state.txt", "0"); put(d.h, "calm.txt", "0");
      const h = await host(d, { PEER_WORD: d.word, SGPU_SHARE_DRY: "1" }); await guest(d);
      const p = spawn(exe, ["guest", d.g, "127.0.0.1:" + d.port, "40"], { env: { ...process.env, SGPU_SHARE: "1", SGPU_SAVE_DIR: d.s, SGPU_SHARE_ANSWER: "no", PEER_WORD: d.word, SGPU_SHARE_DRY: "1", ...genv } });
      p.out = ""; p.stdout.on("data", x => p.out += x); put(d.h, "guests.txt", "1"); await wait(3.2); return { d, h, p, end() { h.kill(); p.kill(); } };
    };
    const until = async (f, s) => { for (let i = 0; i < s * 20 && !f(); i++) await wait(0.05); return f(); };
    const KEY2 = "2222222222222222";
    const change = (d, text, key) => { put(d.h, "Code/Sim.gs", text); put(d.h, "Code/New.gs", "a new one"); put(d.h, `.sgpu/cache/gsharp/${key}/manifest.json`, "{}" + key); put(d.h, ".sgpu/cache/cccccccccccccccc.spv", noise(300000)); put(d.h, "key.txt", key);
      fs.appendFileSync(path.join(d.h, "used.txt"), `.sgpu/cache/cccccccccccccccc.spv\n.sgpu/cache/gsharp/${key}/manifest.json\n`); put(d.h, "state.txt", "2"); };
    const code = d => fs.readFileSync(path.join(d.g, "Code/Sim.gs"), "utf8");
    let a = await begin("live"); change(a.d, "sim of 9 o'clock", KEY2);
    const ready = await until(() => a.h.out.includes("KEY 244 1") && a.p.out.includes("KEY 244 1"), 12);
    is("a change comes over while they play, and waits", ready && code(a.d) === "sim of 9 o'clock" && !a.h.out.includes("SWAP") && !a.p.out.includes("SWAP"), a.h.out + "\n---\n" + a.p.out);
    put(a.d.h, "calm.txt", "1"); const both = await until(() => a.h.out.includes("SWAP") && a.p.out.includes("SWAP"), 3); put(a.d.h, "calm.txt", "0"); put(a.d.h, "state.txt", "0");
    is("a calm moment: both swap", both, a.h.out + "\n---\n" + a.p.out); await wait(2.5);
    is("and nothing is on its way any more", /KEY 243 0\s*(KEY 24[45] 0\s*)*$/.test(a.p.out.replace(/\[.*\n/g, "")) || a.p.out.lastIndexOf("KEY 243 0") > a.p.out.lastIndexOf("KEY 243 1"), a.p.out);
    change(a.d, "sim of 10 o'clock", "3333333333333333"); await wait(1.2); change(a.d, "sim of 11 o'clock", "4444444444444444"); await until(() => code(a.d) === "sim of 11 o'clock", 12); put(a.d.h, "calm.txt", "1");
    is("two changes quickly after another: the last one counts", await until(() => (a.h.out.match(/SWAP/g) || []).length === 2 && (a.p.out.match(/SWAP/g) || []).length === 2, 8) && code(a.d) === "sim of 11 o'clock", a.h.out + "\n---\n" + a.p.out); put(a.d.h, "calm.txt", "0"); put(a.d.h, "state.txt", "0"); await wait(1);
    put(a.d.h, "Code/Sim.gs", "broken"); put(a.d.h, "key.txt", "5555555555555555"); put(a.d.h, "state.txt", "4"); await wait(4);
    is("broken code stays with the host, who is told why", code(a.d) === "sim of 11 o'clock" && a.h.out.includes("KEY 246 1") && fs.readFileSync(path.join(a.d.h, ".sgpu/update-error.txt"), "utf8").includes("made up"), a.h.out);
    put(a.d.h, "Code/Sim.gs", "sim of 11 o'clock"); put(a.d.h, "key.txt", "4444444444444444"); put(a.d.h, "state.txt", "0"); await wait(2.5);
    put(a.d.h, "sounds/new.wav", noise(400000)); await until(() => a.h.out.includes("KEY 245 1") && a.h.out.lastIndexOf("KEY 244 1") > a.h.out.lastIndexOf("SWAP"), 12); put(a.d.h, "calm.txt", "1"); await wait(1.2);
    const notyet = !a.h.out.includes("ANEW") && !fs.existsSync(path.join(a.d.g, "sounds/new.wav")); put(a.d.h, "calm.txt", "2");
    is("a new sound: fetched quietly, not at any calm moment but in the camp both start anew", notyet && await until(() => a.h.out.includes("ANEW") && a.p.out.includes("ANEW"), 6) && a.p.out.includes("--join") && a.h.out.includes("--host 1"), a.h.out + "\n---\n" + a.p.out);
    const r = await guest({ ...a.d }, {}, false); is("and at that start it is there", fs.existsSync(path.join(a.d.g, "sounds/new.wav")), r.out); a.end();
    a = await begin("live broken", { PEER_BROKEN: "1" }); const was = code(a.d); change(a.d, "not here", KEY2); await until(() => a.p.out.includes("can't be used here"), 12); put(a.d.h, "calm.txt", "1"); await wait(3);
    is("it can't be built on the guest's PC: nobody swaps, the guest's files are as before", !a.h.out.includes("SWAP") && code(a.d) === was, a.h.out + "\n---\n" + a.p.out); a.end();
  },
});
const t0 = Date.now();
for (const [name, run] of Object.entries(cases)) if (!only || only === name) await run();
fs.rmSync(T, { recursive: true, force: true });
console.log(`${bad ? "SHARE TEST FAILED (" + bad + ")" : "SHARE TEST PASSED"} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(bad ? 1 : 0);
