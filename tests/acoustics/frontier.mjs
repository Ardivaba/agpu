#!/usr/bin/env node
// Acoustic geometry on a real scene: examples/frontier (town: outdoor + buildings) copied into $TMPDIR (models
// linked, nothing written to the example), 64 looping sources round the camera from a GLSL pass, and N physics
// raycasts per frame from the same pass (the physics colliders option). Reports, per scene:
//   acoustic BVH: triangles before / after the weld, rays traced per update (closest + shadow) and the reflect
//                 stage's GPU time -> rays per second;
//   physics:      the query kernel's GPU time for N rays -> rays per second;
// and the whole update's GPU time at 64 sources.
//
//   node tests/acoustics/frontier.mjs [town|camp|...] [--quality medium] [--rays-physics 4096]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const PLAYER = path.join(NATIVE, "build", "sgpu-player");
const SLOT = path.join(NATIVE, "editor-rs", "tools", "slot");   // the team's three heavy-job slots
const SRC = path.join(NATIVE, "examples", "frontier");
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const sceneName = process.argv.slice(2).find(a => !a.startsWith("--") && !/^\d+$/.test(a) && a !== arg("--quality")) || "town";
const quality = arg("--quality", "medium");
const physRays = Number(arg("--rays-physics", "4096"));
const sources = Number(arg("--sources", "64"));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-acoustics-frontier-"));
for (const e of fs.readdirSync(SRC)) {
  if (e === "out" || e === ".sgpu") continue;
  const s = path.join(SRC, e), d = path.join(dir, e);
  if (fs.statSync(s).isDirectory()) fs.symlinkSync(s, d); else fs.copyFileSync(s, d);
}
const project = JSON.parse(fs.readFileSync(path.join(SRC, "project.json"), "utf8"));
project.sgpu.scene = sceneName;
project.sgpu.physics.maxQueries = Math.max(physRays, 64);
project.sgpu.events = { voices: 64 };
project.sgpu.audio = { acoustics: { quality, updateHz: 60 } };
// sources on a ring round the camera (listener space, inches), and physics rays from the camera in a sphere
const lines = [];
for (let i = 0; i < sources; i++) {
  const a = i * 2.39996, r = 4 + 26 * ((i * 0.618) % 1);
  lines.push(`        sgSoundLoop(${i}, 0, vec3(${(Math.cos(a) * r / 0.0254).toFixed(1)}, ${(((i * 0.37) % 1) * 4 - 1) / 0.0254}, ${(Math.sin(a) * r / 0.0254).toFixed(1)}), 1.0, 1.0, 0.0);`);
}
fs.writeFileSync(path.join(dir, "emit.glsl"), `#include "physics/sgpu_physics.glsl"
void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    fragColor = vec4(0.0);
    ivec2 p = ivec2(fragCoord);
    int k = p.x + p.y * 64;
    if (k == 0) {
${lines.join("\n")}
    }
    if (k < ${physRays}) {
        float z = 1.0 - (2.0 * float(k) + 1.0) / float(${physRays});
        float r = sqrt(max(1.0 - z * z, 0.0)), ph = float(k) * 2.39996;
        vec3 d = vec3(r * cos(ph), z, r * sin(ph));
        sgRaycastAt(uint(k), sg_camera.position.xyz, d, 120.0, SG_NONE);
    }
}
`);
project.renderpass.unshift({ type: "buffer", name: "Buffer A", file: "emit.glsl", outputs: [{ channel: 0, id: "A" }] });
fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(project, null, 1));
const report = path.join(dir, "report.ndjson");
const height = Math.ceil(physRays / 64);
const r = spawnSync(SLOT, ["perl", "-e", "alarm 300; exec @ARGV", PLAYER, dir, "--headless", "--frames", "130", "--dt", String(1 / 60),
  "--width", "64", "--height", String(Math.max(height, 8))], { env: { ...process.env, SGPU_AUDIO_REPORT: report, SGPU_GPU_PROFILE: "1" }, encoding: "utf8", timeout: 4 * 3600 * 1000 });
const out = (r.stdout || "") + (r.stderr || "");
const scopes = {};
for (const m of out.matchAll(/SGPU_PROFILE (\{.*"scope":"[^"]*".*\})/g)) { const j = JSON.parse(m[1]); scopes[j.scope] = j; }
const per = k => scopes[k] && scopes[k].calls_per_frame > 0 ? scopes[k].mean_ms / scopes[k].calls_per_frame : 0;
const lines2 = fs.existsSync(report) ? fs.readFileSync(report, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
const u = lines2.at(-1);
const geo = /acoustics: geometry .*/.exec(out);
console.log(`scene ${sceneName}, quality ${quality}, exit ${r.status}`);
console.log(geo ? geo[0] : "no geometry line");
if (u) {
  const tr = u.listener.traces + u.listener.shadows;
  const ms = per("acoustics.reflect") + per("acoustics.gather");
  console.log(`acoustic BVH: ${u.listener.traces} closest + ${u.listener.shadows} shadow rays in ${ms.toFixed(3)} ms -> ${(tr / ms / 1000).toFixed(1)} Mrays/s; ` +
    `escape ${u.listener.escape.toFixed(3)}, free path ${u.listener.lfree.toFixed(2)} m, T60 1k ${u.listener.t60[4].toFixed(2)} s, sources ${u.sources.length}`);
}
const stages = ["events", "update", "tlas", "direct", "probes", "sssp", "paths", "reflect", "gather"].map(k => `${k} ${per("acoustics." + k).toFixed(3)}`).join(", ");
console.log(`acoustics GPU ms: ${stages}`);
const phys = Object.entries(scopes).filter(([k]) => /^phys:.*(Query|Ray|query|ray)/.test(k)).map(([k, v]) => `${k} ${v.mean_ms.toFixed(3)} ms/frame`);
console.log(`physics query kernels (${physRays} rays/frame): ${phys.join(", ") || "none found"}`);
const physMs = Object.entries(scopes).filter(([k]) => /^phys:.*(Query|query)/.test(k)).reduce((a, [, v]) => a + v.mean_ms, 0);
if (physMs > 0) console.log(`physics colliders: ${(physRays / physMs / 1000).toFixed(1)} Mrays/s (closest hit)`);
if (r.status !== 0) console.log(out.slice(-1500));
console.log(`project in ${dir}`);
