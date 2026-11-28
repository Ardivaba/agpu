// The emscripten toolchain of .toolchain/emsdk (node tools/fetch-toolchain.mjs --web): paths and the
// environment its tools need, for the build scripts here and for anyone else who compiles for the web.
//   import { emsdk, emRun } from "./emenv.mjs";            emRun("emcc", ["a.c", "-o", "a.js"])
//   node tools/web/emenv.mjs emcc a.c -o a.js       (also em++, emar, emcmake, emmake, emranlib, ...)
// SGPU_TOOLCHAIN=dir: another .toolchain.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const NATIVE = path.resolve(here, "..", "..");
// (always the real path: emscripten erases its whole cache when it is reached through another path, so builds through
// the .toolchain symlink and through its target would wipe each other's cache, and a build running meanwhile fails)
const realOr = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
export const TOOLCHAIN = realOr(process.env.SGPU_TOOLCHAIN ? path.resolve(process.env.SGPU_TOOLCHAIN) : path.join(NATIVE, ".toolchain"));
export const EMSDK = path.join(TOOLCHAIN, "emsdk");
const newest = (dir, fallback) => { try { return fs.readdirSync(dir).filter(n => !n.startsWith(".")).sort().pop() || fallback; } catch { return fallback; } };
// emsdk's own python and node (whatever versions its manifest installed)
export const PY = path.join(EMSDK, "python", newest(path.join(EMSDK, "python"), "3.13.3_64bit"), process.platform === "win32" ? "python.exe" : "bin/python3");
export const EMNODE = path.join(EMSDK, "node", newest(path.join(EMSDK, "node"), ""), "bin", process.platform === "win32" ? "node.exe" : "node");
export const EMSCRIPTEN = path.join(EMSDK, "upstream", "emscripten");
export const EMCC = path.join(EMSCRIPTEN, "emcc.py");
export const emEnv = {
  ...process.env,
  EMSDK, EM_CONFIG: path.join(EMSDK, ".emscripten"), EMSDK_PYTHON: PY,
  PATH: path.dirname(PY) + path.delimiter + process.env.PATH,
};
// tool: "emcc", "em++", "emar", "emcmake", ... (the .py next to emcc.py)
export const emTool = tool => path.join(EMSCRIPTEN, tool.replace(/\.py$/, "") + ".py");
export function emRun(tool, args, opts = {}) {
  return spawnSync(PY, [emTool(tool), ...args], { env: emEnv, stdio: "inherit", windowsHide: true, ...opts });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tool, ...rest] = process.argv.slice(2);
  if (!tool || !fs.existsSync(emTool(tool))) { console.error("usage: node emenv.mjs emcc|em++|emar|emcmake|emmake ... (emsdk missing? node tools/fetch-toolchain.mjs --web)"); process.exit(2); }
  process.exit(emRun(tool, rest).status ?? 1);
}
