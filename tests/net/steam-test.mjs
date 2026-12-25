#!/usr/bin/env node
// Sessions through Steam (src/net/net_steam.c) against a stand-in for Valve's library (steam_fake.c), two real players
// on this machine:   node tests/net/steam-test.mjs
//   code    the joiner has only the room code; the room must be found on "Steam" and the datagrams go through it
//   friend  the joiner takes the host's Steam id ("steam:<id>", what the list of friends' rooms hands out)
//   none    Steam isn't running for the joiner: the code still works as an address on this network
//   wrong   a code nobody has: it says so and goes on trying the network
// Prints "SGPU_NET_STEAM {json}"; exit 0 when all did.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..", "..");
if (process.platform !== "win32") { console.log("SGPU_NET_STEAM {\"skipped\":\"Windows only\"}"); process.exit(0); }
const out = path.join(ROOT, "build", "tests"), dll = path.join(out, "steam_fake.dll");
fs.mkdirSync(out, { recursive: true });
const b = spawnSync(path.join(ROOT, ".toolchain", "zig", "zig.exe"), ["cc", "-target", "x86_64-windows-gnu", "-shared", "-O1", "-Wall", "-Wno-deprecated-declarations", "-o", dll, path.join(HERE, "steam_fake.c"), "-lws2_32"], { stdio: "inherit" });
if (b.status !== 0) process.exit(1);
const project = path.join(HERE, "rollback_project");
const env = (id, dir) => ({ ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1", SGPU_NET_STEAM: "480", SGPU_STEAM_DLL: dll, FAKE_STEAM_ID: id, FAKE_STEAM_DIR: dir, SGPU_ROLLBACK_REPORT: "1" });
const player = (id, dir, seconds, more) => {
  const p = spawn(path.join(ROOT, "build", "sgpu-player.exe"), [project, "--tools", path.join(ROOT, ".toolchain"), "--headless", "--realtime", "--width", "64", "--height", "36", "--frames", String(seconds * 60), "--dt", "0.0166667", ...more], { env: env(id, dir) });
  p.text = ""; p.stdout.on("data", (d) => p.text += d); p.stderr.on("data", (d) => p.text += d); p.done = new Promise((r) => p.on("exit", r)); return p;
};
const until = async (p, re, ms) => { for (let t = 0; t < ms; t += 50) { const m = re.exec(p.text); if (m) return m; await new Promise((r) => setTimeout(r, 50)); } return null; };

async function run(name, i) {
  const port = 27310 + i * 20, HOST = "765611900000001" + (10 + i), GUEST = "765611900000002" + (10 + i);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "steam-fake-"));
  const host = player(HOST, dir, 22, ["--host", String(port)]);
  const code = (await until(host, /net: room ([A-Z0-9]+) \(/, 9000))?.[1];
  await until(host, /is on Steam/, 5000);
  const target = name === "friend" ? "steam:" + HOST : name === "wrong" ? "HHHH" : code;
  const join = player(name === "none" ? "0" : GUEST, dir, name === "wrong" ? 9 : 8, ["--join", target]);
  await Promise.all([host.done, join.done]);
  fs.rmSync(dir, { recursive: true, force: true });
  const checks = Number(/"hash_checks":(\d+)/.exec(join.text)?.[1] ?? 0), wrong = Number(/"hash_mismatches":(\d+)/.exec(join.text)?.[1] ?? -1);
  const steam = /found on Steam/.test(join.text), r = { code, listed: /is on Steam/.test(host.text), steam, checks, wrong };
  r.ok = !!code && r.listed && (name === "code" ? steam && checks > 100 && !wrong : name === "friend" ? checks > 100 && !wrong : name === "none" ? !steam && checks > 100 && !wrong : /not on Steam, trying this network/.test(join.text) && !checks);
  if (!r.ok) r.log = [host.text, join.text].map((t) => t.split(/\r?\n/).filter((l) => /net:|rror|ROLLBACK/.test(l)).slice(0, 12));
  return r;
}
const names = ["code", "friend", "none", "wrong"], result = {};
await Promise.all(names.map(async (n, i) => { result[n] = await run(n, i); }));      // (each with accounts of its own)
const good = names.every((n) => result[n].ok);
console.log("SGPU_NET_STEAM " + JSON.stringify({ ok: good, ...result }, null, 1));
process.exit(good ? 0 : 1);
