#!/usr/bin/env node
// Internet play without a third party, short loopback check: the developer's signalling server (Node or
// `sgpu-player --signal`), a native host registered on it, and a native joiner by the 6-letter room. The joiner must
// get through by UDP hole punching (both sides probe the other's public + LAN endpoint the server saw), not WebRTC.
// Also: the server's STUN binding answers with the sender's address (the ICE candidate source for browser peers).
//   node tests/net/punch-test.mjs [--server node|player] [--seconds 15] [--relay]
// --relay: the joiner may not punch or use WebRTC (SGPU_NET_NO_PUNCH, SGPU_NET_NO_WEBRTC: a symmetric NAT), so it must
// get in through the server's relay (SG_NET_PATH_RELAY).
// Prints "SGPU_NET_PUNCH {json}"; exit 0 when the joiner punched through and the host saw it join.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import dgram from "node:dgram";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const which = opt("--server", "node");
const seconds = +opt("--seconds", "15");
const port = +opt("--port", "27161");
const env = { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1", SGPU_NET_SERVER: `127.0.0.1:${port}` };
const procs = [];
const result = { ok: false, server: which };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = which === "node"
  ? spawn(process.execPath, [path.join(ROOT, "tools", "net", "signal-server.mjs"), "--port", String(port), "--host", "127.0.0.1", "--quiet"], { env })
  : spawn(path.join(ROOT, "build", "sgpu-player"), ["--signal", String(port), "--frames", String(60 * (seconds + 20))], { env });
procs.push(server);
let sout = "";
server.stdout.on("data", (d) => { sout += d; });
for (let i = 0; i < 50 && !/SGPU_SIGNAL/.test(sout); i++) await sleep(100);

// STUN binding against the server's UDP port
result.stun = await new Promise((resolve) => {
  const s = dgram.createSocket("udp4");
  const req = Buffer.alloc(20);
  req.writeUInt16BE(0x0001, 0); req.writeUInt32BE(0x2112a442, 4); crypto.randomBytes(12).copy(req, 8);
  const t = setTimeout(() => { s.close(); resolve(null); }, 2000);
  s.on("message", (m) => {
    clearTimeout(t);
    const okType = m.readUInt16BE(0) === 0x0101 && m.subarray(8, 20).equals(req.subarray(8, 20)) && m.readUInt16BE(20) === 0x0020;
    const p = m.readUInt16BE(26) ^ 0x2112, ip = (m.readUInt32BE(28) ^ 0x2112a442) >>> 0;
    resolve(okType ? { address: [ip >>> 24, (ip >>> 16) & 255, (ip >>> 8) & 255, ip & 255].join("."), port: p, mine: s.address().port } : null);
    s.close();
  });
  s.bind(0, "127.0.0.1", () => s.send(req, port, "127.0.0.1"));
});

const run = (args, tag, sink) => {
  const p = spawn(path.join(ROOT, "build", "sgpu-player"), ["examples/net-dots", "--headless", "--realtime", "--width", "160", "--height", "90", ...args], { cwd: ROOT, env });
  procs.push(p);
  p.stderr.on("data", (d) => { sink.text += d; for (const l of String(d).split("\n")) if (/net:/.test(l)) console.log(`[${tag}] ${l}`); });
  return p;
};
const host = { text: "" }, joiner = { text: "" };
run(["--host", "27171", "--frames", String(60 * (seconds + 5)), "--name", "mac-host"], "host", host);
let room = null;
for (let i = 0; i < 80 && !room; i++) { const m = /room ([A-Z0-9]{6}) on/.exec(host.text); room = m && m[1]; if (!room) await sleep(100); }
result.room = room;
if (room) {
  await sleep(300);   /* the host's UDP registration */
  const relay = argv.includes("--relay");
  if (relay) { env.SGPU_NET_NO_PUNCH = "1"; env.SGPU_NET_NO_WEBRTC = "1"; }
  run(["--join", room, "--frames", String(60 * seconds), "--name", "mac-joiner", "--event-log", "/dev/null"], "joiner", joiner);
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) {
    await sleep(250);
    result.punched = /punched through to/.test(joiner.text) || (relay && /relayed by/.test(joiner.text));
    result.joined = /player 1 \(mac-joiner\) joined/.test(host.text);
    result.webrtc = /trying WebRTC/.test(joiner.text);
    if (result.punched && result.joined) {
      result.ms = Date.now() - t0;
      await sleep(1500);   /* the session keeps running over that path */
      result.stillIn = !/player 1 left/.test(host.text);
      result.ok = result.stillIn;
      break;
    }
  }
}
for (const p of procs) p.kill();
result.ok = result.ok && !!result.stun;
console.log("SGPU_NET_PUNCH " + JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
