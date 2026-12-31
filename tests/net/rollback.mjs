#!/usr/bin/env node
// Builds and runs the rollback core test (src/net/rollback.c, tests/net/rollback_test.c) with the host C compiler:
//   node tests/net/rollback.mjs            the core: host + clients in one process over a simulated network (latency,
//                                          jitter, loss), simulated time: well under a second
//   node tests/net/rollback.mjs --jumps [COMMIT] [RUNS]   how often and how far a guest's own player is set to another place, with the core of COMMIT
//                                          (530a8bb) and with this one: the same machines, equally full at the same moments. Half a minute, processor only
//   node tests/net/rollback.mjs --engine   also the engine: two headless sgpu-players (build/sgpu-player, node build.mjs
//                                          first) run tests/net/rollback_project in rollback mode, host + client over
//                                          loopback for 7 s; the client's state is perturbed once; checks rollbacks,
//                                          hash compares, the mismatch and its healing (SGPU_ROLLBACK_REPORT lines); a guest or
//                                          a host whose programs come late; a guest that was there 20 s before the host
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(ROOT, "build", "tests");
fs.mkdirSync(OUT, { recursive: true });
const exe = path.join(OUT, process.platform === "win32" ? "rollback_test.exe" : "rollback_test");
const cc = process.env.CC || (process.platform === "win32" ? path.join(ROOT, ".toolchain", "zig", "zig.exe") : "cc");
const pre = cc.endsWith("zig.exe") ? ["cc"] : [];
if (process.argv.includes("--jumps")) {
  const rest = process.argv.slice(process.argv.indexOf("--jumps") + 1), commit = rest[0] || "530a8bb", runs = Number(rest[1]) || 2000;
  const old = path.join(OUT, "old"), was = spawnSync("git", ["show", commit + ":src/net/rollback.c"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
  if (was.status !== 0) { console.error("This folder doesn't know the commit " + commit + ": " + was.stderr); process.exit(1); }
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, "rollback.c"), was.stdout);
  const done = (cmd, args) => new Promise((ok) => { const c = spawn(cmd, args); let out = ""; c.stdout.on("data", d => out += d); c.stderr.on("data", d => out += d); c.on("close", code => ok({ code, out })); });
  const one = async (name, source) => {
    const file = path.join(OUT, "jumps_" + name + (process.platform === "win32" ? ".exe" : ""));
    const c = await done(cc, [...pre, "-std=c11", "-O2", "-Wall", "-Wextra", "-I" + path.join(ROOT, "src", "net"), source, path.join(HERE, "rollback_test.c"), "-o", file, ...(process.platform === "win32" ? [] : ["-lm"])]);
    if (c.code !== 0) { console.error(c.out); process.exit(1); }
    const r = await Promise.all([0, 1, 2, 3].map(who => done(file, ["--jumps", String(runs), "20", String(who)])));
    return r.flatMap(x => x.out.split(/\r?\n/)).filter(l => l.startsWith("JUMPS")).map(l => l.split(" ").slice(1).map(Number));
  };
  const [a, b] = await Promise.all([one("old", path.join(old, "rollback.c")), one("new", path.join(ROOT, "src", "net", "rollback.c"))]);
  if (a.length !== 4 || b.length !== 4) { console.error("a run broke off"); process.exit(1); }
  const say = (x, n = 1) => x.toFixed(n).padStart(9);
  console.log(`A host and a guest, ${runs} pretended games of 8 seconds each, played with both versions. All numbers but the last four are for one minute of play.`);
  ["nobody's PC is full", "the host's PC is full", "the guest's PC is full", "both PCs are full"].forEach((who, i) => {
    const o = a[i], n = b[i], line = (what, k, d) => console.log("  " + what.padEnd(66) + say(o[k], d) + say(n[k], d));
    console.log(`\n${who.toUpperCase().padEnd(68)}${commit.slice(0, 8).padStart(9)}${"this one".padStart(9)}`);
    line("the guest's own player is set to another place, times", 2);
    line("  up to 3 steps (one step: 1/60 s of walking)", 4);
    line("  4 to 9 steps", 5);
    line("  10 steps and more", 6);
    line("the guest is taken to another moment of the game, times", 7);
    line("the two PCs have counted differently, times", 8, 2);
    line("how far on average, steps", 9);
    line("the guest stands still and waits, % of the time", 11);
    line("the guest's own keys work later than usual, % of the time", 13);
    line("  and then by how many ticks", 14);
  });
  process.exit(0);
}
const b = spawnSync(cc, [...pre, "-std=c11", "-O2", "-g", "-Wall", "-Wextra", "-Werror", "-I" + path.join(ROOT, "src", "net"),
  path.join(ROOT, "src", "net", "rollback.c"), path.join(HERE, "rollback_test.c"), "-o", exe, ...(process.platform === "win32" ? [] : ["-lm"])],
  { stdio: "inherit" });
if (b.status !== 0) { console.error("build failed"); process.exit(1); }
// (each has time of its own that is only pretended, so they run beside each other)
const parts = [["", []], ["inputs bigger than a datagram", ["--big"]], ["128-byte key records, four players, a long round trip", ["--raw"]],
  ["joining a running game, reliable messages that come late, a guest that stands still", ["--join"]], ["two machines on a full PC: inputs that come later than the window", ["--slow"]],
  ["keys while the input delay jumps", ["--keys"]],
  ["what a correction is for: a late guest is never called a different one", ["--why"]],
  ["no picture ever goes back, on eleven lines and machines", ["--back", "16"]],
  ["three players, one drops out and comes back", ["--gone", "12"]]];
const ran = await Promise.all(parts.map(([, args]) => new Promise((done) => {
  const p = spawn(exe, args, { timeout: 60000 });
  let out = "";
  p.stdout.on("data", (d) => out += d);
  p.stderr.on("data", (d) => out += d);
  p.on("close", (code) => done({ code, out }));
})));
let ok = true;
ran.forEach((r, i) => { if (parts[i][0]) console.log("\n== " + parts[i][0]); process.stdout.write(r.out); if (r.code !== 0) { ok = false; console.log(`(exit ${r.code})`); } });

if (process.argv.includes("--engine")) {
  const player = path.join(ROOT, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
  const project = path.join(HERE, "rollback_project");
  const env = { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1", SGPU_ROLLBACK_REPORT: "1",
                SGPU_NET_SIM_LATENCY_MS: "40", SGPU_NET_SIM_JITTER_MS: "10", SGPU_NET_SIM_LOSS: "0.05" };
  const down = process.platform === "win32" ? "DOWN" : "1", up = process.platform === "win32" ? "UP" : "0";
  const keys = (list) => list.map(([f, k, d]) => `${f}:${k}:${d ? down : up}`).join(";");
  const hostIn = keys([[5, 39, 1], [50, 39, 0], [80, 37, 1], [150, 37, 0], [200, 39, 1], [230, 39, 0], [300, 37, 1], [310, 37, 0]]);
  const clientIn = keys([[10, 39, 1], [70, 39, 0], [90, 39, 1], [95, 39, 0], [160, 37, 1], [260, 37, 0], [270, 39, 1], [330, 39, 0]]);
  const port = String(27600 + Math.floor(Math.random() * 300));
  const common = ["--headless", "--realtime", "--width", "64", "--height", "64"];
  const run = (args, extra, most = 30000, what = project) => new Promise((resolve) => {
    const p = spawn(player, [what, ...common, ...args], { env: { ...env, ...extra } });
    let out = "";
    p.stdout.on("data", (d) => out += d);
    p.stderr.on("data", (d) => out += d);
    const t = setTimeout(() => p.kill(), most);
    p.on("close", (code) => { clearTimeout(t); resolve({ code, out }); });
  });
  console.log("\n== engine: host + client sgpu-players in rollback mode (40+-5 ms, 5% loss)");
  const host = run(["--frames", "480", "--host", port, "--input", hostIn], {});   // (it outlasts the client: a host's goodbye ends the session)
  await new Promise((r) => setTimeout(r, 1000));
  const client = run(["--frames", "360", "--join", "127.0.0.1:" + port, "--input", clientIn], { SGPU_ROLLBACK_PERTURB: "200:1:777" });
  // a guest and a host whose programs come late (a driver that takes minutes), beside the first pair
  const counting = path.join(HERE, "late_project"), tools = ["--tools", path.join(ROOT, ".toolchain")];
  const late = (n, held, frames) => {
    const slow = { SGPU_PROGRESSIVE: "1", SGPU_PROGRESSIVE_HOLD_MS: String(held.ms) }, at = String(+port + n);
    const first = run(["--frames", String(frames.host), "--host", at, "--input", hostIn, ...tools], held.who === "host" ? slow : {}, 90000, counting);
    const second = new Promise((r) => setTimeout(r, 1000)).then(() =>
      run(["--frames", String(frames.guest), "--join", "127.0.0.1:" + at, "--input", clientIn, ...tools], held.who === "guest" ? slow : {}, 90000, counting));
    return Promise.all([first, second]);
  };
  const lateGuest = late(300, { who: "guest", ms: 34000 }, { host: 2760, guest: 2460 });   // (30 s was once the longest it waited)
  const lateHost = late(301, { who: "host", ms: 8000 }, { host: 1200, guest: 1080 });
  // a guest whose game has run for longer than the host's: its own clock is ahead when it joins, and it has to go back to the host's
  const early = (n, ms, frames) => {
    const at = String(+port + n);
    const guest = run(["--frames", String(frames.guest), "--join", "127.0.0.1:" + at, "--input", clientIn, ...tools], {}, 90000, counting);
    const host = new Promise((r) => setTimeout(r, ms)).then(() => run(["--frames", String(frames.host), "--host", at, "--input", hostIn, ...tools], {}, 90000, counting));
    return Promise.all([host, guest]);
  };
  const earlyGuest = early(302, 20000, { host: 1500, guest: 2400 });
  // a guest whose program takes 8 s to end after its last picture: the host hears of it at once, not at the end of that
  const slowEnd = (() => {
    const at = String(+port + 303), when = {};
    const watch = (args, extra) => new Promise((resolve) => {
      const p = spawn(player, [counting, ...common, ...args, ...tools], { env: { ...env, ...extra } });
      p.stdout.on("data", (d) => { if (!when.left && /player 1 left/.test(d)) when.left = Date.now(); });
      p.stderr.on("data", (d) => { if (!when.left && /player 1 left/.test(d)) when.left = Date.now(); });
      const t = setTimeout(() => p.kill(), 60000);
      p.on("close", () => { clearTimeout(t); resolve(Date.now()); });
    });
    const first = watch(["--frames", "1500", "--host", at], {});
    const second = new Promise((r) => setTimeout(r, 1000)).then(() => watch(["--frames", "420", "--join", "127.0.0.1:" + at], { SGPU_EXIT_HOLD_MS: "8000" })).then((t) => { when.ended = t; });
    return Promise.all([first, second]).then(() => when);
  })();
  const [h, c] = await Promise.all([host, client]);
  const report = (o) => { const m = /SGPU_ROLLBACK (\{.*\})/.exec(o.out); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
  const hr = report(h), cr = report(c);
  const check = (cond, what) => { console.log(`  ${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) ok = false; };
  check(hr && cr, "both players printed a rollback report");
  if (hr && cr) {
    const R = cr.rollback, H = hr.rollback;
    console.log(`  host: tick ${H.tick} rollbacks ${H.rollbacks} corrections ${H.corrections}; client: tick ${R.tick} rollbacks ${R.rollbacks} ` +
                `(max depth ${R.max_depth}) hash checks ${R.hash_checks} mismatches ${R.hash_mismatches} corrections ${R.corrections} rtt ${R.rtt_ms} ms`);
    check(R.synchronized && R.role === 2, "the client synchronised from the host's first correction");
    check(R.hash_checks > 100, "the client compared its GPU state hashes with the host's");
    check(R.hash_mismatches >= 1 && cr.desync.length >= 1, "the injected desync was detected");
    check(cr.desync.length && cr.desync[cr.desync.length - 1].healed, "and healed by a correction (later hashes match)");
    check(R.hash_mismatches <= 2, "no other mismatches (deterministic game)");
    const d = cr.desync.find((x) => x.detail) || {};
    console.log(`  diagnosis: ${d.detail || "(none)"}`);
    check(/state word [01]:/.test(d.detail || ""), "the desync report names the state words the perturbation changed (word 1, folded into word 0)");
  }
  for (const [name, pair, line] of [["guest", await lateGuest, "connecting when all of the game runs"], ["host", await lateHost, "the game has loaded, others can join"]]) {
    console.log(`\n== engine: a ${name} whose programs come late`);
    const good = ok, r = report(pair[1]);
    ok = true;
    check(!!r, "the guest printed a rollback report");
    if (r) {
      const R = r.rollback;
      console.log(`  guest: tick ${R.tick} hash checks ${R.hash_checks} mismatches ${R.hash_mismatches} corrections ${R.corrections}`);
      check(pair[name === "guest" ? 1 : 0].out.includes(line), `it said "${line}"`);
      check(R.synchronized && R.hash_checks > 100, "the guest played with the host once both were ready");
      check(R.hash_mismatches === 0, "and never stood still between corrections");
    }
    if (!ok) console.log("--- host\n" + pair[0].out.slice(-3000) + "\n--- guest\n" + pair[1].out.slice(-3000));
    ok = ok && good;
  }
  {
    console.log("\n== engine: a guest that was there 20 s before the host");
    const pair = await earlyGuest, good = ok, r = report(pair[1]);
    ok = true;
    check(!!r, "the guest printed a rollback report");
    if (r) {
      const R = r.rollback;
      console.log(`  guest: tick ${R.tick} predicted ${R.predicted_ticks} hash checks ${R.hash_checks} mismatches ${R.hash_mismatches} corrections ${R.corrections} stalls ${R.stalls} offset ${R.time_offset_ms} ms`);
      check(R.synchronized && R.hash_checks > 100, "it played with the host");
      check(R.hash_mismatches === 0, "and the two were the same");
      check(R.predicted_ticks <= 12, "it runs at the host's tick, not at the one it came with");
    }
    if (!ok) console.log("--- host\n" + pair[0].out.slice(-3000) + "\n--- guest\n" + pair[1].out.slice(-3000));
    ok = ok && good;
  }
  {
    const when = await slowEnd, before = when.left ? (when.ended - when.left) / 1000 : 0;
    console.log("\n== engine: a guest whose program takes 8 s to end");
    check(before > 6, `the host heard that it left ${before.toFixed(1)} s before the program was gone`);
  }
  if (!ok) { console.log("--- host\n" + h.out.slice(-3000) + "\n--- client\n" + c.out.slice(-3000)); }
}
process.exit(ok ? 0 : 1);
