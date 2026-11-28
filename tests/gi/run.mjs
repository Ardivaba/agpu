#!/usr/bin/env node
// GI phase 0 (docs/global-illumination-plan.md): the ray scene, the thin G-buffer, AfterOpaque kernels and frame
// history, through the G# probe of this folder (Code/GiProbe.gs, Code/Bender.gs) on a headless player with validation.
//
//   node tests/gi/run.mjs     (SGPU_TEST_PLAYER = the sgpu-player.exe to use, default build; SGPU_GSC)
//
// Checks: downward rays hit the red block (2 m), the floor (3 m) and the lifted box of a [Draw( Trace = true )] vertex
// hook at its deformed height (1 m, authored 2 m); entity ids and normals; Scene.Occluded; the G-buffer covers every
// pixel exactly once (lit + sky); the centre pixel's albedo / roughness / normal; a static camera has zero velocity; an
// orbiting camera reprojects a static scene exactly (previous world position at the reprojected uv); without ray
// queries (SGPU_RAY_QUERY=0) every trace misses.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(NATIVE, "tests", "out", "gi");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", "sgpu-player.exe");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const check = (name, ok, detail) => { console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`); if (!ok) failures++; };
const near = (a, b, tol) => typeof a === "number" && Math.abs(a - b) <= tol;

function run(name, args, extraEnv = {}) {
  const dump = path.join(OUT, name + ".json");
  const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl"), SGPU_TOOL_DIR: TOOLCHAIN, ...extraEnv };
  const r = spawnSync(PLAYER, [HERE, "--headless", "--validation", "--width", "640", "--height", "360", ...args,
    "--screenshot", path.join(OUT, name + ".png"), "--dump-components", dump], { env, encoding: "utf8", timeout: 900000, windowsHide: true });
  const output = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(OUT, name + ".log"), output);
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  const result = m ? JSON.parse(m[1]) : null;
  check(`${name}: runs without validation errors`, result && result.ok && result.validation_errors === 0, result ? `${result.validation_errors} errors` : "no result");
  let probe = null;
  try { probe = JSON.parse(fs.readFileSync(dump, "utf8")).find(i => i.type === "GiProbe"); } catch { }
  return probe || {};
}

console.log("ray scene + G-buffer (static camera)");
const p = run("static", ["--frames", "30"]);
check("ray queries available", p.RayOn === true);
check("block hit at 2 m", near(p.HitBlock, 78.74, 0.05), p.HitBlock);
check("block's entity and up normal", p.HitBlockEntity === 2 && near(p.HitBlockNormal?.[2], 1, 1e-3), `${p.HitBlockEntity} ${p.HitBlockNormal}`);
check("deformed box hit at its lifted top (1 m, authored 2 m)", near(p.HitBent, 39.37, 0.05) && p.HitBentEntity === 3, p.HitBent);
check("floor hit at 3 m", near(p.HitFloor, 118.11, 0.05), p.HitFloor);
check("Scene.Occluded", p.Occluded === true);
check("every pixel once in the AfterOpaque kernel", p.LitPixels + p.SkyPixels === 640 * 360, `${p.LitPixels} + ${p.SkyPixels}`);
check("centre: red albedo, roughness 0.4", near(p.CenterAlbedo?.[0], 0.8, 0.01) && near(p.CenterRough, 0.4, 0.01), `${p.CenterAlbedo} ${p.CenterRough}`);
check("centre: normal towards the camera (-X in s&box)", near(p.CenterNormal?.[0], -1, 0.01), p.CenterNormal);
check("static camera: zero velocity, previous depth = depth", near(p.CenterVelocity, 0, 1e-4) && near(p.CenterPrevDepth, p.CenterDepth, 0.01),
  `${p.CenterVelocity} ${p.CenterDepth} ${p.CenterPrevDepth}`);
check("history valid", p.HistoryValid === true);

console.log("reprojection (orbiting camera)");
const o = run("orbit", ["--frames", "30", "--set-component", "4:GiProbe:Orbit=true"]);
check("the camera moved between renders", o.CameraMove > 1, o.CameraMove);
check("a static scene reprojects exactly", o.ReprojError >= 0 && o.ReprojError < 1.0, `${o.ReprojError} in`);

console.log("fallback without ray queries");
const f = run("norq", ["--frames", "10"], { SGPU_RAY_QUERY: "0" });
check("no ray scene: traces miss", f.RayOn === false && f.HitBlock === -1 && f.Occluded === false, `${f.RayOn} ${f.HitBlock}`);
check("the G-buffer still works", f.LitPixels + f.SkyPixels === 640 * 360);

console.log(failures ? `FAILED (${failures})` : "all GI phase 0 tests passed");
process.exit(failures ? 1 : 0);
