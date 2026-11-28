#!/usr/bin/env node
// CPU by default. --gpu additionally checks generated IDs, buffer lengths and message delivery.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runPlayer } from "../islandspaceflight/player-process.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const tools = path.join(native, ".toolchain");
const build = path.resolve(process.env.SGPU_TEST_NATIVE_BUILD || path.join(native, "build"));
const out = path.join(native, "tests/out/componentcache");
const bin = path.join(out, "bin");
fs.mkdirSync(bin, { recursive: true });
const exe = path.join(bin, "precompile.exe");
const compile = spawnSync(path.join(tools, "zig/zig.exe"), [
    "cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O2",
    "-I" + path.join(native, "include"), path.join(here, "precompile.c"),
    path.join(build, "sgpu.lib"), "-o", exe,
], { encoding: "utf8", windowsHide: true });
assert.equal(compile.status, 0, compile.stderr || compile.stdout);
fs.copyFileSync(path.join(build, "sgpu.dll"), path.join(bin, "sgpu.dll"));

const probe = `[Property] Entity Target = 2u;
[State] uint ObservedType;
[State] uint ObservedLength;
[State] uint Tail;
[State] uint Total;
[State] bool Sent;
void OnStart() { ObservedType = SG_COMPTYPE_BReceiver; ObservedLength = BReceiver_Values_Length; }
void OnFixedUpdate() {
    if (!Sent) { BReceiver_Send_Add(Target, 7u); Sent = true; }
    uint receiver = BReceiver_Find(Target);
    if (receiver != SG_NONE) { Tail = BReceiver_Get_Values_At(receiver, 16); Total = BReceiver_Get_Total(receiver); }
}
`;
const receiver = `[Buffer] uint Values[17];
[State] uint Total;
void OnStart() { Values[16] = 9u; }
[Message] void Add(uint amount) { Total += amount; }
`;
const unused = `[Buffer] uint UnusedUniqueLength[1009];
void OnUpdate() {}
`;

function prepare(name, append, prepend) {
    const project = path.join(out, name, "project");
    fs.rmSync(project, { recursive: true, force: true });
    fs.mkdirSync(path.join(project, "Code"), { recursive: true });
    fs.writeFileSync(path.join(project, "Code/AProbe.glsl"), probe);
    fs.writeFileSync(path.join(project, "Code/BReceiver.glsl"), receiver);
    if (append) fs.writeFileSync(path.join(project, "Code/ZZUnused.glsl"), unused);
    if (prepend) {
        // sorts before every type: the baseline's id registry (part of its sources) keeps their ids
        fs.writeFileSync(path.join(project, "Code/AAUnused.glsl"), unused.replace("UnusedUniqueLength", "UnusedFirstLength"));
        fs.copyFileSync(path.join(out, "baseline/project/Code/component-ids.json"), path.join(project, "Code/component-ids.json"));
    }
    fs.writeFileSync(path.join(project, "project.json"), JSON.stringify({
        info: { name: "Generated constant cache regression" }, renderpass: [],
        sgpu: { components: "Code", scene: "scene.json", tickRate: 60 },
    }, null, 2));
    fs.writeFileSync(path.join(project, "scene.json"), JSON.stringify({
        schema: 1, camera: { position: [0, 1, 3], target: [0, 0, 0], fov: 60 },
        entities: [
            { id: 1, name: "Probe", components: [{ type: "AProbe", Target: 2 }] },
            { id: 2, name: "Receiver", components: [{ type: "BReceiver" }] },
        ],
    }, null, 2));
    return project;
}

const variants = [];
for (const [name, append, prepend] of [["baseline", false, false], ["appended", true, false], ["prepended", false, true]]) {
    const project = prepare(name, append, prepend);
    const run = spawnSync(exe, [project, tools], {
        encoding: "utf8", windowsHide: true, env: { ...process.env, SGPU_COMPILE_TRACE: "1" },
    });
    const log = (run.stdout || "") + (run.stderr || "");
    fs.writeFileSync(path.join(out, name, "precompile.log"), log);
    assert.equal(run.status, 0, log);
    const programs = new Map([...log.matchAll(/\[compile\] (.+?) \((comp|frag|vert), ([0-9a-f]+)\)/g)]
        .map(m => [m[1] + "|" + m[2], { name: m[1], stage: m[2], key: m[3] }]));
    assert(programs.size > 0, "Expected native shader compilation trace");
    variants.push({ name, project, programs });
}

const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const comparisons = [];
for (const variant of variants.slice(1)) for (const [key, before] of variants[0].programs) {
    const after = variant.programs.get(key);
    assert(after, "Existing program disappeared: " + key);
    comparisons.push({
        variant: variant.name, name: before.name, stage: before.stage,
        identical: hash(path.join(variants[0].project, ".sgpu/cache", before.key + ".spv"))
            === hash(path.join(variant.project, ".sgpu/cache", after.key + ".spv")),
    });
}
const ids = JSON.parse(fs.readFileSync(path.join(variants[2].project, "Code/component-ids.json"), "utf8")).types;
assert.deepEqual(ids, { AProbe: 0, BReceiver: 1, AAUnused: 2 }, "a new type is appended to the id registry");
const ordinary = comparisons.filter(x => x.name !== "components.MessageLink");
const result = {
    nativeDll: hash(path.join(bin, "sgpu.dll")), comparisons,
    ordinaryUnchanged: ordinary.filter(x => x.identical).length, ordinaryTotal: ordinary.length,
    expectedRuntimeState: { ObservedType: 1, ObservedLength: 17, Tail: 9, Total: 7 }, gpu: [],
};
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(result, null, 2));
assert.equal(ordinary.length, 8, "Expected startup, update, buffer initialization and message dispatch programs per variant");
assert(ordinary.every(x => x.identical), "An unused added component/buffer changed existing ordinary SPIR-V");
assert(comparisons.filter(x => x.name === "components.MessageLink").every(x => !x.identical),
    "The aggregate message bounds check must reflect the new component count");

if (process.argv.includes("--gpu")) {
    const guard = spawnSync("powershell.exe", ["-NoProfile", "-Command",
        "@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true });
    assert.equal(guard.status, 0);
    assert.equal(Number(guard.stdout.trim()), 0, "Another player occupies the GPU test lane");
    for (const variant of variants) {
        const dump = path.join(out, variant.name, "state.json");
        const log = path.join(out, variant.name, "gpu.log");
        const run = await runPlayer(path.join(build, "sgpu-player.exe"), [
            variant.project, "--headless", "--validation", "--tools", tools,
            "--cache", path.join(variant.project, ".sgpu/cache"), "--width", "64", "--height", "36",
            "--frames", "8", "--dt", "0.016666667", "--dump-components", dump,
        ], { log, env: { ...process.env, SGPU_COMPILE_TRACE: "1", VK_ADD_LAYER_PATH: path.join(tools, "vvl") }, onProgress: console.log });
        const text = fs.readFileSync(log, "utf8");
        const status = JSON.parse(/SGPU_RESULT (\{.*\})/.exec(text)?.[1] || "null");
        assert.equal(run.status, 0, text.slice(-10000));
        assert(status?.ok && status.validation_errors === 0, text.slice(-10000));
        const state = JSON.parse(fs.readFileSync(dump, "utf8")).find(x => x.type === "AProbe");
        assert(state, "Probe state missing");
        for (const [field, expected] of Object.entries(result.expectedRuntimeState)) assert.equal(state[field], expected, field);
        result.gpu.push({ variant: variant.name, state, validationErrors: status.validation_errors });
    }
    fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result, null, 2));
