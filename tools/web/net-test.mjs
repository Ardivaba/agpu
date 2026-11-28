// Multiplayer smoke test: a host and a client in two headless browsers, connected through WebRTC. Signalling goes
// through a local stand-in for the Firebase Realtime Database REST API (PUT + EventSource streaming, the subset
// js/net.js uses), so the deployed code path is the one tested.
//   node tools/web/net-test.mjs <export dir> [--seconds 30]
// Prints "SGPU_WEB_NET {json}" (players the host and the client see, roles); screenshots next to the export.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { launch, serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
const seconds = +opt("--seconds", "30");

// ---- a fake Realtime Database: a JSON tree, PUT to set, GET (event-stream) to listen
const tree = {};
const listeners = [];
const get = (p) => p.reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), tree);
const set = (p, v) => { let o = tree; for (const k of p.slice(0, -1)) o = (o[k] ||= {}); o[p[p.length - 1]] = v; };
const db = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const p = u.pathname.replace(/\.json$/, "").split("/").filter(Boolean).map(decodeURIComponent);
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, PUT, OPTIONS");
  res.setHeader("access-control-allow-headers", "*");
  if (req.method === "OPTIONS") { res.end(); return; }
  if (req.method === "PUT") {
    let body = "";
    req.on("data", d => body += d);
    req.on("end", () => {
      const v = JSON.parse(body || "null");
      set(p, v);
      for (const l of listeners) {
        if (p.length < l.p.length || l.p.some((k, i) => p[i] !== k)) continue;
        l.res.write(`event: put\ndata: ${JSON.stringify({ path: "/" + p.slice(l.p.length).join("/"), data: v })}\n\n`);
      }
      res.end(JSON.stringify(v));
    });
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  res.write(`event: put\ndata: ${JSON.stringify({ path: "/", data: get(p) ?? null })}\n\n`);
  const l = { p, res };
  listeners.push(l);
  req.on("close", () => listeners.splice(listeners.indexOf(l), 1));
});
await new Promise(r => db.listen(0, "127.0.0.1", r));
const dbUrl = `http://127.0.0.1:${db.address().port}`;
const netJson = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-net-")), "net.json");
fs.writeFileSync(netJson, JSON.stringify({ databaseURL: dbUrl }));

const srv = await serve(dir, { extra: { "/net.json": netJson } });
const open = async (who, query) => {
  const browser = await launch({ width: 640, height: 360 });
  const page = await browser.newPage();
  page.on("console", (m) => { const t = m.text(); if (/sgpu|net|error/i.test(t)) console.log(`[${who}] ${t}`); });
  await page.goto(`${srv.url}/index.html?test=1&stats=1&nohud=1&${query}`);
  return { browser, page };
};
const host = await open("host", "host=1&name=Host");
let room = null;
for (let i = 0; i < 1200 && !room; i++) {
  room = await host.page.evaluate(() => window.__runner && window.__runner.room);
  if (!room) await new Promise(r => setTimeout(r, 250));
}
const result = { ok: false, room };
if (room) {
  const client = await open("client", `join=${room}&name=Client`);
  const read = (p) => p.evaluate(() => window.__runner ? { frame: window.__runner.frame, stats: window.__runner.stats, net: window.__runner.net } : null);
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) {
    await new Promise(r => setTimeout(r, 1000));
    result.host = await read(host.page);
    result.client = await read(client.page);
    const h = result.host, c = result.client;
    result.ok = !!(h && c && h.stats && c.stats && h.stats.players >= 2 && c.stats.players >= 2 && c.stats.netRole === 2);
    if (result.ok) break;
  }
  await host.page.screenshot({ path: path.join(dir, "net-host.png") });
  await client.page.screenshot({ path: path.join(dir, "net-client.png") });
  await client.browser.close();
}
await host.browser.close();
srv.close();
db.close();
console.log("SGPU_WEB_NET " + JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
