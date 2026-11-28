#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)),
  native = path.resolve(here, "../.."),
  out = path.join(here, "out"),
  tools = path.join(native, ".toolchain");
fs.mkdirSync(out, { recursive: true });
const build = path.dirname(
  path.resolve(
    process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe"),
  ),
);
const fixture = path.join(out, "fixture"),
  cont = path.join(out, "continuation");
const scene = {
  schema: 1,
  camera: {
    position: [0, 0, 6],
    target: [0, 0, 0],
    fov: 60,
    near: 0.1,
    far: 100,
  },
  environment: {
    ambient: [0, 0, 0],
    sky_top: [0.2, 0.3, 0.4],
    sky_horizon: [0.2, 0.3, 0.4],
    sun: { intensity: 0, shadows: false },
    fog: { density: 0 },
  },
  materials: [
    { name: "native", color: [0, 0, 0, 1], emissive: [2, 0.25, 0.05] },
    { name: "custom", color: [0, 0, 0, 1] },
  ],
  meshes: [{ name: "box", primitive: "box", size: [0.9, 1.2, 0.4] }],
  entities: [
    { id: 11, mesh: "box", material: "native", position: [-1, 0, 1] },
    {
      id: 22,
      mesh: "box",
      material: "custom",
      position: [1, 0, 1],
      components: [{ type: "CutoutPaint" }],
    },
    { id: 33, components: [{ type: "DepthProbe", Mode: 2 }] },
  ],
};
for (const dir of [fixture, cont]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(here, "Code"), path.join(dir, "Code"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(dir, "project.json"),
    JSON.stringify({
      renderpass: [],
      sgpu: { scene: "scene.json", components: "Code", tickRate: 60 },
    }),
  );
  fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(scene));
}
fs.copyFileSync(
  path.join(here, "Continuation.gs"),
  path.join(cont, "Code/DepthProbe.gs"),
);
if (process.argv.includes("--prepare-only")) {
  console.log("Prepared opaque-distance fixtures, no GPU work.");
  process.exit(0);
}
const flags = JSON.parse(
  fs.readFileSync(path.join(build, "obj/src/game/program.o.flags"), "utf8"),
).filter((f) => f !== "-Werror");
const zig = path.join(tools, "zig/zig.exe"),
  obj = path.join(out, "opaque_test.o"),
  exe = path.join(out, "opaque_test.exe");
function run(command, args, extra = {}) {
  const r = spawnSync(command, args, {
    windowsHide: true,
    stdio: "inherit",
    ...extra,
  });
  if (r.status !== 0) throw Error(command + " exited " + r.status);
}
run(zig, ["cc", ...flags, "-c", path.join(here, "opaque_test.c"), "-o", obj]);
const walk = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
    );
const objects = walk(path.join(build, "obj")).filter(
  (f) => f.endsWith(".o") && !f.includes(path.sep + "player" + path.sep),
);
run(zig, [
  "cc",
  "-target",
  "x86_64-windows-gnu",
  "-g",
  "-o",
  exe,
  obj,
  ...objects,
  "-luser32",
  "-lgdi32",
  "-lws2_32",
  "-lwinmm",
  "-lole32",
  "-lshell32",
]);
if (process.argv.includes("--build-only")) {
  console.log(
    "Built focused test from the selected native build objects, no GPU work.",
  );
  process.exit(0);
}
const guard = spawnSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-Command",
    "@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count",
  ],
  { windowsHide: true, encoding: "utf8" },
);
if (guard.status || Number(guard.stdout.trim()))
  throw Error("GPU lane occupied");
run(exe, [tools, fixture, cont, out], {
  env: {
    ...process.env,
    SGPU_GSC: path.resolve(native, "../build/gsharp/gsc.exe"),
    VK_ADD_LAYER_PATH: path.join(tools, "vvl"),
    SGPU_KERNEL_INDIRECT: "1",
  },
  timeout: 240000,
});
