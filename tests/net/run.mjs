#!/usr/bin/env node
// Builds and runs the src/net tests:  node tests/net/run.mjs [--no-two-process]
//   1. zig cc src/net/*.c + tests/net/net_test.c → build/tests/net_test.exe (Windows; macOS / Linux: the system cc → build/tests/net_test)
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
const WIN = process.platform === "win32";
const NATIVE = !WIN && !fs.existsSync(ZIG);   // macOS / Linux without the Windows toolchain: build and run natively
const EXE = path.join(OUT_DIR, NATIVE ? "net_test" : "net_test.exe");
const args = new Set(process.argv.slice(2));

fs.mkdirSync(OUT_DIR, { recursive: true });
const sources = [
  // the transport only: net_module.c / net_debug.c / net_config.c / rollback* are game-layer glue, net_rtc.c needs libdatachannel
  ...["net.c", "net_codec.c", "net_udp.c", "net_code.c", "net_lan.c", "net_mdns.c"].filter(f => fs.existsSync(path.join(ROOT, "src", "net", f))).map(f => path.join(ROOT, "src", "net", f)),
  path.join(HERE, "net_test.c"),
];
const common = ["-O2", "-g", "-Wall", "-Wextra", "-Werror", "-fno-strict-aliasing",
  "-I" + path.join(ROOT, "include"), "-I" + path.join(ROOT, "src", "net"), ...sources, "-o", EXE];
const flags = NATIVE ? ["-std=gnu11", ...common, "-lpthread"]
  : ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-DWIN32_LEAN_AND_MEAN", "-DNOMINMAX", "-DSGPU_BUILD", ...common, "-lws2_32", "-lwinmm", "-liphlpapi"];
console.log(`build: ${path.basename(EXE)}`);
const b = spawnSync(NATIVE ? "cc" : ZIG, flags, { stdio: "inherit", cwd: ROOT });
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

// native ↔ native over WebRTC data channels (src/net/net_rtc.c), when libdatachannel is built for this machine
const DC = path.join(ROOT, ".toolchain", "datachannel", process.platform === "darwin" ? "macos" : WIN ? "windows" : "linux");
if (NATIVE && fs.existsSync(path.join(DC, "lib", "libdatachannel.a")) && !args.has("--no-rtc")) {
  console.log("\n== WebRTC loopback (native <-> native)");
  const RTC = path.join(OUT_DIR, "rtc_test");
  const lib = (n) => path.join(DC, "lib", n);
  const rb = spawnSync("cc", ["-std=gnu11", "-O2", "-g", "-Wall", "-DSGPU_HAVE_DATACHANNEL", "-DRTC_STATIC", "-I" + path.join(ROOT, "include"), "-I" + path.join(ROOT, "src", "net"),
    "-I" + path.join(DC, "include"), ...["net.c", "net_codec.c", "net_udp.c", "net_rtc.c"].map(f => path.join(ROOT, "src", "net", f)), path.join(HERE, "rtc_test.c"),
    "-o", RTC, ...["libdatachannel.a", "libjuice.a", "libusrsctp.a", "libmbedtls.a", "libmbedx509.a", "libmbedcrypto.a"].map(lib),
    ...(process.platform === "darwin" ? ["-lc++"] : ["-lstdc++", "-lpthread"])], { stdio: "inherit", cwd: ROOT });
  const rr = rb.status === 0 ? spawnSync(RTC, [], { stdio: "inherit", timeout: 60000 }) : { status: 1 };
  if (rr.status !== 0) { console.error("WebRTC loopback failed"); failed = true; }
}

console.log(failed ? "\nNET TESTS FAILED" : "\nNET TESTS PASSED");
process.exit(failed ? 1 : 0);
