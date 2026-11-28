// Flood lab scene: one Cube room (Room 111 of examples/cube, the green one) with the Flood on it, one prisoner,
// and floating / bobbing / sinking balls and crates. Internal space (metres, +Y up), like the cube's scene.json.
//   node examples/flood-lab/tools/make-scene.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cube = JSON.parse(fs.readFileSync(path.join(root, '..', 'cube', 'scene.json'), 'utf8'));
const INCH = 0.0254;
const r6 = (x) => +x.toFixed(6);
const toInt = (p) => [-p[1], p[2], -p[0]].map((x) => r6(x * INCH));   // s&box inches -> internal metres

const room = structuredClone(cube.entities.find((e) => e.id === 9));
room.components[0].Light = 0;
room.components[0].StartDanger = 0;
room.components.push({ type: 'Flood', enabled: true });

const prisoner = structuredClone(cube.entities.find((e) => e.id === 130));
prisoner.position = toInt([-110, 70, -191]);
const gibs = cube.entities.filter((e) => e.components?.[0]?.type === 'Gib' && e.components[0].Owner === 130);

// water: 0.0164 kg per cubic inch. Balls by density relative to water: floaters, bobbers, sinkers.
const WATER = 0.016387;
const camera = { id: 999, name: 'Lab Camera', position: [0, 0, 0], rotation: [0, 0, 0, 1], components: [{ type: 'LabCam', enabled: true, Mode: +(process.env.LABCAM ?? 1) }] };
const entities = [room, prisoner, camera];
let id = 1000;
const ball = (name, at, r, rel, material) => {
  const mass = +(WATER * rel * (4 / 3) * Math.PI * r * r * r).toFixed(3);
  entities.push({ id: id++, name, position: toInt(at), rotation: [0, 0, 0, 1], mesh: `ball_${r}`, material,
    body: { type: 'dynamic', shape: 'sphere', radius: r6(r * INCH), mass, friction: 0.5, restitution: 0.4, gravity_scale: 0 } });
};
const crate = (name, at, half, rel, material, yaw) => {
  const mass = +(WATER * rel * 8 * half[0] * half[1] * half[2]).toFixed(3);
  const a = (yaw * Math.PI) / 360;
  entities.push({ id: id++, name, position: toInt(at), rotation: [0, r6(Math.sin(a)), 0, r6(Math.cos(a))],
    mesh: `crate_${half.join('x')}`, material,
    body: { type: 'dynamic', shape: 'box', size: toSize(half), mass, friction: 0.6, restitution: 0.2, gravity_scale: 0 } });
};
const toSize = (h) => [h[1] * 2 * INCH, h[2] * 2 * INCH, h[0] * 2 * INCH].map(r6);

// floaters (rubber, a third as dense as water)
ball('Float 1', [60, -40, -170], 12, 0.3, 'rubber');
ball('Float 2', [90, 60, -176], 10, 0.3, 'rubber');
ball('Float 3', [-40, 110, -178], 8, 0.25, 'rubber');
ball('Float 4', [130, -120, -172], 12, 0.3, 'rubber');
// bobbers (nearly neutral: they ride low and roll with the waves)
ball('Bob 1', [-90, -100, -176], 10, 0.8, 'buoy');
ball('Bob 2', [20, 140, -178], 8, 0.85, 'buoy');
ball('Bob 3', [140, 20, -176], 10, 0.75, 'buoy');
// sinkers (steel and stone: they settle on the floor, slowed by the water)
ball('Sink 1', [-130, 30, -180], 8, 3.0, 'chrome');
ball('Sink 2', [40, -140, -180], 10, 1.4, 'stone');
// crates: wood floats, steel sinks
crate('Crate 1', [-60, -150, -176], [16, 16, 16], 0.45, 'wood', 20);
crate('Crate 2', [100, 130, -180], [12, 18, 12], 0.5, 'wood', -35);
crate('Crate 3', [-150, -40, -180], [12, 12, 12], 2.5, 'steel', 10);

const meshes = cube.meshes.filter((m) => m.name === 'room' || m.name === 'citizen');
for (const e of entities) {
  if (!e.mesh || meshes.some((m) => m.name === e.mesh)) continue;
  if (e.mesh.startsWith('ball_')) meshes.push({ name: e.mesh, primitive: 'sphere', radius: r6(+e.mesh.slice(5) * INCH), segments: 32 });
  else { const h = e.mesh.slice(6).split('x').map(Number); meshes.push({ name: e.mesh, primitive: 'box', size: toSize(h) }); }
}
const materials = [...cube.materials,
  { name: 'buoy', color: [0.95, 0.75, 0.1, 1], roughness: 0.4, emissive: [0.05, 0.035, 0] },
  { name: 'stone', color: [0.35, 0.36, 0.38, 1], roughness: 0.85 },
  { name: 'wood', color: [0.55, 0.36, 0.18, 1], roughness: 0.75 },
  { name: 'steel', color: [0.55, 0.57, 0.6, 1], roughness: 0.3, metallic: 1 }];

const scene = { schema: cube.schema, camera: cube.camera, environment: cube.environment, materials, meshes,
  entities: [...entities, ...gibs], lights: [cube.lights[8]] };
fs.writeFileSync(path.join(root, 'scene.json'), JSON.stringify(scene, null, 1));
console.log(`scene.json: ${scene.entities.length} entities`);
