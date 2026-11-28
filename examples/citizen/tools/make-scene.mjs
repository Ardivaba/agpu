// Generates the citizen example's s&box scene (Assets/scenes/citizen.scene): four citizens with a SkinnedModelRenderer,
// a CapsuleCollider, a kinematic Rigidbody and the CitizenController GPU component (player slots 0-3), on a floor with
// walls, stairs, a tall block and some crates. s&box space: inches, X forward, Y left, Z up.
//
// There is no runtime scene.json here: the citizen mesh and its animations come from models/citizen/citizen.vmdl, which
// the editor's Play exports to .sgpu/play/ (project.json points there, so sgpu-player can run this folder after a Play).
//   node examples/citizen/tools/make-scene.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const guid = (s) => {
  const h = createHash('md5').update('sgpu-citizen:' + s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const deg = Math.PI / 180;
const qAxis = (axis, d) => { const s = Math.sin(d * deg / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(d * deg / 2)]; };
const ident = [0, 0, 0, 1];
const BOX = 50;   // models/dev/box.vmdl is a 50 in cube
const vec = (v) => v.map((x) => +x.toFixed(6)).join(',');

// ---------------------------------------------------------------- the course
const boxes = [];
const box = (name, pos, size, tint, body = 'static') => boxes.push({ name, pos, size, tint, body });
const C = { floor: [0.36, 0.38, 0.42, 1], wall: [0.55, 0.57, 0.62, 1], step: [0.85, 0.55, 0.15, 1],
            crates: [[0.7, 0.08, 0.05, 1], [0.04, 0.22, 0.6, 1], [0.85, 0.6, 0.05, 1]] };
box('Floor', [0, 0, -10], [1600, 1600, 20], C.floor);
box('Wall', [400, 0, 60], [20, 500, 120], C.wall);
box('Wall Side', [250, -250, 60], [300, 20, 120], C.wall);
for (let i = 0; i < 6; i++) box(`Stair ${i + 1}`, [-150 - i * 24, 250, (i + 1) * 4], [24, 120, (i + 1) * 8], C.step);
box('Landing', [-150 - 6 * 24 - 48, 250, 24], [96, 120, 48], C.step);
box('Tall Block', [-150, -250, 160], [150, 150, 320], C.wall);
box('Ramp', [100, 350, 30], [200, 100, 8], C.step);   // rotated below
let n = 0;
for (let x = 0; x < 3; x++)
  for (let z = 0; z < 3 - x; z++) box(`Crate ${n}`, [250, 100 + x * 26 + z * 13, 12 + z * 24], [24, 24, 24], C.crates[n++ % 3], 'dynamic');

const citizens = [0, 1, 2, 3].map((p) => ({ name: `Citizen ${p + 1}`, pos: [0, (p - 1.5) * 80, 0], rot: ident, slot: p }));
const camera = { name: 'Main Camera', pos: [-200, 0, 90], rot: qAxis([0, 1, 0], 12), fov: 75 };
const sun = { name: 'Sun', rot: [-0.2, 0.41, 0.33, 0.83], color: [1, 0.95, 0.85, 1] };

// ---------------------------------------------------------------- the s&box .scene
const go = (o, components) => ({
  __guid: guid(o.name), Flags: 0, Name: o.name,
  ...(o.pos ? { Position: vec(o.pos) } : {}), ...(o.rot ? { Rotation: vec(o.rot) } : {}), ...(o.scale ? { Scale: vec(o.scale) } : {}),
  Enabled: true, Components: components,
});
const boxObject = (b) => {
  const rot = b.name === 'Ramp' ? qAxis([0, 1, 0], -16) : ident;   // low end at -X, high end at +X
  const list = [
    { __type: 'Sandbox.ModelRenderer', __guid: guid(`${b.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: 'materials/default.vmat', Model: 'models/dev/box.vmdl', RenderType: 'On', Tint: vec(b.tint) },
    { __type: 'Sandbox.BoxCollider', __guid: guid(`${b.name}/collider`), Scale: vec([BOX, BOX, BOX]), Center: '0,0,0',
      Static: b.body === 'static', IsTrigger: false, Friction: 0.6, Elasticity: 0.05 },
  ];
  if (b.body === 'dynamic')
    list.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${b.name}/rigidbody`), Gravity: true, MotionEnabled: true,
                StartAsleep: false, MassOverride: 0 });
  return go({ name: b.name, pos: b.pos, rot, scale: b.size.map((s) => s / BOX) }, list);
};
const citizenObject = (c) => go(c, [
  { __type: 'Sandbox.SkinnedModelRenderer', __guid: guid(`${c.name}/model`), AnimationGraph: null, BodyGroups: 341,
    BoneMergeTarget: null, CreateAttachments: false, CreateBoneObjects: false, Model: 'models/citizen/citizen.vmdl',
    PlaybackRate: 1, RenderType: 'On', Tint: '1,1,1,1', UseAnimGraph: false },
  // capsule from the floor to 72 in: centre 36 in up (CitizenController's CentreHeight), radius 15 (its Radius)
  { __type: 'Sandbox.CapsuleCollider', __guid: guid(`${c.name}/collider`), Start: '0,0,15', End: '0,0,57', Radius: 15,
    Static: false, IsTrigger: false, Friction: 0, Elasticity: 0 },
  { __type: 'Sandbox.Rigidbody', __guid: guid(`${c.name}/rigidbody`), Gravity: false, MotionEnabled: false,
    StartAsleep: false, MassOverride: 80 },
  { __type: 'Sandbox.GpuComponent', __guid: guid(`${c.name}/gpu/0`), __enabled: true, Flags: 0,
    ComponentType: 'CitizenController', Slot: c.slot },
]);
const gameObjects = [
  go(sun, [{ __type: 'Sandbox.DirectionalLight', __guid: guid('Sun/light'), FogMode: 'Enabled', FogStrength: 1,
             LightColor: vec(sun.color), Shadows: true, SkyColor: '0.18,0.32,0.62,1' }]),
  go(camera, [{ __type: 'Sandbox.CameraComponent', __guid: guid('Main Camera/camera'), BackgroundColor: '0.33333,0.46275,0.52157,1',
                ClearFlags: 'All', FieldOfView: camera.fov, IsMainCamera: true, Orthographic: false, OrthographicHeight: 1204,
                Priority: 1, RenderExcludeTags: '', RenderTags: '', TargetEye: 'None', Viewport: '0,0,1,1', ZFar: 40000, ZNear: 2 }]),
  ...boxes.map(boxObject),
  ...citizens.map(citizenObject),
];
const scene = {
  __guid: guid('scene'),
  GameObjects: gameObjects,
  SceneProperties: { FixedUpdateFrequency: 60, MaxFixedUpdates: 5, NetworkFrequency: 30, NetworkInterpolation: true,
                     ThreadedAnimation: true, TimeScale: 1, UseFixedUpdate: true, NavMesh: { Enabled: false } },
  Title: 'citizen', Description: 'Third-person citizens: walk, run, crouch, jump, ragdoll.',
  ResourceVersion: 1, __references: [], __version: 1,
};
mkdirSync(join(root, 'Assets', 'scenes'), { recursive: true });
// BodyGroups is a u64 (all bits set) that a JS number can't hold exactly: write it as a placeholder, then swap it in.
writeFileSync(join(root, 'Assets', 'scenes', 'citizen.scene'),
  JSON.stringify(scene, null, 2).replace(/"__ALL_BODY_GROUPS__"/g, '18446744073709551615') + '\n');
console.log(`citizen: ${gameObjects.length} objects -> Assets/scenes/citizen.scene`);
