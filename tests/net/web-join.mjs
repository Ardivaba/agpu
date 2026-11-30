#!/usr/bin/env node
// Cross-platform check, seconds: a native macOS host (sgpu-player --headless --host) and a browser joiner (headless
// Chrome, the web export) by the host's join code. The page opens the host's own signalling (src/net/net_ws.c,
// WebSocket on the game port), then a WebRTC data channel to src/net/net_rtc.c; net.c runs its session over it.
//   node tests/net/web-join.mjs <web export dir of the same project> [--project examples/net-dots] [--seconds 20]
// Prints "SGPU_NET_WEB_JOIN {json}"; exit 0 when the browser is player 1 on the native host and both see 2 players.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch, serve } from "../../tools/web/browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
const project = opt("--project", "examples/net-dots");
const seconds = +opt("--seconds", "20");
const port = opt("--port", "27031");

const env = { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1" };
const host = spawn(path.join(ROOT, "build", "sgpu-player"), [project, "--headless", "--host", port, "--realtime", "--frames", String(60 * (seconds + 15)),
  "--width", "320", "--height", "180", "--name", "mac-host", "--event-log", path.join(dir, "host-events.txt")], { cwd: ROOT, env });
let out = "", room = null;
host.stdout.on("data", (d) => { out += d; const m = /SGPU_ROOM (\{.*\})/.exec(out); if (m && !room) room = JSON.parse(m[1]); });
host.stderr.on("data", (d) => { for (const l of String(d).split("\n")) if (/net|webrtc|error/i.test(l)) console.log("[host] " + l); });
for (let i = 0; i < 100 && !room; i++) await new Promise((r) => setTimeout(r, 100));
const result = { ok: false, room };
if (room) {
  const srv = await serve(dir);
  const browser = await launch({ width: 480, height: 270, protocolTimeout: 60000 });
  const page = await browser.newPage();
  page.on("console", async (m) => {
    let t = m.text();
    if (t.includes("JSHandle")) t = (await Promise.all(m.args().map((a) => a.evaluate((v) => (v && v.stack) || String(v)).catch(() => "?")))).join(" ");
    if (/net|error|fail/i.test(t)) console.log("[web] " + t);
  });
  page.on("pageerror", (e) => console.log("[web] page error: " + e.message));
  await page.goto(`${srv.url}/index.html?test=1&stats=1&nohud=1&join=${room.code}&name=chrome`);
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) {
    await new Promise((r) => setTimeout(r, 500));
    result.web = await page.evaluate(() => window.__runner ? { stats: window.__runner.stats, net: window.__runner.net } : null).catch(() => null);
    const s = result.web && result.web.stats;
    if (s && s.netRole === 2 && s.players >= 2) { result.ok = true; break; }
  }
  result.joinedMs = Date.now() - t0;
  await browser.close();
  srv.close();
}
host.kill();
await new Promise((r) => setTimeout(r, 300));
result.hostLog = out.split("\n").filter((l) => /joined|left|room/i.test(l));
console.log("SGPU_NET_WEB_JOIN " + JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
