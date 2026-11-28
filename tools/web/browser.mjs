// Headless Chromium (Chrome, else Edge) with WebGPU, plus a tiny static file server — for the web tools and tests.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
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
// mounts: [["/url", "dir"], ...] more folders under a URL prefix.
export function serve(root, { port = 0, extra = {}, quiet = true, mounts = [] } = {}) {
  const server = http.createServer((req, res) => {
    let u = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = extra[u] || path.join(root, u), base = root;
    for (const [prefix, dir] of mounts) if (u.startsWith(prefix + "/")) { file = path.join(dir, u.slice(prefix.length)); base = dir; }
    if (!extra[u] && !path.resolve(file).startsWith(path.resolve(base))) { res.writeHead(403); res.end(); return; }
    try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); } catch { }
    fs.readFile(file, (err, data) => {
      if (err) { if (!quiet) console.log(`404 ${u}`); res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-cache",
        "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", () => {
    resolve({ url: `http://localhost:${server.address().port}`, port: server.address().port, close: () => server.close() });
  }); });
}

export async function launch({ width = 1280, height = 720, headless = true } = {}) {
  return puppeteer.launch({
    executablePath: findBrowser(),
    headless: headless ? "new" : false,
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--autoplay-policy=no-user-gesture-required",
      `--window-size=${width},${height}`, "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding", ...(process.env.SGPU_BROWSER_ARGS || "").split(" ").filter(Boolean)],
    defaultViewport: { width, height, deviceScaleFactor: 1 },
    protocolTimeout: 30 * 60 * 1000,
    // a kept profile keeps the browser's shader cache between runs (SGPU_BROWSER_PROFILE=dir)
    ...(process.env.SGPU_BROWSER_PROFILE ? { userDataDir: process.env.SGPU_BROWSER_PROFILE } : {}),
  });
}
