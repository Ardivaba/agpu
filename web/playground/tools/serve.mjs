// A plain static server for working on the page. It never opens a browser.
//   node tools/serve.mjs [--port 8104] [--root <dir>] [--engine <a web export dir, served under /engine/>]
// Then: http://localhost:8104/?mock (the page with the mock engine), or without ?mock once ./engine/, ./gsc/ and
// ./cpu/ are there (see README.md).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".wgsl": "text/plain", ".png": "image/png", ".svg": "image/svg+xml", ".gs": "text/plain; charset=utf-8" };

// root may be a function (a test that swaps the served folder); cache(path) gives a file's Cache-Control (default no-cache)
export function serve({ root: rootOf, port = 8104, engine = null, cache = () => "no-cache" }) {
  const server = http.createServer((req, res) => {
    let u = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const root = typeof rootOf === "function" ? rootOf() : rootOf;
    let base = root;
    if (engine && u.startsWith("/engine/")) { base = engine; u = u.slice("/engine".length); }
    let file = path.join(base, u);
    if (!path.resolve(file).startsWith(path.resolve(base))) { res.writeHead(403); res.end(); return; }
    try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); } catch { }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": cache(u) });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", () => resolve({ url: `http://localhost:${server.address().port}`, close: () => server.close() })); });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
  const here = path.dirname(fileURLToPath(import.meta.url));
  const s = await serve({ root: path.resolve(opt("--root", path.join(here, ".."))), port: +opt("--port", 8104), engine: opt("--engine") ? path.resolve(opt("--engine")) : null });
  console.log(`playground: ${s.url}/?mock   (Ctrl+C stops)`);
}
