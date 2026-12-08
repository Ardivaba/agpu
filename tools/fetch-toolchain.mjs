// Downloads the pinned native toolchain into .toolchain (no admin rights, no Visual Studio).
//
//   node tools/fetch-toolchain.mjs [--force]
//
// zig       C compiler (bundled clang + mingw-w64 headers) used to build sgpu.dll / sgpu-player.exe
// headers   Vulkan headers
// volk      Vulkan meta-loader (also vendored in third_party/volk; kept here for tools)
// glslang   GLSL → SPIR-V (editor live compiles + publish)
// dxc       HLSL → SPIR-V (GPU Box3D physics kernels)
// vvl       Khronos validation layer (development only; nightly, so it is not hash pinned)
//
// On macOS / Linux the Windows binaries (zig, glslang, dxc, vvl, the embeddable Python) are skipped: the native build
// there uses the system's compilers (mac/README.md), and only the portable parts and --web are fetched.
//
// With --ios, also what the iOS build needs (docs/ios.md):
// moltenvk  MoltenVK's release (static MoltenVK.xcframework: ios-arm64 and ios-arm64_x86_64-simulator, plus its Vulkan
//           headers) → .toolchain/moltenvk; build.mjs --ios / --ios-sim link it statically (no loader on iOS)
//
// With --net[=TARGETS], also the native WebRTC data-channel stack for multiplayer with browsers (src/net/net_rtc.c):
// libdatachannel + Mbed TLS built from pinned sources by tools/build-datachannel.mjs into .toolchain/datachannel/<target>.
// TARGETS: comma list of macos, ios, ios-sim, ios-catalyst, android-arm64-v8a, android-x86_64, windows, or all
// (default: this machine, plus the iOS targets with --ios). Needs cmake + git. Without it the runtime still builds:
// native peers play over UDP, only browser joiners need it.
//
// With --cef, also the Chromium Embedded Framework (Windows): web pages drawn into game textures ("web:" textures,
// src/web). The minimal distribution → .toolchain/cef (headers, libcef.dll and its resources); build.mjs then builds
// src/web with it and copies the runtime next to sgpu.dll. Without it "web:" textures are a black stand-in.
//
// With --web, also what the web (WebGPU) build needs (web/README.md):
// python    embeddable CPython, only to bootstrap emsdk (emsdk then installs its own); elsewhere the system python3
// emsdk     emscripten SDK (emcc + the emdawnwebgpu port for webgpu.h); `emsdk install/activate` run after unpacking
// spirv-headers  SPIR-V grammar (spvweb's opcode tables are generated from it)
// glslang-src    glslang's sources, the version of the native binary (tools/web/build-glslang.mjs builds them to
//                WebAssembly: the compiler the web playground runs in the page)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const native = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = process.env.SGPU_TOOLCHAIN_DIR || join(native, '.toolchain');
const dl = join(root, 'dl');
const force = process.argv.includes('--force');
const web = process.argv.includes('--web');
const ios = process.argv.includes('--ios');
const cef = process.argv.includes('--cef');
const CEF = '156.0.34+g69a489b+chromium-156.0.8078.129';
const EMSCRIPTEN = '6.0.13';
const WIN = process.platform === 'win32';

const tools = [
  {
    name: 'zig', win: true, check: 'zig/zig.exe',
    url: 'https://ziglang.org/download/0.17.0/zig-x86_64-windows-0.17.0.zip',
    sha256: 'b5663f69581dcf391293fbf16c06cb80d81d806545ce618b4d0bab7f0eb8c428',
    unpack: 'zip', strip: 'zig-x86_64-windows-0.17.0', dest: 'zig',
  },
  {
    name: 'vulkan-headers', check: 'vulkan-headers/include/vulkan/vulkan.h',
    url: 'https://github.com/KhronosGroup/Vulkan-Headers/archive/refs/tags/vulkan-sdk-1.4.363.0.tar.gz',
    sha256: '4a078be12bef21cfebc09d878b77a63cff9d68f899254a0b00d0e37ef73e7f7e',
    unpack: 'tgz', strip: 'Vulkan-Headers-vulkan-sdk-1.4.363.0', dest: 'vulkan-headers',
  },
  {
    name: 'volk', check: 'volk/volk.h',
    url: 'https://github.com/zeux/volk/archive/refs/tags/vulkan-sdk-1.4.363.0.tar.gz',
    sha256: '1547d8d74395d4048fb3f4a6313da56db626e89b55db238d0d7e8944c8a645f3',
    unpack: 'tgz', strip: 'volk-vulkan-sdk-1.4.363.0', dest: 'volk',
  },
  {
    name: 'glslang', win: true, check: 'glslang/bin/glslang.exe',
    url: 'https://github.com/KhronosGroup/glslang/releases/download/16.6.0/glslang-16.6.0-windows-x86_64-release.zip',
    sha256: '82bf434e69b9bb4829de7e2b4bc2c5e7a7861e53d66cf75e5cc70f5f694a8d9b',
    unpack: 'zip', dest: 'glslang',
  },
  {
    name: 'dxc', win: true, check: 'dxc/bin/x64/dxc.exe',
    url: 'https://github.com/microsoft/DirectXShaderCompiler/releases/download/v1.9.2609/dxc_2026_09_29.zip',
    sha256: 'ad31b1fc8443175d204f77a611fdb3ef2ec42759bdc2f1167368de24a4a7e7f1',
    unpack: 'zip', dest: 'dxc',
  },
  {
    name: 'vvl', win: true, check: 'vvl/VkLayer_khronos_validation.dll', optional: true,
    url: 'https://github.com/KhronosGroup/Vulkan-ValidationLayers/releases/download/nightly/Validation_Layers_Windows_64.zip',
    unpack: 'zip', dest: 'vvl',
  },
  {
    name: 'python', win: true, web: true, check: 'python/python.exe', file: 'python-3.13.9-embed-amd64.zip',
    url: 'https://www.python.org/ftp/python/3.13.9/python-3.13.9-embed-amd64.zip',
    sha256: '91d828c2da3a029b41699e918674a0cb379c02cf20dab9c501306885f837402a',
    unpack: 'zip', dest: 'python',
  },
  {
    name: 'emsdk', web: true, check: `emsdk/upstream/emscripten/emcc.py`, file: `emsdk-${EMSCRIPTEN}.tar.gz`,
    url: `https://github.com/emscripten-core/emsdk/archive/refs/tags/${EMSCRIPTEN}.tar.gz`,
    sha256: '8c04da75eeceb015e766f4766b713bae0dbb9156ceaacf3cf353585b88656114',
    unpack: 'tgz', strip: `emsdk-${EMSCRIPTEN}`, dest: 'emsdk',
    // the SDK itself (clang, binaryen, node, python) comes from emsdk's own pinned manifest
    post: (dir) => {
      const py = WIN ? join(root, 'python', 'python.exe') : systemPython();
      for (const verb of ['install', 'activate'])
        execFileSync(py, [join(dir, 'emsdk.py'), verb, EMSCRIPTEN], { cwd: dir, stdio: 'inherit' });
    },
  },
  {
    // the whole release is one 180 MB tar; only the iOS static slices and the headers are kept
    name: 'moltenvk', ios: true, check: 'moltenvk/static/MoltenVK.xcframework/ios-arm64_x86_64-simulator/libMoltenVK.a',
    file: 'MoltenVK-all-1.4.2.tar',
    url: 'https://github.com/KhronosGroup/MoltenVK/releases/download/v1.4.2/MoltenVK-all.tar',
    sha256: '562a15a29bc358446a56a4091c5f7e08f604184187c1d34f712148b61ef17276',
    unpack: 'tar', strip: 'MoltenVK/MoltenVK', dest: 'moltenvk', keep: { 'MoltenVK/LICENSE': 'LICENSE' },
    members: ['MoltenVK/LICENSE', 'MoltenVK/MoltenVK/include', 'MoltenVK/MoltenVK/static/MoltenVK.xcframework/Info.plist',
      'MoltenVK/MoltenVK/static/MoltenVK.xcframework/ios-arm64', 'MoltenVK/MoltenVK/static/MoltenVK.xcframework/ios-arm64_x86_64-simulator'],
  },
  {
    name: 'cef', win: true, cef: true, check: 'cef/include/capi/cef_app_capi.h', file: `cef_binary_${CEF}_windows64_minimal.tar.xz`,
    url: `https://cef-builds.spotifycdn.com/cef_binary_${encodeURIComponent(CEF)}_windows64_minimal.tar.xz`,
    sha256: 'fe7827c942d14b1871d21b25cc787650bfa8eb4c3f4b4f9e50a5c8b66642936e',
    unpack: 'tar', strip: `cef_binary_${CEF}_windows64_minimal`, dest: 'cef',
  },
  {
    name: 'spirv-headers', web: true, check: 'spirv-headers/include/spirv/unified1/spirv.core.grammar.json',
    file: 'spirv-headers-vulkan-sdk-1.4.363.0.tar.gz',
    url: 'https://github.com/KhronosGroup/SPIRV-Headers/archive/refs/tags/vulkan-sdk-1.4.363.0.tar.gz',
    sha256: '5b3a0d099f5c7649e29c0938476c462e71d66ad89a0bde42fa1ba3eb476956c9',
    unpack: 'tgz', strip: 'SPIRV-Headers-vulkan-sdk-1.4.363.0', dest: 'spirv-headers',
  },
  {
    name: 'glslang-src', web: true, check: 'glslang-src/StandAlone/StandAlone.cpp', file: 'glslang-src-16.6.0.tar.gz',
    url: 'https://github.com/KhronosGroup/glslang/archive/refs/tags/16.6.0.tar.gz',
    sha256: '9c09b901149c729df745057dafa815278aaa101b84d2b6e14f16a42de52f97f2',
    unpack: 'tgz', strip: 'glslang-16.6.0', dest: 'glslang-src',
  },
];

// macOS / Linux: a python3 new enough for emsdk (3.10+), only to bootstrap it. $SGPU_PYTHON, the PATH, then Homebrew.
function systemPython() {
  const names = ['python3', 'python3.14', 'python3.13', 'python3.12', 'python3.11', 'python3.10'];
  const candidates = [process.env.SGPU_PYTHON, ...names,
    ...['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].flatMap(d => names.map(n => join(d, n)))].filter(Boolean);
  for (const c of candidates) {
    try {
      const v = execFileSync(c, ['-c', 'import sys; print(sys.version_info[0] * 100 + sys.version_info[1])'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      if (Number(v) >= 310) return c;
    } catch { /* not there */ }
  }
  throw new Error('emsdk needs python 3.10 or newer (brew install python, or set SGPU_PYTHON)');
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function download(url, file) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

function unpack(kind, archive, into, members = []) {
  mkdirSync(into, { recursive: true });
  // Windows 10+ ships bsdtar as tar.exe, which reads both zip and tar.gz.
  const tar = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar';
  execFileSync(tar, [kind === 'tgz' ? '-xzf' : '-xf', archive, '-C', into, ...members], { stdio: 'inherit' });
}

mkdirSync(dl, { recursive: true });
let failed = false;
for (const t of tools) {
  if (t.web && !web) continue;
  if (t.ios && !ios) continue;
  if (t.cef && !cef) continue;
  if (t.win && !WIN) continue;
  if (!force && existsSync(join(root, t.check))) { console.log(`${t.name}: present`); continue; }
  const archive = join(dl, t.file || t.url.split('/').pop());
  try {
    if (!existsSync(archive) || (t.sha256 && sha256(archive) !== t.sha256)) {
      console.log(`${t.name}: downloading ${t.url}`);
      await download(t.url, archive);
    }
    if (t.sha256) {
      const got = sha256(archive);
      if (got !== t.sha256) throw new Error(`checksum mismatch: ${got} != ${t.sha256}`);
    }
    const dest = join(root, t.dest);
    rmSync(dest, { recursive: true, force: true });
    if (t.strip) {
      const tmp = join(root, `.unpack-${t.name}`);
      rmSync(tmp, { recursive: true, force: true });
      unpack(t.unpack, archive, tmp, t.members);
      renameSync(join(tmp, t.strip), dest);
      for (const [from, to] of Object.entries(t.keep || {})) renameSync(join(tmp, from), join(dest, to));
      rmSync(tmp, { recursive: true, force: true });
    } else {
      unpack(t.unpack, archive, dest);
    }
    if (t.post) t.post(dest);
    if (!existsSync(join(root, t.check))) throw new Error(`${t.check} missing after unpack (${readdirSync(dest).join(', ')})`);
    console.log(`${t.name}: ok`);
  } catch (e) {
    console.error(`${t.name}: ${e.message}`);
    if (!t.optional) failed = true;
  }
}
const netArg = process.argv.find((a) => a === "--net" || a.startsWith("--net="));
if (netArg) {
  const host = process.platform === "darwin" ? "macos" : WIN ? "windows" : "linux";
  const targets = netArg.includes("=") ? netArg.split("=")[1] : [host, ...(ios ? ["ios", "ios-sim", "ios-catalyst"] : [])].join(",");
  try {
    execFileSync(process.execPath, [join(native, "tools", "build-datachannel.mjs"), "--target", targets, ...(force ? ["--force"] : [])], { stdio: "inherit" });
  } catch { console.error("datachannel: failed"); failed = true; }
}
process.exit(failed ? 1 : 0);
