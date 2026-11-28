#!/usr/bin/env node
// Integer arithmetic of GPU# is C#'s, on every path: the GPU natively, the GPU in the browser (SPIR-V -> spvweb ->
// naga -> WGSL -> the browser's backend), and the CPU side (C++ natively, JavaScript in the browser).
//
//   node tests/intmath/run.mjs                       native: GPU and CPU components
//   node tests/intmath/run.mjs --web [--runtime DIR] also in headless Chrome (a web export of the same project,
//                                                           GPU and CPU; DIR: a web runtime build, default web/build)
//
// One component per operand pair computes %, /, >>, << on int and uint (and %= and a "divides" test, the Prime finder's
// use); the values are compared with what C# gives: % is the truncated remainder (the sign of the left operand),
// / truncates toward zero, >> of an int keeps the sign. The pairs include negative operands and numbers past 2^24.
// Found with the web playground's Prime finder: naga wrote GLSL's signed % as float arithmetic, which called multiples
// of 3 above 2^24 non-multiples (web/spvweb/lower.js now lowers OpSMod in integers); and GLSL's % on negative operands
// floors where C# truncates (gsc now writes a - b * (a / b) for ints, as it did for floats).
// SGPU_TEST_PLAYER / SGPU_GSC: another player / GPU# compiler. --out DIR: where the project and the dumps go
// (default tests/intmath/out/).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const REPO = NATIVE;
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const OUT = path.resolve(opt("--out", path.join(HERE, "out")));
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || path.join(REPO, "build", "gsharp", process.platform === "win32" ? "gsc.exe" : "gsc") };

const source = (name, base) => [
  "public sealed class " + name + " : " + base,
  "{",
  "	[Property] public int A { get; set; } = 1;",
  "	[Property] public int B { get; set; } = 1;",
  "	[Property] public int S { get; set; } = 0;",
  "	[Property] public uint UA { get; set; } = 1;",
  "	[Property] public uint UB { get; set; } = 1;",
  "	[State] public int Mod;",
  "	[State] public int ModAssign;",
  "	[State] public int Divides;",
  "	[State] public int Div;",
  "	[State] public int Shr;",
  "	[State] public int Shl;",
  "	[State] public uint UMod;",
  "	[State] public uint UDiv;",
  "	[State] public uint UShr;",
  "	[State] public uint UShl;",
  "	[State] public int Loop;",
  "",
  "	protected override void OnFixedUpdate()",
  "	{",
  "		Mod = A % B;",
  "		int m = A;",
  "		m %= B;",
  "		ModAssign = m;",
  "		Divides = A % B == 0 ? 1 : 0;",
  "		Div = A / B;",
  "		Shr = A >> S;",
  "		Shl = A << S;",
  "		UMod = UA % UB;",
  "		UDiv = UA / UB;",
  "		UShr = UA >> S;",
  "		UShl = UA << S;",
  "		// the Prime finder's loop with ints: how many of the 8 odd numbers from |A| on have no odd divisor below 100",
  "		int found = 0;",
  "		int from = ( A < 0 ? -A : A ) | 1;",
  "		if ( from > 2000000000 ) from = 2000000001;",
  "		for ( int i = 0; i < 8; i++ )",
  "		{",
  "			int n = from + 2 * i;",
  "			bool prime = true;",
  "			for ( int d = 3; d < 100 && d < n && prime; d += 2 )",
  "			{",
  "				if ( n % d == 0 ) prime = false;",
  "			}",
  "			if ( prime ) found++;",
  "		}",
  "		Loop = found;",
  "	}",
  "}",
  "",
].join("\n");

// GLSL's own % (a hand-written .glsl component): SPIR-V's OpSMod, the remainder with the divisor's sign, which the
// browser must compute as Vulkan does, also for vectors
const glsl = [
  '//@ title "IntModGlsl"',
  "[Property] int A = 1;",
  "[Property] int B = 1;",
  "[State] int Mod;",
  "[State] ivec3 Mod3;",
  "void OnFixedUpdate() { Mod = A % B; Mod3 = ivec3(A, A + 1, -A) % ivec3(B); }",
  "",
].join("\n");
const floored = (a, b) => { const r = a % b; return r !== 0 && (r ^ b) < 0 ? r + b : r; };

const pairs = [
  [7, 3], [-7, 3], [7, -3], [-7, -3], [0, 5], [-1, 2], [1, -2],
  [3000003, 3], [3000004, 3], [1000001, 101], [16777217, 16777216], [16777219, 3], [33554435, 5], [2147483647, 65536],
  [-2147483647, 1000], [2000000011, 2000000011], [2000000010, 10], [123456789, -1000], [-123456789, 1000], [1073741827, 7],
];
const upairs = [[7, 3], [4000000007, 1000], [4294967295, 3], [3000003, 3], [16777217, 3], [4294967295, 4294967295], [2147483649, 2],
  [4294967291, 65537], [33554435, 5], [3000004, 3]];
const cases = pairs.map(([a, b], i) => ({ a, b, s: [0, 1, 3, 7, 13, 24, 30, 31][i % 8], ua: upairs[i % upairs.length][0], ub: upairs[i % upairs.length][1] }));
// C#'s results (JavaScript's %, | 0 and >> are the same operations on 32-bit integers)
function expected(c) {
  let found = 0, from = Math.abs(c.a) | 1;
  if (from > 2000000000) from = 2000000001;
  for (let i = 0; i < 8; i++) {
    const n = from + 2 * i;
    let prime = true;
    for (let d = 3; d < 100 && d < n && prime; d += 2) if (n % d === 0) prime = false;
    if (prime) found++;
  }
  return { Mod: c.a % c.b + 0, ModAssign: c.a % c.b + 0, Divides: c.a % c.b === 0 ? 1 : 0, Div: Math.trunc(c.a / c.b) + 0, Shr: c.a >> c.s, Shl: (c.a << c.s) | 0,
    UMod: c.ua % c.ub, UDiv: Math.floor(c.ua / c.ub), UShr: c.ua >>> c.s, UShl: (c.ua << c.s) >>> 0, Loop: found };
}

function project(dir, cpu) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "Code"), { recursive: true });
  fs.writeFileSync(path.join(dir, "Code", "IntMath.gs"), source("IntMath", "GpuComponent"));
  if (cpu) fs.writeFileSync(path.join(dir, "Code", "IntMathCpu.gs"), source("IntMathCpu", "CpuComponent"));
  fs.writeFileSync(path.join(dir, "Code", "IntModGlsl.glsl"), glsl);
  const entities = [];
  cases.forEach((c, i) => {
    const props = { A: c.a, B: c.b, S: c.s, UA: c.ua, UB: c.ub };
    entities.push({ id: 100 + i, name: "gpu " + c.a + " " + c.b, position: [i, 0, 0], components: [{ type: "IntMath", ...props }] });
    entities.push({ id: 300 + i, name: "glsl " + c.a + " " + c.b, position: [i, 0, 4], components: [{ type: "IntModGlsl", A: c.a, B: c.b }] });
    if (cpu) entities.push({ id: 200 + i, name: "cpu " + c.a + " " + c.b, position: [i, 0, 2], components: [{ type: "IntMathCpu", ...props }] });
  });
  fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify({ schema: 1, camera: { position: [0, 3, 8], target: [0, 1, 0], fov: 50, near: 0.1, far: 200 }, entities }, null, 1));
}

const failures = [];
function compare(where, dump) {
  let seen = 0, wrong = 0;
  for (const [base, type] of [[100, "IntMath"], [200, "IntMathCpu"]]) {
    const side = type === "IntMath" ? "GPU" : "CPU";
    const records = dump.filter(c => c.type === type);
    if (!records.length) continue;
    let bad = 0;
    cases.forEach((c, i) => {
      const r = records.find(x => x.entity === base + i);
      if (!r) { bad++; console.log("FAIL " + where + " " + side + ": no record of entity " + (base + i)); return; }
      seen++;
      for (const [k, v] of Object.entries(expected(c))) {
        if (r[k] === v) continue;
        bad++;
        const what = k[0] === "U" ? "uint " + c.ua + ", " + c.ub + ", shift " + c.s : "int " + c.a + ", " + c.b + ", shift " + c.s;
        console.log("FAIL " + where + " " + side + ": " + k + " (" + what + ") is " + r[k] + ", C# gives " + v);
      }
    });
    console.log((bad ? "FAIL " : "ok   ") + where + " " + side + ": " + records.length + " components, " + bad + " wrong value(s)");
    wrong += bad;
  }
  {
    const records = dump.filter(c => c.type === "IntModGlsl");
    let bad = 0;
    cases.forEach((c, i) => {
      const r = records.find(x => x.entity === 300 + i);
      const want = [floored(c.a, c.b), floored((c.a + 1) | 0, c.b), floored(-c.a | 0, c.b)];
      const got = r ? [r.Mod, ...(r.Mod3 || [])] : [];
      if (r && got.length === 4 && got[0] === want[0] && got.slice(1).every((v, k) => v === want[k])) return;
      bad++;
      console.log("FAIL " + where + " GLSL %: int " + c.a + ", " + c.b + " is " + JSON.stringify(got) + ", floored is " + want[0] + " and " + JSON.stringify(want));
    });
    console.log((bad ? "FAIL " : "ok   ") + where + " GLSL %: " + records.length + " components, " + bad + " wrong");
    wrong += bad;
  }
  if (!seen) { wrong++; console.log("FAIL " + where + ": no IntMath components in the dump"); }
  if (wrong) failures.push(where);
}

fs.mkdirSync(OUT, { recursive: true });
const proj = path.join(OUT, "project");
// native
{
  project(proj, process.platform !== "win32");   // (native CPU components: macOS so far)
  const dump = path.join(OUT, "native.json");
  fs.rmSync(dump, { force: true });
  const r = spawnSync(PLAYER, [proj, "--tools", path.join(NATIVE, ".toolchain"), "--headless", "--frames", "6", "--dt", "0.0166667", "--width", "320", "--height", "180",
    "--dump-components", dump], { encoding: "utf8", env });
  const out = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(OUT, "native.log"), out);
  if (!fs.existsSync(dump) || /error:/.test(out.replace(/physics[^\n]*\n/g, ""))) { console.log("FAIL native: the player failed\n" + out.slice(-3000)); failures.push("native"); }
  else compare("native", JSON.parse(fs.readFileSync(dump, "utf8")));
}
// the browser
if (argv.includes("--web")) {
  project(proj, true);
  const web = path.join(OUT, "web"), tools = path.join(NATIVE, "tools", "web");
  const node = (script, args) => spawnSync(process.execPath, [path.join(tools, script), ...args], { encoding: "utf8", env, maxBuffer: 1 << 28 });
  const runtime = opt("--runtime") ? ["--runtime", path.resolve(opt("--runtime"))] : [];
  let r = node("export.mjs", ["--game", proj, "--out", web, "--compile", "--tools", ...runtime]);
  if (r.status !== 0) { console.log("FAIL web: the export failed\n" + r.stdout + "\n" + r.stderr); failures.push("web"); }
  else {
    // the CPU side in the page: the playground's translator (the GPU side needs no tools: the export compiled it)
    const module = path.join(OUT, "tools.js");
    fs.writeFileSync(module, 'import { createCpuTools } from "/pg/cpu/tools.js";\nexport default async () => ({ cpu: createCpuTools() });\n');
    const dump = path.join(OUT, "web.json");
    fs.rmSync(dump, { force: true });
    r = node("run.mjs", [web, "--frames", "6", "--dt", "0.0166667", "--size", "320x180", "--dump", dump, "--tools-module", module, "--mount", "/pg=" + path.join(NATIVE, "web", "playground")]);
    fs.writeFileSync(path.join(OUT, "web.log"), r.stdout + "\n" + r.stderr);
    if (r.status !== 0 || !fs.existsSync(dump)) {
      console.log("FAIL web: the page failed, see " + path.join(OUT, "web.log") + "\n" + (r.stdout || "").split("\n").filter(l => /error|SGPU_WEB_RESULT/i.test(l)).join("\n").slice(0, 3000));
      failures.push("web");
    } else compare("web", JSON.parse(fs.readFileSync(dump, "utf8")));
  }
}
console.log(failures.length ? "intmath: FAILED (" + failures.join(", ") + ")" : "intmath: ok");
process.exit(failures.length ? 1 : 0);
