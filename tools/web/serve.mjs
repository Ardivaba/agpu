// Serves a web export on localhost (to try it before deploying) and opens it in the default browser.
//   node tools/web/serve.mjs <export dir> [--port 8090] [--no-open] [--lan] [--https | --cert cert.pem --key key.pem]
//   --lan: reachable from a phone / PC on the same network. A LAN IP is a secure context (WebGPU, COOP/COEP) only over
//   https: --https makes a self-signed certificate once (openssl; kept in ~/.sgpu/lan-tls) that each device accepts once,
//   --cert/--key serve a real one. The same files can be the native host's wss certificate (SGPU_NET_TLS_CERT /
//   SGPU_NET_TLS_KEY), though a browser still accepts each origin (page port, host port) separately.
// Prints "SGPU_WEB_SERVE {json}" with the URL (the LAN address with --lan); runs until killed.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
let tls = null, certFile = opt("--cert", null), keyFile = opt("--key", null);
if (argv.includes("--https") && !certFile) {
  const d = path.join(os.homedir(), ".sgpu", "lan-tls");
  certFile = path.join(d, "cert.pem"); keyFile = path.join(d, "key.pem");
  if (!fs.existsSync(certFile) || !fs.existsSync(keyFile)) {
    fs.mkdirSync(d, { recursive: true });
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "3650",
      "-subj", "/CN=A&GPU LAN/O=A&GPU", "-keyout", keyFile, "-out", certFile], { stdio: "ignore" });
  }
}
if (certFile && keyFile) tls = { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) };
let srv;
for (let port = +opt("--port", "8090"), tries = 0; tries < 20; port++, tries++) {
  try { srv = await serve(dir, { port, compress: true, host: argv.includes("--lan") ? "0.0.0.0" : "127.0.0.1", tls }); break; } catch { }
}
if (!srv) { console.error("no free port"); process.exit(1); }
const lanIp = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address;
const url = `${srv.url}/index.html`;
const lan = argv.includes("--lan") && lanIp ? `${tls ? "https" : "http"}://${lanIp}:${srv.port}/index.html` : null;
console.log("SGPU_WEB_SERVE " + JSON.stringify({ url, lan, dir, https: !!tls, cert: certFile }));
if (!argv.includes("--no-open")) {
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
  else spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { detached: true, stdio: "ignore" });
}
