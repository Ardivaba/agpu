#!/usr/bin/env node
// Builds and runs the src/net tests:  node tests/net/run.mjs [--no-two-process]
//   1. zig cc src/net/*.c + tests/net/net_test.c → build/tests/net_test.exe
//   2. in-process tests (host + clients on loopback, simulated loss/latency/reorder)
//   3. two-process test: spawns `net_test --host 0` and `net_test --client <port>` over real sockets
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const ZIG = path.join(ROOT, ".toolchain", "zig", process.platform === "win32" ? "zig.exe" : "zig");
const OUT_DIR = path.join(ROOT, "build", "tests");
const EXE = path.join(OUT_DIR, "net_test.exe");
const args = new Set(process.argv.slice(2));

fs.mkdirSync(OUT_DIR, { recursive: true });
const sources = [
  ...fs.readdirSync(path.join(ROOT, "src", "net")).filter(f => f.endsWith(".c") && f !== "net_module.c") /* the transport only; net_module.c is game-layer glue */.map(f => path.join(ROOT, "src", "net", f)),
  path.join(HERE, "net_test.c"),
];
const flags = [
  "cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O2", "-g", "-Wall", "-Wextra", "-Werror",
  "-fno-strict-aliasing", "-DWIN32_LEAN_AND_MEAN", "-DNOMINMAX",
  "-I" + path.join(ROOT, "include"), "-I" + path.join(ROOT, "src", "net"),
  ...sources, "-o", EXE, "-lws2_32", "-lwinmm",
];
console.log("build: net_test.exe");
const b = spawnSync(ZIG, flags, { stdio: "inherit", cwd: ROOT });
if (b.status !== 0) { console.error("build failed"); process.exit(1); }

console.log("\n== in-process tests");
const r = spawnSync(EXE, [], { stdio: "inherit", timeout: 180000 });
let failed = r.status !== 0;
if (failed) console.error(`in-process tests failed (exit ${r.status}${r.signal ? ", " + r.signal : ""})`);

function prefixer(tag, stream) {
  let pending = "";
  return (d) => {
    pending += d;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop();
    for (const l of lines) stream.write(tag + l + "\n");
  };
}

function twoProcess() {
  return new Promise((resolve) => {
    console.log("\n== two-process test (real UDP sockets)");
    const host = spawn(EXE, ["--host", "0"], { windowsHide: true });
    let client = null, hostCode = null, clientCode = null, buf = "";
    const hostOut = prefixer("[host] ", process.stdout);
    const done = () => {
      if (hostCode === null || (client && clientCode === null)) return;
      resolve(hostCode === 0 && clientCode === 0);
    };
    const timer = setTimeout(() => { host.kill(); client?.kill(); console.error("two-process test timed out"); resolve(false); }, 60000);
    host.stdout.on("data", (d) => {
      hostOut(d);
      buf += d;
      const m = /PORT (\d+)/.exec(buf);
      if (m && !client) {
        client = spawn(EXE, ["--client", m[1]], { windowsHide: true });
        client.stdout.on("data", prefixer("[client] ", process.stdout));
        client.stderr.on("data", (x) => process.stderr.write("[client] " + x));
        client.on("close", (code) => { clientCode = code; done(); });
      }
    });
    host.stderr.on("data", (d) => process.stderr.write("[host] " + d));
    host.on("close", (code) => { hostCode = code; if (!client) clientCode = -1; clearTimeout(timer); done(); });
  });
}

if (!args.has("--no-two-process")) {
  const ok = await twoProcess();
  if (!ok) { console.error("two-process test failed"); failed = true; }
  else console.log("two-process test passed");
}

console.log(failed ? "\nNET TESTS FAILED" : "\nNET TESTS PASSED");
process.exit(failed ? 1 : 0);
