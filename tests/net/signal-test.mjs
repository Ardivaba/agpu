#!/usr/bin/env node
// Browser host + native joiner through the developer's own signalling server, seconds, loopback:
//   node tests/net/signal-test.mjs <web export of net-dots> [--server node|player] [--browser-joiner] [--seconds 20]
// 1. the signalling server: tools/net/signal-server.mjs (--server node) or `sgpu-player --signal` (--server player)
// 2. a headless Chrome hosts a room on it (?host=1&server=ws://127.0.0.1:PORT)
// 3. a native macOS player joins that room by its 6-letter code (SGPU_NET_SERVER=127.0.0.1:PORT): WebRTC through the
//    server's signalling, then net.c over the data channel. With --browser-joiner a second page joins too.
// Prints "SGPU_NET_SIGNAL {json}"; exit 0 when the browser host sees every joiner.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch, serve } from "../../tools/web/browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
const which = opt("--server", "node");
const seconds = +opt("--seconds", "20");
const port = +opt("--port", "27141");
const env = { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1" };
const procs = [];
const result = { ok: false, server: which };

const server = which === "node"
  ? spawn(process.execPath, [path.join(ROOT, "tools", "net", "signal-server.mjs"), "--port", String(port), "--host", "127.0.0.1"], { env })
  : spawn(path.join(ROOT, "build", "sgpu-player"), ["--signal", String(port), "--frames", String(60 * (seconds + 20))], { env });
procs.push(server);
let sout = "";
server.stdout.on("data", (d) => { sout += d; });
server.stderr.on("data", (d) => process.stdout.write("[server] " + d));
for (let i = 0; i < 50 && !/SGPU_SIGNAL/.test(sout); i++) await new Promise((r) => setTimeout(r, 100));
result.serverUp = /SGPU_SIGNAL/.test(sout);

const srv = await serve(dir);
const browser = await launch({ width: 480, height: 270, protocolTimeout: 60000 });
const open = async (who, query) => {
  const page = await browser.newPage();
  page.on("console", (m) => { const t = m.text(); if (/net|error/i.test(t)) console.log(`[${who}] ${t}`); });
  page.on("pageerror", (e) => console.log(`[${who}] page error: ${e.message}`));
  await page.goto(`${srv.url}/index.html?test=1&stats=1&nohud=1&server=${encodeURIComponent(`ws://127.0.0.1:${port}/sgpu`)}&${query}`);
  return page;
};
const stats = (p) => p.evaluate(() => window.__runner ? { room: window.__runner.room, stats: window.__runner.stats } : null).catch(() => null);
const host = await open("web-host", "host=1&name=web-host");
let room = null;
for (let i = 0; i < 100 && !room; i++) { const s = await stats(host); room = s && s.room; if (!room) await new Promise((r) => setTimeout(r, 200)); }
result.room = room;
let native = null, nout = "";
if (room) {
  native = spawn(path.join(ROOT, "build", "sgpu-player"), ["examples/net-dots", "--headless", "--join", room, "--realtime", "--frames", String(60 * (seconds + 5)),
    "--width", "320", "--height", "180", "--name", "mac-joiner"], { cwd: ROOT, env: { ...env, SGPU_NET_SERVER: `127.0.0.1:${port}` } });
  procs.push(native);
  native.stderr.on("data", (d) => { nout += d; for (const l of String(d).split("\n")) if (/net|webrtc/i.test(l)) console.log("[native] " + l); });
  const want = argv.includes("--browser-joiner") ? 3 : 2;
  if (want === 3) await open("web-joiner", `join=${room}&name=web-joiner`);
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) {
    await new Promise((r) => setTimeout(r, 500));
    const s = await stats(host);
    result.host = s && s.stats;
    if (s && s.stats && s.stats.players >= want) { result.ok = true; result.joinedMs = Date.now() - t0; break; }
  }
  result.nativeJoined = /player \d+ \(mac-joiner\) joined/.test(nout) || /connected/.test(nout);
}
await browser.close();
srv.close();
for (const p of procs) p.kill();
console.log("SGPU_NET_SIGNAL " + JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
