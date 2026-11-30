// One browser player of a filmed session: serves a web export on http://127.0.0.1, opens it in headless Chrome (WebGPU,
// --mute-audio) with ?join=CODE&name=NAME, and records the game's canvas in the page (captureStream + MediaRecorder, VP9)
// into <out>/take.webm. Also a screenshot every 5 s (out/shot-N.png) and the page's console in out/console.txt.
//
//   node tools/video-mac/web-take.mjs --dir <web export> --out <dir> --join CODE --name WEB --seconds 150
//        [--width 1280 --height 720 --scale 1.5] [--kbps 24000]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { launch, serve } = await import(path.join(here, "../web/browser.mjs"));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const dir = opt("--dir"), out = opt("--out"), join = opt("--join", ""), name = opt("--name", "WEB");
const seconds = +opt("--seconds", "150"), width = +opt("--width", "1280"), height = +opt("--height", "720"), scale = +opt("--scale", "1.5"), kbps = +opt("--kbps", "24000");
fs.mkdirSync(out, { recursive: true });
const T0 = Date.now();
const say = s => console.log(`[web ${((Date.now() - T0) / 1000).toFixed(1)}] ${s}`);

const given = opt("--url", null);
const server = given ? { url: null, close() { } } : await serve(dir, { compress: true });
// a kept profile keeps Chrome's shader cache between takes (first compile of the big pipelines takes 10+ s)
process.env.SGPU_BROWSER_PROFILE ||= path.join(out, "..", "..", "..", "chrome-profile");
process.env.SGPU_BROWSER_ARGS = [process.env.SGPU_BROWSER_ARGS || "", "--mute-audio", "--ignore-certificate-errors"].join(" ").trim();
const browser = await launch({ width, height, protocolTimeout: 120000 });
const page = await browser.newPage();
await page.setViewport({ width, height, deviceScaleFactor: scale });
const con = fs.createWriteStream(path.join(out, "console.txt"));
page.on("console", m => con.write(`${((Date.now() - T0) / 1000).toFixed(2)} ${m.text()}\n`));
page.on("pageerror", e => con.write(`${((Date.now() - T0) / 1000).toFixed(2)} PAGE ERROR ${e.message}\n`));

const video = fs.openSync(path.join(out, "take.webm"), "w");
let bytes = 0, firstChunkMs = null;
await page.exposeFunction("__takeChunk", b64 => { const b = Buffer.from(b64, "base64"); fs.writeSync(video, b); bytes += b.length; if (firstChunkMs == null) firstChunkMs = Date.now(); });
let closing = false;
const finish = async () => {
	if (closing) return; closing = true;
	// the run's rollback log (?rollbacklog: window.__rollbackLog())
	try { const t = await page.evaluate(() => window.__rollbackLog ? window.__rollbackLog() : null); if (t) fs.writeFileSync(path.join(out, "rollback.log"), t); } catch { }
	try { await page.evaluate(() => new Promise(r => { const rec = window.__takeRec; if (!rec || rec.state === "inactive") return r(); rec.onstop = () => setTimeout(r, 500); rec.stop(); })); } catch { }
	await new Promise(r => setTimeout(r, 1500));
	fs.closeSync(video);
	fs.writeFileSync(path.join(out, "web-clock.json"), JSON.stringify({ recordStartMs: recStartMs, firstChunkMs, bytes }, null, 1));
	say(`recorded ${(bytes / 1048576).toFixed(1)} MB`);
	try { await browser.close(); } catch { }
	server.close?.();
	process.exit(0);
};
process.on("SIGINT", finish); process.on("SIGTERM", finish);

const url = given ? new URL(given) : new URL(server.url.replace(/\/?$/, "/") + "index.html");
if (join) url.searchParams.set("join", join);
for (const [k, v] of new URLSearchParams(opt("--query", ""))) url.searchParams.set(k, v);
url.searchParams.set("name", name);
say("loading " + url.href);
await page.goto(url.href, { waitUntil: "load" });
// the game's canvas, recorded from the first frame on
let recStartMs = null;
for (let i = 0; i < 120 && recStartMs == null && !argv.includes("--no-record"); i++) {
	const ok = await page.evaluate(kbps => {
		const c = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
		if (!c || c.width < 640) return false;
		const stream = c.captureStream(60);
		const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(m => MediaRecorder.isTypeSupported(m));
		const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: kbps * 1000 });
		rec.ondataavailable = async e => { if (!e.data.size) return; const buf = new Uint8Array(await e.data.arrayBuffer()); let s = ""; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768)); window.__takeChunk(btoa(s)); };
		rec.start(1000);
		window.__takeRec = rec;
		return `${c.width}x${c.height} ${mime}`;
	}, kbps).catch(() => false);
	if (ok) { recStartMs = Date.now(); say("recording canvas " + ok); }
	else await new Promise(r => setTimeout(r, 500));
}
let n = 0;
const end = T0 + seconds * 1000;
while (Date.now() < end && !closing) {
	await new Promise(r => setTimeout(r, 5000));
	try { await page.screenshot({ path: path.join(out, `shot-${String(++n).padStart(3, "0")}.png`) }); } catch { }
}
await finish();
