// Generates Pushover's scene from one description in s&box space (inches, X forward, Y left, Z up):
//   Assets/scenes/pushover.scene   the s&box scene the editor opens: GameObjects with ModelRenderers, colliders,
//                                  Rigidbodies and GPU components (PushoverRound, PushoverPlayer, PushoverCrate)
//   scene.json                     the same scene in the sgpu runtime format (meters, +Y up), what the editor's exporter
//                                  writes on Play; sgpu-player runs this folder directly
//   node examples/pushover/tools/make-scene.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const guid = (s) => {
  const h = createHash('md5').update('sgpu-pushover:' + s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const deg = Math.PI / 180;
const qAxis = (axis, d) => { const s = Math.sin(d * deg / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(d * deg / 2)]; };
const ident = [0, 0, 0, 1];
const IN = 39.37;   // inches per meter
const BOX = 50;     // models/dev/box.vmdl is a 50 in cube

// ---------------------------------------------------------------- the arena (s&box space)
const objects = [];
let crateCount = 0;
function box(name, pos, size, tint, { rot = ident, body = 'static', components, density } = {}) {
  objects.push({ name, model: 'box', pos, rot, scale: size.map((s) => s / BOX), tint, body, density, components });
}
const C = { floor: [0.36, 0.38, 0.42, 1], trim: [0.85, 0.55, 0.15, 1], pillar: [0.2, 0.22, 0.26, 1],
            crates: [[0.7, 0.08, 0.05, 1], [0.04, 0.22, 0.6, 1], [0.85, 0.6, 0.05, 1]], player: [0.9, 0.9, 0.95, 1] };

// platform: 40 x 40 m, 1 m thick, top at z = 0; low curbs on two sides (the other two are open)
box('Platform', [0, 0, -0.5 * IN], [40 * IN, 40 * IN, IN], C.floor);
box('Curb North', [19.75 * IN, 0, 0.25 * IN], [0.5 * IN, 40 * IN, 0.5 * IN], C.trim);
box('Curb South', [-19.75 * IN, 0, 0.25 * IN], [0.5 * IN, 40 * IN, 0.5 * IN], C.trim);
// two ramps and four pillars
box('Ramp East', [0, -6 * IN, 0.9 * IN], [5 * IN, 8 * IN, 0.4 * IN], C.trim, { rot: qAxis([1, 0, 0], 12) });
box('Ramp West', [0, 6 * IN, 0.9 * IN], [5 * IN, 8 * IN, 0.4 * IN], C.trim, { rot: qAxis([1, 0, 0], -12) });
for (const [x, y] of [[-12, -12], [12, -12], [-12, 12], [12, 12]])
  box(`Pillar ${x} ${y}`, [x * IN, y * IN, 2 * IN], [1.5 * IN, 1.5 * IN, 4 * IN], C.pillar);

// crates: four pyramids, four towers and a ring of small ones
function crate(x, y, z, s = 1) {
  const n = crateCount++;
  box(`Crate ${n}`, [x, y, z], [s * IN, s * IN, s * IN], C.crates[n % 3],
      { body: 'dynamic', density: 300, components: [{ type: 'PushoverCrate' }] });
}
for (const [cx, cy, alongX] of [[10, 0, false], [-10, 0, false], [0, 14, true], [0, -14, true]])
  for (let row = 0; row < 5; row++)
    for (let i = 0; i < 5 - row; i++) {
      const off = (i - (4 - row) / 2) * 1.05;
      crate((cx + (alongX ? off : 0)) * IN, (cy + (alongX ? 0 : off)) * IN, (0.5 + row) * IN);
    }
for (const [cx, cy] of [[-6, -6], [6, 6], [-6, 6], [6, -6]])
  for (let h = 0; h < 6; h++) crate(cx * IN, cy * IN, (0.5 + h) * IN);
for (let i = 0; i < 40; i++) {
  const a = i * 2.39996, r = 4 + (i % 10) * 1.3;
  crate(Math.cos(a) * r * IN, Math.sin(a) * r * IN, 0.35 * IN, 0.7);
}

// eight player avatars: kinematic capsules parked under the world until their slot connects
const players = [];
for (let p = 0; p < 8; p++)
  players.push({ name: `Player ${p + 1}`, model: 'box', pos: [p * 80 - 280, 0, -2000], rot: ident,
                 scale: [0.63, 0.63, 1.42], tint: C.player, body: 'kinematic', capsule: true,
                 components: [{ type: 'PushoverPlayer', Slot: p }] });
const game = { name: 'Game', pos: [0, 0, 0], components: [{ type: 'PushoverRound' }] };
// rains GPU physics boxes onto the arena from 700 in up; turn its Rate up in the inspector
const spawner = { name: 'Box Spawner', pos: [0, 0, 700], components: [{ type: 'BoxSpawner', Rate: 10 }] };
const camera = { name: 'Main Camera', pos: [-30 * IN, 0, 14 * IN], rot: qAxis([0, 1, 0], 25), fov: 70 };
const sun = { name: 'Sun', rot: [-0.2, 0.41, 0.33, 0.83], color: [1, 0.95, 0.85, 1] };
const lamp = { name: 'Centre Light', pos: [0, 0, 6 * IN], color: [1, 0.6, 0.3, 1], radius: 18 * IN };

// ---------------------------------------------------------------- runtime scene.json (meters, +Y up)
const toPoint = ([x, y, z]) => [-y / IN, z / IN, -x / IN];
const toQuat = ([x, y, z, w]) => [-y, z, -x, w];
const toScale = ([x, y, z]) => [y, z, x];
const rotate = (q, v) => {
  const [x, y, z, w] = q, [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
};
const r6 = (v) => v.map((x) => Math.round(x * 1e6) / 1e6);
const ids = new Map();
let nextId = 1;
for (const o of [...objects, ...players, game, spawner, camera]) ids.set(o.name, nextId++);
const runtimeComponents = (list) => (list || []).map(({ type, ...fields }) => ({ type, enabled: true, ...fields }));
const runtimeBody = (o) => o.capsule
  ? { type: o.body, shape: 'capsule', radius: 0.4 / o.scale[0], height: 1.8 / o.scale[2], friction: 0, restitution: 0 }   // local, before the entity scale
  : { type: o.body, shape: 'box', size: [BOX / IN, BOX / IN, BOX / IN], friction: 0.6, restitution: 0.05, ...(o.density ? { density: o.density } : {}) };

const scene = {
  schema: 1,
  camera: { position: r6(toPoint(camera.pos)), rotation: r6(toQuat(camera.rot)), fov: 60, near: 0.1, far: 500 },
  environment: {
    sky_top: [0.18, 0.32, 0.62], sky_horizon: [0.72, 0.78, 0.86],
    sun: { direction: r6(toPoint(rotate(sun.rot, [1, 0, 0])).map((x) => x * IN)), color: sun.color.slice(0, 3), intensity: 1.8 },
    ambient: [0.12, 0.14, 0.18], fog: { color: [0.72, 0.78, 0.86], density: 0.004 },
  },
  materials: [{ name: 'dev', color: [1, 1, 1, 1], roughness: 0.7 }],
  meshes: [{ name: 'box', primitive: 'box', size: [BOX / IN, BOX / IN, BOX / IN] }],
  entities: [],
  lights: [{ type: 'point', color: lamp.color.slice(0, 3), intensity: 1.5, range: lamp.radius / IN, position: r6(toPoint(lamp.pos)) }],
};
for (const o of [...objects, ...players]) {
  const e = { id: ids.get(o.name), name: o.name, position: r6(toPoint(o.pos)), rotation: r6(toQuat(o.rot)),
              scale: r6(toScale(o.scale)), mesh: 'box', material: 'dev', tint: o.tint, body: runtimeBody(o) };
  if (o.components) e.components = runtimeComponents(o.components);
  scene.entities.push(e);
}
scene.entities.push({ id: ids.get(spawner.name), name: spawner.name, position: r6(toPoint(spawner.pos)), rotation: ident, scale: [1, 1, 1],
                      components: runtimeComponents(spawner.components) });
scene.entities.push({ id: ids.get(game.name), name: game.name, position: [0, 0, 0], rotation: ident, scale: [1, 1, 1],
                      components: runtimeComponents(game.components) });
writeFileSync(join(root, 'scene.json'), JSON.stringify(scene, null, 1) + '\n');

// ---------------------------------------------------------------- the s&box .scene
const vec = (v) => v.map((x) => +x.toFixed(6)).join(',');
const gpuComponent = (owner, i, { type, ...fields }) =>
  ({ __type: 'Sandbox.GpuComponent', __guid: guid(`${owner}/gpu/${i}`), __enabled: true, Flags: 0, ComponentType: type, ...fields });
const go = (o, components) => ({
  __guid: guid(o.name), Flags: 0, Name: o.name,
  ...(o.pos ? { Position: vec(o.pos) } : {}), ...(o.rot ? { Rotation: vec(o.rot) } : {}), ...(o.scale ? { Scale: vec(o.scale) } : {}),
  Enabled: true, Components: components,
});
const physicsComponents = (o) => {
  const list = [];
  if (o.capsule) {
    list.push({ __type: 'Sandbox.CapsuleCollider', __guid: guid(`${o.name}/collider`), Start: '0,0,-12.6', End: '0,0,12.6',
                Radius: 25, Static: false, IsTrigger: false, Friction: 0, Elasticity: 0 });
  } else {
    list.push({ __type: 'Sandbox.BoxCollider', __guid: guid(`${o.name}/collider`), Scale: vec([BOX, BOX, BOX]), Center: '0,0,0',
                Static: o.body === 'static', IsTrigger: false, Friction: 0.6, Elasticity: 0.05 });
  }
  if (o.body !== 'static')
    list.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${o.name}/rigidbody`), Gravity: true, MotionEnabled: o.body === 'dynamic',
                StartAsleep: false, MassOverride: 0 });
  return list;
};
const gameObjects = [
  go(sun, [{ __type: 'Sandbox.DirectionalLight', __guid: guid('Sun/light'), FogMode: 'Enabled', FogStrength: 1,
             LightColor: vec(sun.color), Shadows: true, SkyColor: '0.18,0.32,0.62,1' }]),
  go(lamp, [{ __type: 'Sandbox.PointLight', __guid: guid('Centre Light/light'), LightColor: vec(lamp.color), Radius: lamp.radius,
              Shadows: false }]),
  go(camera, [{ __type: 'Sandbox.CameraComponent', __guid: guid('Main Camera/camera'), BackgroundColor: '0.33333,0.46275,0.52157,1',
                ClearFlags: 'All', FieldOfView: camera.fov, IsMainCamera: true, Orthographic: false, OrthographicHeight: 1204,
                Priority: 1, RenderExcludeTags: '', RenderTags: '', TargetEye: 'None', Viewport: '0,0,1,1', ZFar: 40000, ZNear: 4 }]),
  go(game, game.components.map((c, i) => gpuComponent(game.name, i, c))),
  go(spawner, spawner.components.map((c, i) => gpuComponent(spawner.name, i, c))),
  ...[...objects, ...players].map((o) => go(o, [
    { __type: 'Sandbox.ModelRenderer', __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: 'materials/default.vmat', Model: 'models/dev/box.vmdl', RenderType: 'On', Tint: vec(o.tint) },
    ...physicsComponents(o),
    ...(o.components || []).map((c, i) => gpuComponent(o.name, i, c)),
  ])),
];
const sboxScene = {
  __guid: guid('scene'),
  GameObjects: gameObjects,
  SceneProperties: { FixedUpdateFrequency: 60, MaxFixedUpdates: 5, NetworkFrequency: 30, NetworkInterpolation: true,
                     ThreadedAnimation: true, TimeScale: 1, UseFixedUpdate: true, NavMesh: { Enabled: false } },
  Title: 'pushover', Description: 'Shove crates off a floating platform with a force gun.',
  ResourceVersion: 1, __references: [], __version: 1,
};
mkdirSync(join(root, 'Assets', 'scenes'), { recursive: true });
// BodyGroups is a u64 (all bits set) that a JS number can't hold exactly: write it as a placeholder, then swap it in.
writeFileSync(join(root, 'Assets', 'scenes', 'pushover.scene'),
  JSON.stringify(sboxScene, null, 2).replace(/"__ALL_BODY_GROUPS__"/g, '18446744073709551615') + '\n');
console.log(`pushover: ${scene.entities.length} entities (${crateCount} crates) -> scene.json, Assets/scenes/pushover.scene`);
