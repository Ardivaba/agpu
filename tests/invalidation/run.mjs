#!/usr/bin/env node
// Shader invalidation fan-out of representative single edits, CPU only (no Vulkan context, no driver pipelines).
//
//   node tests/invalidation/run.mjs --label after [--build DIR] [--gsc PATH] [--project DIR] [--only a,b]
//
// Copies the project (default examples/island-gs) under tests/out/invalidation/<label>/, compiles every program
// through sg_compile_project with SGPU_COMPILE_TRACE=1 and records program -> (source key, SPIR-V SHA-256). Each edit
// then starts from the pristine sources, is compiled into the same SPIR-V cache and compared with the baseline:
//   spirvChanged   programs whose SPIR-V bytes differ (what the driver pipeline cache sees)
//   keyChanged     programs whose assembled source differs (glslang reruns on the CPU)
// Results: tests/out/invalidation/<label>/results.json and a printed matrix.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const tools = path.join(native, ".toolchain");
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const label = arg("--label", "current");
const build = path.resolve(arg("--build", process.env.SGPU_TEST_NATIVE_BUILD || path.join(native, "build")));
const gsc = path.resolve(arg("--gsc", process.env.SGPU_GSC || path.join(native, "../build/gsharp/gsc.exe")));
const source = path.resolve(arg("--project", path.join(native, "examples/island-gs")));
const only = arg("--only", "")?.split(",").filter(Boolean);
const out = path.join(native, "tests/out/invalidation", label);
const project = path.join(out, path.basename(source));
fs.mkdirSync(path.join(out, "bin"), { recursive: true });

const exe = path.join(out, "bin", "precompile.exe");
const cc = spawnSync(path.join(tools, "zig/zig.exe"), ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O2",
    "-I" + path.join(native, "include"), path.join(native, "tests/componentcache/precompile.c"), path.join(build, "sgpu.lib"), "-o", exe],
    { encoding: "utf8", windowsHide: true });
assert.equal(cc.status, 0, cc.stderr || cc.stdout);
fs.copyFileSync(path.join(build, "sgpu.dll"), path.join(out, "bin", "sgpu.dll"));

const skip = new Set([".sgpu", ".sbox", ".vscode", "art", "docs", "tools"]);
fs.rmSync(project, { recursive: true, force: true });
fs.cpSync(source, project, { recursive: true, filter: s => !skip.has(path.basename(s)) || path.dirname(s) !== source });
const pristine = new Map();
const remember = rel => { if (!pristine.has(rel)) { const p = path.join(project, rel); pristine.set(rel, fs.existsSync(p) ? fs.readFileSync(p) : null); } };
function restore() {
    for (const [rel, data] of pristine) {
        const p = path.join(project, rel);
        if (data === null) fs.rmSync(p, { force: true }); else fs.writeFileSync(p, data);
    }
}
function edit(rel, from, to) {
    remember(rel);
    const p = path.join(project, rel), text = fs.readFileSync(p, "utf8");
    const at = text.indexOf(from);
    assert(at >= 0 && text.indexOf(from, at + from.length) < 0, `${rel}: expected exactly one '${from}'`);
    fs.writeFileSync(p, text.slice(0, at) + to + text.slice(at + from.length));
}
function create(rel, text) { remember(rel); fs.writeFileSync(path.join(project, rel), text); }
function rename(from, to) {
    // a component type rename: its file, class and every reference in the code and scene
    const files = fs.readdirSync(path.join(project, "Code")).filter(f => /\.(gs|glsl)$/.test(f)).map(f => "Code/" + f).concat(["scene.json"]);
    for (const rel of files) {
        const p = path.join(project, rel), text = fs.readFileSync(p, "utf8");
        const next = text.replace(new RegExp(`\\b${from}\\b`, "g"), to);
        if (next !== text) { remember(rel); fs.writeFileSync(p, next); }
    }
    remember(`Code/${from}.gs`); remember(`Code/${to}.gs`);
    fs.renameSync(path.join(project, `Code/${from}.gs`), path.join(project, `Code/${to}.gs`));
}

const probe = name => `using static Sandbox.Gpu.Glsl;

[Title( "${name}" ), Category( "Island" )]
public sealed class ${name} : GpuComponent
{
	[Property] public float Rate { get; set; } = 1f;
	[Local] public float Phase;
	protected override void OnFixedUpdate() { Phase += Rate * Time.Delta; }
}
`;
const edits = {
    "a-leaf-constant": () => edit("Code/Sand.gs", "q /= 1.15f;", "q /= 1.16f;"),
    "a2-shared-helper-constant": () => edit("Code/Sand.gs", "0.25f + 0.2f * MathF.Sin( e.Now * 1.1f", "0.26f + 0.2f * MathF.Sin( e.Now * 1.1f"),
    "b-weather-fog": () => edit("Code/Weather.gs", "smoothstep( 60f, 220f, camera.y )", "smoothstep( 61f, 220f, camera.y )"),
    "c-add-field": () => edit("Code/Sand.gs", "public const int N = 2048;", "public const int N = 2048;\n\t[Property] public float InvalidationProbe { get; set; } = 1f;"),
    "d-new-component-last": () => create("Code/ZzzProbe.gs", probe("ZzzProbe")),
    "d2-new-component-first": () => create("Code/AaaProbe.gs", probe("AaaProbe")),
    "e-insert-component-middle": () => create("Code/MidProbe.gs", probe("MidProbe")),
    "e2-rename-component": () => rename("CoastalOcclusion", "ZCoastalOcclusion"),
    "f-change-order": () => edit("Code/Sand.gs", "Icon( \"footprint\" ), Order( 0 )", "Icon( \"footprint\" ), Order( 5 )"),
    "g-comment-same-lines": () => edit("Code/Weather.gs", "/// <summary>Distance haze (thicker in rain).</summary>", "/// <summary>Distance haze (thicker in the rain).</summary>"),
    "g2-comment-new-line": () => edit("Code/Weather.gs", "\t/// <summary>Distance haze (thicker in rain).</summary>", "\t// (invalidation probe comment)\n\t/// <summary>Distance haze (thicker in rain).</summary>"),
};

const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const cacheDir = path.join(project, ".sgpu/cache");
function compile(name) {
    const before = new Set(fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir).filter(f => f.endsWith(".spv")) : []);
    const t0 = Date.now();
    const run = spawnSync(exe, [project, tools], {
        encoding: "utf8", windowsHide: true, maxBuffer: 1 << 28,
        env: { ...process.env, SGPU_COMPILE_TRACE: "1", SGPU_GSC: gsc, SGPU_TOOL_DIR: tools },
    });
    const ms = Date.now() - t0;
    const log = (run.stdout || "") + (run.stderr || "");
    fs.writeFileSync(path.join(out, name + ".log"), log);
    assert.equal(run.status, 0, `${name} failed:\n${log.slice(-6000)}`);
    const programs = new Map();
    for (const m of log.matchAll(/\[compile\] (.+?) \((comp|frag|vert), ([0-9a-f]{16})\)/g)) {
        let id = `${m[1]}|${m[2]}`;
        for (let k = 2; programs.has(id); k++) id = `${m[1]}|${m[2]}#${k}`;
        const spv = path.join(cacheDir, m[3] + ".spv");
        programs.set(id, { key: m[3], spirv: sha(spv), bytes: fs.statSync(spv).size, miss: !before.has(m[3] + ".spv") });
    }
    assert(programs.size > 0, "no [compile] trace");
    return { programs, ms };
}

const result = { label, build, gsc, project: source, baseline: null, edits: {} };
const base = compile("baseline");
// every edit starts from the baseline's component id registry (when the runtime keeps one)
remember("Code/component-ids.json");
result.baseline = { total: base.programs.size, ms: base.ms, programs: Object.fromEntries(base.programs) };
for (const [name, apply] of Object.entries(edits)) {
    if (only?.length && !only.includes(name)) continue;
    restore();
    apply();
    const run = compile(name);
    const changed = [], keyChanged = [], added = [], removed = [];
    for (const [id, p] of run.programs) {
        const b = base.programs.get(id);
        if (!b) { added.push(id); continue; }
        if (b.spirv !== p.spirv) changed.push(id);
        if (b.key !== p.key) keyChanged.push(id);
    }
    for (const id of base.programs.keys()) if (!run.programs.has(id)) removed.push(id);
    const common = run.programs.size - added.length;
    result.edits[name] = { ms: run.ms, total: run.programs.size, common, spirvChanged: changed, keyChanged, added, removed,
                           glslangRuns: [...run.programs.values()].filter(p => p.miss).length };
    console.log(`${name.padEnd(28)} SPIR-V changed ${String(changed.length).padStart(3)}/${common}  source changed ${String(keyChanged.length).padStart(3)}/${common}  +${added.length} -${removed.length}  ${(run.ms / 1000).toFixed(1)}s`);
}
restore();
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(result, null, 2));
console.log(`baseline: ${base.programs.size} programs, ${(base.ms / 1000).toFixed(1)}s cold -> ${path.join(out, "results.json")}`);
