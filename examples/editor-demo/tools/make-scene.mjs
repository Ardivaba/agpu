// Generates the editor demo from one description in s&box space (inches, X forward, Y left, Z up):
//   Assets/scenes/demo.scene   the s&box scene the editor opens (GameObjects + ModelRenderers + GpuComponents)
//   scene.json                 the same scene in the sgpu runtime format (meters, +Y up), as the editor's exporter
//                              writes it on Play; used to play/verify the demo headless with sgpu-player
//   node examples/editor-demo/tools/make-scene.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

// deterministic GUIDs so regenerating doesn't churn the file
const guid = (s) => {
  const h = createHash("md5").update("sgpu-editor-demo:" + s).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const deg = Math.PI / 180;
const qz = (d) => [0, 0, Math.sin(d * deg / 2), Math.cos(d * deg / 2)];
const qmul = (a, b) => [
  a[3] * b[0] + b[3] * a[0] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] + b[3] * a[1] + a[2] * b[0] - a[0] * b[2],
  a[3] * b[2] + b[3] * a[2] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qy = (d) => [0, Math.sin(d * deg / 2), 0, Math.cos(d * deg / 2)];

// ---------------------------------------------------------------- the demo (s&box space)
// model: "box" (models/dev/box.vmdl, 50 in cube), "sphere" (models/dev/sphere.vmdl, 32 in diameter), "plane" (100 x 100 in)
const objects = [
  { name: "Ground", model: "plane", pos: [0, 0, 0], scale: [24, 24, 1], tint: [0.32, 0.36, 0.3, 1] },
  { name: "Player", model: "box", pos: [0, 0, 25], tint: [0.95, 0.55, 0.1, 1],
    components: [{ type: "CubeController", Speed: 300, JumpSpeed: 380, Gravity: 800 }] },
  { name: "Spinner A", model: "box", pos: [420, 260, 40], scale: [2.4, 0.3, 0.3], tint: [0.15, 0.55, 0.9, 1],
    components: [{ type: "Spinner", Speed: 90 }] },
  { name: "Spinner B", model: "box", pos: [420, -260, 40], scale: [2.4, 0.3, 0.3], tint: [0.15, 0.55, 0.9, 1],
    components: [{ type: "Spinner", Speed: -140 }] },
  { name: "Spinner C", model: "box", pos: [-380, 0, 90], scale: [0.4, 0.4, 2.8], rot: qy(90), tint: [0.85, 0.2, 0.3, 1],
    components: [{ type: "Spinner", Speed: 60, Axis: [1, 0, 0] }] },
  { name: "Bobber", model: "sphere", pos: [250, 0, 80], scale: [1.6, 1.6, 1.6], tint: [0.2, 0.8, 0.6, 1],
    components: [{ type: "Bobber", Amplitude: 30, Frequency: 0.4 }] },
  { name: "Crate 1", model: "box", pos: [650, 120, 25], tint: [0.6, 0.45, 0.3, 1] },
  { name: "Crate 2", model: "box", pos: [650, 175, 25], rot: qz(20), tint: [0.6, 0.45, 0.3, 1] },
  { name: "Crate 3", model: "box", pos: [650, 150, 75], rot: qz(-10), tint: [0.6, 0.45, 0.3, 1] },
  { name: "Pillar", model: "box", pos: [-200, -420, 100], scale: [0.8, 0.8, 4], tint: [0.7, 0.7, 0.72, 1] },
];
const camera = { name: "Main Camera", pos: [-300, 0, 180], rot: qmul(qz(0), qy(25)), fov: 70,
  components: [{ type: "FollowCamera", Target: { ref: "Player" }, Offset: [-300, 0, 180], FieldOfView: 70, Smoothing: 5 }] };
const sun = { name: "Sun", rot: qmul(qz(35), qy(50)), color: [1, 0.94, 0.84, 1] };

// ---------------------------------------------------------------- s&box -> sgpu runtime space
const toPoint = ([x, y, z]) => [-y * 0.0254, z * 0.0254, -x * 0.0254];
const toQuat = ([x, y, z, w]) => [-y, z, -x, w];
const toScale = ([x, y, z]) => [y, z, x];
const round = (v) => v.map((x) => Math.round(x * 1e6) / 1e6);
const rotate = (q, v) => {
  const [x, y, z, w] = q, [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
};

const ids = new Map();
let nextId = 1;
for (const o of [...objects, camera]) ids.set(o.name, nextId++);
const value = (v) => (v && typeof v === "object" && !Array.isArray(v) && v.ref ? ids.get(v.ref) : v);
const runtimeComponents = (list) => (list || []).map(({ type, ...fields }) => {
  const o = { type, enabled: true };
  for (const [k, v] of Object.entries(fields)) o[k] = value(v);
  return o;
});

const scene = {
  schema: 1,
  camera: { position: round(toPoint(camera.pos)), rotation: round(toQuat(camera.rot)), fov: camera.fov, near: 0.1, far: 1000 },
  environment: {
    sky_top: [0.2, 0.38, 0.75], sky_horizon: [0.68, 0.78, 0.9],
    sun: { direction: round(toPoint(rotate(sun.rot, [1, 0, 0])).map((x) => x / 0.0254)), color: sun.color.slice(0, 3), intensity: 3 },
    ambient: [0.24, 0.27, 0.32],
  },
  materials: [{ name: "dev", color: [1, 1, 1, 1], roughness: 0.6 }],
  meshes: [
    { name: "box", primitive: "box", size: [1.27, 1.27, 1.27] },
    { name: "sphere", primitive: "sphere", radius: 0.4064 },
    { name: "plane", primitive: "plane", size: [2.54, 2.54] },
  ],
  entities: [],
  lights: [],
};
for (const o of objects) {
  const e = { id: ids.get(o.name), name: o.name, position: round(toPoint(o.pos)), rotation: round(toQuat(o.rot || [0, 0, 0, 1])),
              scale: round(toScale(o.scale || [1, 1, 1])), mesh: o.model, material: "dev", tint: o.tint };
  if (o.components) e.components = runtimeComponents(o.components);
  scene.entities.push(e);
}
scene.entities.push({ id: ids.get(camera.name), name: camera.name, position: round(toPoint(camera.pos)), rotation: round(toQuat(camera.rot)),
                      scale: [1, 1, 1], components: runtimeComponents(camera.components) });
writeFileSync(join(root, "scene.json"), JSON.stringify(scene, null, 2) + "\n");

// ---------------------------------------------------------------- the s&box .scene
const vec = (v) => v.map((x) => +x.toFixed(6)).join(",");
const models = { box: "models/dev/box.vmdl", sphere: "models/dev/sphere.vmdl", plane: "models/dev/plane.vmdl" };
const gpuComponent = (owner, i, { type, ...fields }) => {
  const c = { __type: "Sandbox.GpuComponent", __guid: guid(`${owner}/gpu/${i}`), __enabled: true, Flags: 0, ComponentType: type };
  for (const [k, v] of Object.entries(fields))
    c[k] = v && typeof v === "object" && !Array.isArray(v) && v.ref ? { _type: "gameobject", go: guid(v.ref) } : v;
  return c;
};
const go = (o, components) => ({
  __guid: guid(o.name), Flags: 0, Name: o.name,
  ...(o.pos ? { Position: vec(o.pos) } : {}),
  ...(o.rot ? { Rotation: vec(o.rot) } : {}),
  ...(o.scale ? { Scale: vec(o.scale) } : {}),
  Enabled: true,
  Components: components,
});
const gameObjects = [
  go(sun, [{ __type: "Sandbox.DirectionalLight", __guid: guid("Sun/light"), FogMode: "Enabled", FogStrength: 1,
             LightColor: vec(sun.color), Shadows: true, SkyColor: "0.2532,0.32006,0.35349,1" }]),
  go(camera, [
    { __type: "Sandbox.CameraComponent", __guid: guid("Main Camera/camera"), BackgroundColor: "0.33333,0.46275,0.52157,1",
      ClearFlags: "All", FieldOfView: camera.fov, IsMainCamera: true, Orthographic: false, OrthographicHeight: 1204,
      Priority: 1, RenderExcludeTags: "", RenderTags: "", TargetEye: "None", Viewport: "0,0,1,1", ZFar: 40000, ZNear: 4 },
    ...camera.components.map((c, i) => gpuComponent(camera.name, i, c)),
  ]),
  ...objects.map((o) => go(o, [
    { __type: "Sandbox.ModelRenderer", __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: "materials/default.vmat", Model: models[o.model], RenderType: "On", Tint: vec(o.tint) },
    ...(o.components || []).map((c, i) => gpuComponent(o.name, i, c)),
  ])),
];
const sboxScene = {
  __guid: guid("scene"),
  GameObjects: gameObjects,
  SceneProperties: { FixedUpdateFrequency: 60, MaxFixedUpdates: 5, NetworkFrequency: 30, NetworkInterpolation: true,
                     ThreadedAnimation: true, TimeScale: 1, UseFixedUpdate: true, NavMesh: { Enabled: false } },
  Title: "demo",
  Description: "",
  ResourceVersion: 1,
  __references: [],
  __version: 1,
};
mkdirSync(join(root, "Assets", "scenes"), { recursive: true });
// BodyGroups is a u64 (all bits set) that a JS number can't hold exactly: write it as a placeholder, then swap it in.
writeFileSync(join(root, "Assets", "scenes", "demo.scene"),
  JSON.stringify(sboxScene, null, 2).replace(/"__ALL_BODY_GROUPS__"/g, "18446744073709551615") + "\n");
console.log(`editor-demo: ${scene.entities.length} entities -> scene.json, Assets/scenes/demo.scene`);
