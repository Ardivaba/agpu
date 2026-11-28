// Serves a web export on localhost (to try it before deploying) and opens it in the default browser.
//   node tools/web/serve.mjs <export dir> [--port 8090] [--no-open] [--lan]   (--lan: reachable from a phone on the same network;
//   WebGPU there needs https, so a phone usually needs a deployed copy)
// Prints "SGPU_WEB_SERVE {json}" with the URL; runs until killed.
import { spawn } from "node:child_process";
import path from "node:path";
import { serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
let srv;
for (let port = +opt("--port", "8090"), tries = 0; tries < 20; port++, tries++) {
  try { srv = await serve(dir, { port, compress: true, host: argv.includes("--lan") ? "0.0.0.0" : "127.0.0.1" }); break; } catch { }
}
if (!srv) { console.error("no free port"); process.exit(1); }
const url = `${srv.url}/index.html`;
console.log("SGPU_WEB_SERVE " + JSON.stringify({ url, dir }));
if (!argv.includes("--no-open")) {
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
  else spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { detached: true, stdio: "ignore" });
}
