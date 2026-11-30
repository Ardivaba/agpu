// Headless Chromium (Chrome, else Edge) with WebGPU, plus a tiny static file server — for the web tools and tests.
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import puppeteer from "puppeteer-core";

const CANDIDATES = [
  process.env.SGPU_BROWSER,
  // Chrome first: it is the browser the web build targets
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

export function findBrowser() {
  for (const p of CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error("no Chromium-based browser found (set SGPU_BROWSER)");
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
  ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".wgsl": "text/plain", ".css": "text/css",
  ".gz": "application/octet-stream", ".bin": "application/octet-stream", ".spv": "application/octet-stream", ".svg": "image/svg+xml",
};

// Serves `root` (a folder; extra: { "/url": "C:/abs/file" } routes) on localhost. Returns { url, close }.
// mounts: [["/url", "dir"], ...] more folders under a URL prefix. compress: gzip .html/.js/.json/.wasm/.css for a
// browser that asks, as static hosts do (Firebase, Netlify, GitHub Pages), so sizes and times are a host's.
// host: "127.0.0.1" (default), "0.0.0.0" to be reachable from other devices on the network.
// tls: { cert, key } (PEM text) serves https: a LAN IP is only a secure context (WebGPU) over https.
export function serve(root, { port = 0, extra = {}, quiet = true, mounts = [], compress = false, host = "127.0.0.1", tls = null } = {}) {
  const zipped = new Map();   // file -> { mtime, body }
  const handler = (req, res) => {
    let u = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = extra[u] || path.join(root, u), base = root;
    for (const [prefix, dir] of mounts) if (u.startsWith(prefix + "/")) { file = path.join(dir, u.slice(prefix.length)); base = dir; }
    if (!extra[u] && !path.resolve(file).startsWith(path.resolve(base))) { res.writeHead(403); res.end(); return; }
    try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); } catch { }
    fs.readFile(file, (err, data) => {
      if (err) { if (!quiet) console.log(`404 ${u}`); res.writeHead(404); res.end("not found"); return; }
      const headers = { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-cache",
        "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" };
      if (compress && /\.(html|m?js|json|wasm|css|wgsl|txt|md)$/i.test(file) && /\bgzip\b/.test(req.headers["accept-encoding"] || "") && data.length > 1024) {
        let z = zipped.get(file); const mtime = fs.statSync(file).mtimeMs;
        if (!z || z.mtime !== mtime) zipped.set(file, z = { mtime, body: zlib.gzipSync(data, { level: 6 }) });
        headers["content-encoding"] = "gzip"; headers.vary = "accept-encoding"; data = z.body;
      }
      res.writeHead(200, headers);
      res.end(data);
    });
  };
  const server = tls ? https.createServer({ cert: tls.cert, key: tls.key }, handler) : http.createServer(handler);
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, host, () => {
    resolve({ url: `${tls ? "https" : "http"}://localhost:${server.address().port}`, port: server.address().port, close: () => server.close() });
  }); });
}

// protocolTimeout: how long one call into the browser may take before it fails (default 30 min for the long tools;
// tests pass a short one so a browser that stops answering fails the test instead of holding the build lock)
export async function launch({ width = 1280, height = 720, headless = true, protocolTimeout = 30 * 60 * 1000 } = {}) {
  return puppeteer.launch({
    executablePath: findBrowser(),
    headless: headless ? "new" : false,
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--autoplay-policy=no-user-gesture-required",
      `--window-size=${width},${height}`, "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding", ...(process.env.SGPU_BROWSER_ARGS || "").split(" ").filter(Boolean)],
    defaultViewport: { width, height, deviceScaleFactor: 1 },
    protocolTimeout,
    // a kept profile keeps the browser's shader cache between runs (SGPU_BROWSER_PROFILE=dir)
    ...(process.env.SGPU_BROWSER_PROFILE ? { userDataDir: process.env.SGPU_BROWSER_PROFILE } : {}),
  });
}
