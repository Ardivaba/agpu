#!/usr/bin/env node
// Fetches and builds the native WebRTC data-channel stack for multiplayer (src/net/net_rtc.c) into .toolchain/datachannel:
//
//   node tools/build-datachannel.mjs [--target macos,ios,ios-sim,ios-catalyst,android-arm64-v8a,android-x86_64,windows | all] [--force]
//
// libdatachannel (ICE via libjuice, SCTP via usrsctp, DTLS via Mbed TLS; no media, no WebSocket) and Mbed TLS, pinned below,
// built with CMake as static libraries for each target →
//   .toolchain/datachannel/<target>/include/rtc/rtc.h      (the C API net_rtc.c uses)
//   .toolchain/datachannel/<target>/include/mbedtls/...     (net_http.c's TLS on Android / Linux)
//   .toolchain/datachannel/<target>/lib/*.a                 (datachannel, juice, usrsctp, mbedtls, mbedx509, mbedcrypto)
// build.mjs links them when the folder for its target exists (otherwise the runtime builds without WebRTC: UDP + LAN only).
// Default target: the host (macos on a Mac, windows on Windows). The Windows target cross-compiles with zig on a Mac.
// Called by `node tools/fetch-toolchain.mjs --net`. Needs cmake (brew install cmake) and git; Android needs the NDK, iOS Xcode.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TC = process.env.SGPU_TOOLCHAIN_DIR || path.join(ROOT, ".toolchain");
const OUT = path.join(TC, "datachannel");
const WORK = path.join(TC, "datachannel-build");
const DL = path.join(TC, "dl");
const LDC_TAG = "v0.24.9", LDC_COMMIT = "bdd115e4f8f303591cb8d1932efed4375036a112";
const MBED = "3.6.8", MBED_SHA = "bc54b818e87f49c0b3281dd85d24adaede0e63b4e822e3fbd49c005a38b9595b";
const IOS_MIN = "16.0", ANDROID_API = 28;
const argv = process.argv.slice(2);
const force = argv.includes("--force");
const ALL = ["macos", "ios", "ios-sim", "ios-catalyst", "android-arm64-v8a", "android-x86_64", "windows"];
const tAt = argv.indexOf("--target");
let targets = tAt >= 0 ? argv[tAt + 1].split(",") : [process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux"];
if (targets.includes("all")) targets = ALL;
const JOBS = String(os.cpus().length);

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });

function findNdk() {
  const roots = [process.env.ANDROID_NDK_HOME, process.env.ANDROID_NDK_ROOT].filter(Boolean);
  for (const sdk of [process.env.ANDROID_HOME, path.join(os.homedir(), "Library", "Android", "sdk"), path.join(os.homedir(), "Android", "Sdk")].filter(Boolean)) {
    const dir = path.join(sdk, "ndk");
    if (fs.existsSync(dir)) roots.push(...fs.readdirSync(dir).sort().reverse().map(v => path.join(dir, v)));
  }
  return roots.find(r => fs.existsSync(path.join(r, "build", "cmake", "android.toolchain.cmake")));
}

// zig as a cross C/C++ compiler for windows-gnu (CMake wants single executables: tiny wrappers)
function zigWrappers() {
  const zig = [path.join(TC, "zig", process.platform === "win32" ? "zig.exe" : "zig"), "/opt/homebrew/bin/zig", "/usr/local/bin/zig"].find(fs.existsSync);
  if (!zig) throw new Error("zig not found (node tools/fetch-toolchain.mjs on Windows, brew install zig on a Mac)");
  const dir = path.join(WORK, "zig-bin");
  fs.mkdirSync(dir, { recursive: true });
  const mk = (name, sub, target = true) => {
    const t = target ? " -target x86_64-windows-gnu" : "";
    if (process.platform === "win32") {
      const f = path.join(dir, name + ".cmd");
      fs.writeFileSync(f, `@"${zig}" ${sub}${t} %*\r\n`);
      return f;
    }
    const f = path.join(dir, name);
    fs.writeFileSync(f, `#!/bin/sh\nexec "${zig}" ${sub}${t} "$@"\n`);
    fs.chmodSync(f, 0o755);
    return f;
  };
  return { cc: mk("zcc", "cc"), cxx: mk("zcxx", "c++"), ar: mk("zar", "ar", false), ranlib: mk("zranlib", "ranlib", false), rc: mk("x86_64-w64-mingw32-windres", "rc", false) };
}

function cmakeArgsFor(target) {
  const common = ["-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_POSITION_INDEPENDENT_CODE=ON"];
  if (target === "macos") return [...common, "-DCMAKE_OSX_ARCHITECTURES=arm64;x86_64", "-DCMAKE_OSX_DEPLOYMENT_TARGET=11.0"];
  if (target === "linux") return common;
  if (target === "ios" || target === "ios-sim")
    return [...common, "-DCMAKE_SYSTEM_NAME=iOS", `-DCMAKE_OSX_SYSROOT=${target === "ios" ? "iphoneos" : "iphonesimulator"}`,
      "-DCMAKE_OSX_ARCHITECTURES=arm64", `-DCMAKE_OSX_DEPLOYMENT_TARGET=${IOS_MIN}`, "-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY"];
  if (target === "ios-catalyst") {
    const t = `-target arm64-apple-ios${IOS_MIN}-macabi`;
    return [...common, "-DCMAKE_OSX_ARCHITECTURES=arm64", `-DCMAKE_C_FLAGS=${t}`, `-DCMAKE_CXX_FLAGS=${t}`, "-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY"];
  }
  if (target.startsWith("android-")) {
    const ndk = findNdk();
    if (!ndk) throw new Error("Android NDK not found (set ANDROID_NDK_HOME)");
    return [...common, `-DCMAKE_TOOLCHAIN_FILE=${path.join(ndk, "build", "cmake", "android.toolchain.cmake")}`,
      `-DANDROID_ABI=${target.slice(8)}`, `-DANDROID_PLATFORM=android-${ANDROID_API}`, "-DANDROID_STL=c++_static"];
  }
  if (target === "windows") {
    if (process.platform === "win32" && process.env.SGPU_DC_MSVC) return common;
    const z = zigWrappers();
    return [...common, "-DCMAKE_SYSTEM_NAME=Windows", "-DCMAKE_SYSTEM_PROCESSOR=x86_64", `-DCMAKE_C_COMPILER=${z.cc}`, `-DCMAKE_CXX_COMPILER=${z.cxx}`,
      `-DCMAKE_AR=${z.ar}`, `-DCMAKE_RANLIB=${z.ranlib}`, `-DCMAKE_RC_COMPILER=${z.rc}`, "-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY"];
  }
  throw new Error(`unknown target ${target} (${ALL.join(", ")})`);
}

async function fetchSources() {
  fs.mkdirSync(DL, { recursive: true });
  const ldc = path.join(TC, "datachannel-src");
  if (!fs.existsSync(path.join(ldc, "deps", "usrsctp", "CMakeLists.txt"))) {
    fs.rmSync(ldc, { recursive: true, force: true });
    console.log(`libdatachannel ${LDC_TAG}: cloning`);
    sh("git", ["clone", "-q", "--depth", "1", "--branch", LDC_TAG, "--recurse-submodules", "--shallow-submodules",
      "https://github.com/paullouisageneau/libdatachannel.git", ldc]);
  }
  const head = execFileSync("git", ["-C", ldc, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (head !== LDC_COMMIT) throw new Error(`libdatachannel at ${head}, expected ${LDC_COMMIT} (delete ${ldc} and rerun)`);
  const tar = path.join(DL, `mbedtls-${MBED}.tar.bz2`);
  const sha = f => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  if (!fs.existsSync(tar) || sha(tar) !== MBED_SHA) {
    console.log(`mbedtls ${MBED}: downloading`);
    const res = await fetch(`https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-${MBED}/mbedtls-${MBED}.tar.bz2`, { redirect: "follow" });
    if (!res.ok) throw new Error(`mbedtls: HTTP ${res.status}`);
    fs.writeFileSync(tar, Buffer.from(await res.arrayBuffer()));
    if (sha(tar) !== MBED_SHA) throw new Error("mbedtls: checksum mismatch");
  }
  const mbed = path.join(TC, `mbedtls-${MBED}`);
  if (!fs.existsSync(path.join(mbed, "CMakeLists.txt"))) sh("tar", ["-xjf", tar, "-C", TC]);
  // libdatachannel's DTLS code references the DTLS-SRTP API even without media: turn it on in Mbed TLS's config
  const cfg = path.join(mbed, "include", "mbedtls", "mbedtls_config.h");
  const text = fs.readFileSync(cfg, "utf8");
  if (text.includes("//#define MBEDTLS_SSL_DTLS_SRTP")) fs.writeFileSync(cfg, text.replace("//#define MBEDTLS_SSL_DTLS_SRTP", "#define MBEDTLS_SSL_DTLS_SRTP"));
  return { ldc, mbed };
}

function build(target, { ldc, mbed }) {
  const dest = path.join(OUT, target);
  if (!force && fs.existsSync(path.join(dest, "lib", "libdatachannel.a"))) { console.log(`datachannel ${target}: present`); return; }
  const args = cmakeArgsFor(target);
  const gen = process.platform === "win32" ? ["-G", "MinGW Makefiles"] : ["-G", "Unix Makefiles"];
  const work = path.join(WORK, target);
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(dest, { recursive: true, force: true });
  // Mbed TLS → <dest> (headers + 3 static libs + its CMake package, which libdatachannel finds)
  const mb = path.join(work, "mbedtls");
  sh("cmake", ["-S", mbed, "-B", mb, ...gen, ...args, `-DCMAKE_INSTALL_PREFIX=${dest}`, "-DENABLE_PROGRAMS=OFF", "-DENABLE_TESTING=OFF",
    "-DUSE_SHARED_MBEDTLS_LIBRARY=OFF", "-DUSE_STATIC_MBEDTLS_LIBRARY=ON", "-DMBEDTLS_FATAL_WARNINGS=OFF"]);
  sh("cmake", ["--build", mb, "-j", JOBS]);
  sh("cmake", ["--install", mb]);
  // libdatachannel (static, with its bundled libjuice + usrsctp)
  const lb = path.join(work, "ldc");
  // cross toolchains (NDK, iOS) search only their sysroot: let packages and libraries come from <dest> too
  const find = ["-DCMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH", "-DCMAKE_FIND_ROOT_PATH_MODE_LIBRARY=BOTH", "-DCMAKE_FIND_ROOT_PATH_MODE_INCLUDE=BOTH"];
  sh("cmake", ["-S", ldc, "-B", lb, ...gen, ...args, ...find, `-DCMAKE_FIND_ROOT_PATH=${dest}`, `-DCMAKE_PREFIX_PATH=${dest}`, `-DMbedTLS_ROOT=${dest}`, "-DUSE_MBEDTLS=ON",
    "-DNO_MEDIA=ON", "-DNO_WEBSOCKET=ON", "-DNO_EXAMPLES=ON", "-DNO_TESTS=ON", "-DBUILD_SHARED_LIBS=OFF", "-DUSE_NETTLE=OFF"]);
  sh("cmake", ["--build", lb, "-j", JOBS, "--target", "datachannel-static", "juice-static", "usrsctp"]);
  const lib = path.join(dest, "lib");
  fs.mkdirSync(lib, { recursive: true });
  const found = {};
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".a")) found[e.name] = p; } };
  walk(lb);
  const want = { "libdatachannel.a": ["libdatachannel-static.a", "libdatachannel.a"], "libjuice.a": ["libjuice-static.a", "libjuice.a"], "libusrsctp.a": ["libusrsctp.a"] };
  for (const [name, cands] of Object.entries(want)) {
    const src = cands.map(c => found[c]).find(Boolean);
    if (!src) throw new Error(`${target}: ${cands[0]} not built (have ${Object.keys(found).join(", ")})`);
    fs.copyFileSync(src, path.join(lib, name));
  }
  fs.cpSync(path.join(ldc, "include", "rtc"), path.join(dest, "include", "rtc"), { recursive: true });
  fs.writeFileSync(path.join(dest, "VERSION"), `libdatachannel ${LDC_TAG} (${LDC_COMMIT}), mbedtls ${MBED}, ${target}\n`);
  console.log(`datachannel ${target}: ok → ${path.relative(ROOT, dest)}`);
}

const src = await fetchSources();
let failed = false;
for (const t of targets) {
  try { build(t, src); } catch (e) { console.error(`datachannel ${t}: ${e.message}`); failed = true; }
}
process.exit(failed ? 1 : 0);
