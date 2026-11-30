// A web client of the editor's multiplayer session (editor-rs/crates/agpu-editor/src/multiplayer.rs, teammate
// editor-net): the served web export in headless Chrome (never a window, muted), joining with ?join=ADDRESS.
//   node editor-rs/tools/net/web-client.mjs --url http://localhost:8080 --join 127.0.0.1:27015 [--name N]
//        [--size 384x216] [--shot out.png] [--every 0.5] [--latency MS] [--loss 0..1]
// Writes the page's picture to --shot every --every seconds and prints, about twice a second,
//   AGPU_NET_CLIENT {"status": "...", "debug": {...}}   (debug: the page's sg_net_debug_json when it has one)
// Ends on SIGTERM / SIGINT / stdin closing, closing the browser.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { launch } = await import(path.join(here, "../../../tools/web/browser.mjs"));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const url = opt("--url");
const join = opt("--join", "");
const name = opt("--name", "web");
const [width, height] = opt("--size", "384x216").split("x").map(Number);
const shot = opt("--shot", "");
const every = +opt("--every", "0.5") * 1000;
const say = (o) => console.log("AGPU_NET_CLIENT " + JSON.stringify(o));
if (!url) { say({ status: "no --url (serve the web export first)" }); process.exit(2); }

process.env.SGPU_BROWSER_ARGS = [process.env.SGPU_BROWSER_ARGS || "", "--mute-audio"].join(" ").trim();
const browser = await launch({ width, height, protocolTimeout: 60000 });
let closing = false;
const close = async (code = 0) => { if (closing) return; closing = true; try { await browser.close(); } catch { } process.exit(code); };
process.on("SIGTERM", () => close(0));
process.on("SIGINT", () => close(0));
process.stdin.on("end", () => close(0));
process.stdin.resume();

const page = await browser.newPage();
const cdp = await page.createCDPSession();
// network conditions of the whole page (WebRTC included): the editor's preset for this client
const latency = +opt("--latency", "0"), loss = +opt("--loss", "0");
if (latency || loss) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: latency * 2, downloadThroughput: -1, uploadThroughput: -1, packetLoss: loss * 100 }).catch(() => { });
let last = "";
page.on("console", (m) => { const t = m.text(); if (/net|join|error/i.test(t)) last = t.slice(0, 160); });
page.on("pageerror", (e) => { last = "page error: " + e.message.slice(0, 160); });
const target = new URL(url);
if (join) target.searchParams.set("join", join);
target.searchParams.set("name", name);
say({ status: "loading " + target.href });
await page.goto(target.href, { waitUntil: "load" }).catch((e) => say({ status: "could not load: " + e.message }));

let tick = 0;
for (;;) {
  await new Promise((r) => setTimeout(r, every));
  if (closing) break;
  try {
    if (shot) { await page.screenshot({ path: shot + ".tmp.png" }); fs.renameSync(shot + ".tmp.png", shot); }
    if (++tick % Math.max(1, Math.round(500 / every)) === 0) {
      const info = await page.evaluate(() => {
        const g = window.__runner;
        let debug = null;
        try { debug = g && g.netDebug ? g.netDebug() : null; } catch { }
        const s = g && g.net && g.net.status;
        return { debug, state: s ? `${s.role || "client"} ${s.state}` : (g ? "running" : "loading") };
      }).catch(() => ({ state: "page busy" }));
      say({ status: last && !/connected/.test(info.state) ? `${info.state}: ${last}` : info.state, ...(info.debug ? { debug: info.debug } : {}) });
    }
  } catch (e) { say({ status: "error: " + e.message.slice(0, 160) }); }
}
