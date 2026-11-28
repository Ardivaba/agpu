// Deploys a web export (tools/web/export.mjs output) to Firebase Hosting.
//   node tools/web/deploy.mjs <export dir> --project <firebase project id> [--site <hosting site>] [--with-net]
//                                     [--database-url URL] [--dry-run]
// --with-net: multiplayer signalling through the project's Realtime Database (create it once in the Firebase console;
// default URL https://<project>-default-rtdb.firebaseio.com): writes net.json for the page and deploys database rules
// that allow only the short-lived room records (sgpu-rooms/<code>).
// Writes firebase.json (cache headers: every file revalidated, "no-cache" for all paths, so one deploy's files go
// together and a new index.html / version.json is seen at once; the page's URLs also carry the build id) and
// .firebaserc into the export, then runs `firebase deploy --only hosting` (firebase-tools through npx; the account is
// the one `npx firebase-tools login` signed in, stored per user). Prints "SGPU_WEB_DEPLOY {json}" with the URL.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
const project = opt("--project");
const site = opt("--site");
const withNet = argv.includes("--with-net");
const databaseURL = opt("--database-url", project ? `https://${project}-default-rtdb.firebaseio.com` : "");
const FIREBASE_TOOLS = "firebase-tools@15.34.1";

const fail = (msg) => { console.error(msg); console.log("SGPU_WEB_DEPLOY " + JSON.stringify({ ok: false, error: msg })); process.exit(1); };
if (!fs.existsSync(path.join(dir, "index.html")) || !fs.existsSync(path.join(dir, "sgpu.wasm"))) fail(`${dir} is not a web export (no index.html / sgpu.wasm)`);
let build = null;
try { build = JSON.parse(fs.readFileSync(path.join(dir, "version.json"), "utf8")).build; } catch { }
if (!build) fail(`${dir} has no version.json: export it again with this version of export.mjs`);
// every file the page's manifest lists must be uploaded: present, and not one Firebase skips (hosting.ignore below)
try {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "game", "manifest.json"), "utf8"));
  const missing = manifest.files.map(f => f.url).filter(u => /(^|\/)\.[^/]*$/.test(u) || /(^|\/)node_modules\//.test(u) || !fs.existsSync(path.join(dir, u)));
  if (missing.length) fail(`the manifest lists ${missing.length} file(s) that wouldn't be uploaded (${missing.slice(0, 5).join(", ")}): export again with this version of export.mjs`);
} catch (e) { if (e.code !== "ENOENT") throw e; }
if (!project || !/^[a-z0-9-]{4,40}$/.test(project)) fail("set the Firebase project id (lowercase letters, digits and dashes), e.g. --project my-game-1234");

const hosting = {
  public: ".",
  ignore: ["firebase.json", ".firebaserc", "**/.*", "**/node_modules/**"],
  headers: [
    // every path revalidated (a 304 when unchanged), whatever its type: index.html and version.json must always be the
    // newest (the page's update check), and the runtime, the shaders and the game data must come from one deploy
    { source: "**", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    // what the page loads by a URL that carries the build id (?v=<build>: the runtime, the modules, the game's files,
    // the shaders) never changes under that URL: kept for a year, so a reload downloads nothing again
    { source: "**/*.@(js|mjs|wasm|gz|bin|spv|wgsl|png|jpg|ttf|otf|wav|mp3|ogg|glb|data)", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    { source: "@(manifest|version|net|firebase).json", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    { source: "**/*.gz", headers: [{ key: "Content-Type", value: "application/octet-stream" }] },
    { source: "**/*.wasm", headers: [{ key: "Content-Type", value: "application/wasm" }] },
  ],
};
if (site) hosting.site = site;
const config = { hosting };
if (withNet) {
  config.database = { rules: "database.rules.json" };
  fs.writeFileSync(path.join(dir, "database.rules.json"), JSON.stringify({ rules: {
    ".read": false, ".write": false,
    "sgpu-rooms": { "$room": { ".read": true, ".write": true, ".validate": "$room.length <= 16" } },
  } }, null, 2));
  fs.writeFileSync(path.join(dir, "net.json"), JSON.stringify({ databaseURL }));
  hosting.ignore.push("database.rules.json");
}
fs.writeFileSync(path.join(dir, "firebase.json"), JSON.stringify(config, null, 2));
fs.writeFileSync(path.join(dir, ".firebaserc"), JSON.stringify({ projects: { default: project } }, null, 2));
if (argv.includes("--dry-run")) { console.log("SGPU_WEB_DEPLOY " + JSON.stringify({ ok: true, dryRun: true, dir })); process.exit(0); }

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const args = ["--yes", FIREBASE_TOOLS, "deploy", "--only", withNet ? "hosting,database" : "hosting", "--project", project, "--non-interactive"];
console.log(`> npx ${args.join(" ")}  (in ${dir})`);
const p = spawn(npx, args, { cwd: dir, shell: process.platform === "win32", env: { ...process.env, CI: "1" } });
let out = "";
const pipe = (d) => { const s = String(d); out += s; process.stdout.write(s); };
p.stdout.on("data", pipe);
p.stderr.on("data", pipe);
p.on("close", (code) => {
  const plain = out.replace(/\x1b\[[0-9;]*m/g, "");   // firebase-tools colours its output
  const url = (/Hosting URL:\s*(\S+)/.exec(plain) || [])[1] || null;
  if (code !== 0) {
    const login = /not logged in|Failed to authenticate|firebase login|credentials/i.test(plain);
    fail(login ? "Firebase isn't signed in on this machine: run `npx firebase-tools login` once in a terminal, then deploy again."
               : `firebase deploy failed (exit ${code})`);
  }
  console.log("SGPU_WEB_DEPLOY " + JSON.stringify({ ok: true, url, project, build }));
});
