// Generates Landslide's scene (the static world; the 10,000 bodies are spawned on the GPU by rain.glsl):
//   scene.json                       runtime format (meters, +Y up), what the editor exports on Play
//   Assets/scenes/landslide.scene    the same world as an s&box scene for the editor
//   node examples/landslide/tools/make-scene.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const guid = (s) => {
  const h = createHash('md5').update('sgpu-landslide:' + s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const IN = 39.37, BOX = 50;
const qz = (deg) => [0, 0, Math.sin(deg * Math.PI / 360), Math.cos(deg * Math.PI / 360)];

// ---------------------------------------------------------------- the world, runtime space (meters, +Y up)
// The slope falls 45 degrees towards +X; its top surface is the line y = 20.7 - x (see landslide.glsl).
const s2 = Math.SQRT1_2;
const nrm = [s2, s2, 0];                   // slope surface normal
const off = (c, k) => c.map((v, i) => v + nrm[i] * k);
const tilt = qz(-45);
const statics = [
  { name: 'Slope', pos: [0, 20, 0], rot: tilt, size: [60, 1, 24], color: [0.55, 0.57, 0.6, 1], material: 'slope' },
  { name: 'Rail Left', pos: off([0, 20, -12.25], 4.5), rot: tilt, size: [60, 8, 0.5], color: [0.85, 0.55, 0.15, 1], material: 'rail' },
  { name: 'Rail Right', pos: off([0, 20, 12.25], 4.5), rot: tilt, size: [60, 8, 0.5], color: [0.85, 0.55, 0.15, 1], material: 'rail' },
  { name: 'Backstop', pos: [-22.5, 47, 0], rot: [0, 0, 0, 1], size: [1, 14, 24.5], color: [0.3, 0.32, 0.36, 1], material: 'rail' },
];
const camera = { name: 'Main Camera', eye: [38, 30, 52], target: [0, 14, 0] };

// ---------------------------------------------------------------- runtime <-> s&box
const toSboxPoint = ([x, y, z]) => [-z * IN, -x * IN, y * IN];
const toSboxQuat = ([x, y, z, w]) => [-z, -x, y, w];
const toSboxSize = ([x, y, z]) => [z * IN, x * IN, y * IN];
const r6 = (v) => v.map((x) => Math.round(x * 1e6) / 1e6);
// s&box rotation looking along dir (X forward, Z up), same as sgRotationLookAt
function lookAt(d) {
  const n = Math.hypot(...d), f = d.map((x) => x / n);
  let l = [-f[1], f[0], 0];                // up x f
  const ln = Math.hypot(...l) || 1; l = l.map((x) => x / ln);
  const u = [f[1] * l[2] - f[2] * l[1], f[2] * l[0] - f[0] * l[2], f[0] * l[1] - f[1] * l[0]];
  const m = [f, l, u];                     // columns
  const tr = m[0][0] + m[1][1] + m[2][2];
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m[1][2] - m[2][1]) / s, (m[2][0] - m[0][2]) / s, (m[0][1] - m[1][0]) / s, 0.25 * s]; }
  else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; q = [0.25 * s, (m[1][0] + m[0][1]) / s, (m[2][0] + m[0][2]) / s, (m[1][2] - m[2][1]) / s]; }
  else if (m[1][1] > m[2][2]) { const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; q = [(m[1][0] + m[0][1]) / s, 0.25 * s, (m[2][1] + m[1][2]) / s, (m[2][0] - m[0][2]) / s]; }
  else { const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; q = [(m[2][0] + m[0][2]) / s, (m[2][1] + m[1][2]) / s, 0.25 * s, (m[0][1] - m[1][0]) / s]; }
  const qn = Math.hypot(...q); return q.map((x) => x / qn);
}
const camEyeS = toSboxPoint(camera.eye);
const camRotS = lookAt(toSboxPoint(camera.target).map((v, i) => v - camEyeS[i]));
const toRuntimeQuat = ([x, y, z, w]) => [-y, z, -x, w];

// ---------------------------------------------------------------- scene.json
let id = 1;
const scene = {
  schema: 1,
  camera: { position: camera.eye, target: camera.target, fov: 60, near: 0.1, far: 1500 },
  environment: {
    sky_top: [0.16, 0.3, 0.6], sky_horizon: [0.7, 0.77, 0.86],
    sun: { direction: [-0.35, -1.0, -0.45], color: [1.0, 0.95, 0.85], intensity: 2.2 },
    ambient: [0.18, 0.2, 0.25], fog: { color: [0.7, 0.77, 0.86], density: 0.0025 },
  },
  materials: [
    { name: 'body', color: [1, 1, 1, 1], roughness: 0.55, metallic: 0 },   // index 0 = MAT_BODY: bodies are tinted per instance
    { name: 'slope', color: [1, 1, 1, 1], roughness: 0.85, metallic: 0 },
    { name: 'rail', color: [1, 1, 1, 1], roughness: 0.6, metallic: 0.1 },
  ],
  meshes: [
    { name: 'cube', primitive: 'box', size: [1, 1, 1] },                    // index 0 = MESH_CUBE
    { name: 'ball', primitive: 'sphere', radius: 0.5 },                     // index 1 = MESH_BALL
  ],
  entities: statics.map((o) => ({
    id: id++, name: o.name, position: r6(o.pos), rotation: r6(o.rot), scale: o.size, mesh: 'cube', material: o.material,
    tint: o.color, body: { type: 'static', shape: 'box', size: [1, 1, 1], friction: 0.5, restitution: 0.1 },
  })),
  lights: [],
};
scene.entities.push({ id: id++, name: camera.name, position: camera.eye, rotation: r6(toRuntimeQuat(camRotS)), scale: [1, 1, 1],
                      components: [{ type: 'FlyCamera', enabled: true }] });
writeFileSync(join(root, 'scene.json'), JSON.stringify(scene, null, 1) + '\n');

// ---------------------------------------------------------------- Assets/scenes/landslide.scene
const vec = (v) => v.map((x) => +x.toFixed(6)).join(',');
const go = (name, pos, rot, scale, components) => ({
  __guid: guid(name), Flags: 0, Name: name, Position: vec(pos), Rotation: vec(rot), ...(scale ? { Scale: vec(scale) } : {}),
  Enabled: true, Components: components,
});
const gameObjects = [
  go('Sun', [0, 0, 0], [-0.2, 0.41, 0.33, 0.83], null, [{ __type: 'Sandbox.DirectionalLight', __guid: guid('Sun/light'),
    FogMode: 'Enabled', FogStrength: 1, LightColor: '1,0.95,0.85,1', Shadows: true, SkyColor: '0.16,0.3,0.6,1' }]),
  go(camera.name, camEyeS, camRotS, null, [
    { __type: 'Sandbox.CameraComponent', __guid: guid('camera'), BackgroundColor: '0.33333,0.46275,0.52157,1', ClearFlags: 'All',
      FieldOfView: 75, IsMainCamera: true, Orthographic: false, OrthographicHeight: 1204, Priority: 1, RenderExcludeTags: '',
      RenderTags: '', TargetEye: 'None', Viewport: '0,0,1,1', ZFar: 60000, ZNear: 4 },
    { __type: 'Sandbox.GpuComponent', __guid: guid('camera/gpu'), __enabled: true, Flags: 0, ComponentType: 'FlyCamera' },
  ]),
  ...statics.map((o) => go(o.name, toSboxPoint(o.pos), toSboxQuat(o.rot), toSboxSize(o.size).map((v) => v / BOX), [
    { __type: 'Sandbox.ModelRenderer', __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: 'materials/default.vmat', Model: 'models/dev/box.vmdl', RenderType: 'On', Tint: vec(o.color) },
    { __type: 'Sandbox.BoxCollider', __guid: guid(`${o.name}/collider`), Scale: vec([BOX, BOX, BOX]), Center: '0,0,0',
      Static: true, IsTrigger: false, Friction: 0.5, Elasticity: 0.1 },
  ])),
];
const sboxScene = {
  __guid: guid('scene'), GameObjects: gameObjects,
  SceneProperties: { FixedUpdateFrequency: 60, MaxFixedUpdates: 5, NetworkFrequency: 30, NetworkInterpolation: true,
                     ThreadedAnimation: true, TimeScale: 1, UseFixedUpdate: true, NavMesh: { Enabled: false } },
  Title: 'landslide', Description: '10,000 GPU physics bodies down a 45 degree slope.', ResourceVersion: 1, __references: [], __version: 1,
};
mkdirSync(join(root, 'Assets', 'scenes'), { recursive: true });
// BodyGroups is a u64 (all bits set) that a JS number can't hold exactly: write it as a placeholder, then swap it in.
writeFileSync(join(root, 'Assets', 'scenes', 'landslide.scene'),
  JSON.stringify(sboxScene, null, 2).replace(/"__ALL_BODY_GROUPS__"/g, '18446744073709551615') + '\n');
console.log(`landslide: ${scene.entities.length} scene entities -> scene.json, Assets/scenes/landslide.scene (bodies spawn on the GPU)`);
