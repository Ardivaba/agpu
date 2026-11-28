// Places the scanned props (models/props.json, from props.mjs) on the island and writes them into scene.json as
// entities 1000+ with a Prop component. The island's shape is the same function the GPU bakes (Isl.Height, ported
// here); each Prop also snaps itself onto the exact terrain on its first tick.
// Usage: node examples/island-gs/tools/place.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const catalog = JSON.parse(fs.readFileSync(path.join(root, "models/props.json"), "utf8"));
const scenePath = path.join(root, "scene.json");
const scene = JSON.parse(fs.readFileSync(scenePath, "utf8"));

// ---- the island's shape (Isl.gs) ------------------------------------------------------------------------------------
import { height, veg, slope } from "./island-height.mjs";

// ---- a seeded random ----------------------------------------------------------------------------------------------
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

// ---- placement --------------------------------------------------------------------------------------------------
const placed = [];   // [x, z, radius]
const free = (x, z, r) => placed.every(([px, pz, pr]) => Math.hypot(x - px, z - pz) > r + pr);
const names = Object.keys(catalog);
const of = (set) => names.filter((n) => catalog[n].set === set);
const entities = [];
let id = 1000;
function add(name, x, z, scale, opts = {}) {
  const c = catalog[name];
  const yaw = rnd() * Math.PI * 2;
  const tall = (c.max[1] - c.min[1]) * scale;
  const setName = c.set;
  entities.push({
    id: id++, name: `${name} ${id}`, mesh: name, material: "prop",
    position: [x, height(x, z), z], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], scale: [scale, scale, scale],
    // Native custom-mesh shadows are vertex-only: leaf-card alpha is not evaluated there yet.
    castShadows: c.kind === "rock",
    components: [{ type: "Prop", Albedo: `models/${setName}_albedo.png`, Normal: `models/${setName}_normal.png`,
      Kind: c.kind === "rock" ? 0 : c.kind === "tree" ? 1 : 2, Atlas: c.multi, Sink: opts.sink ?? 0, Height: tall, Sway: opts.sway ?? 1 }],
  });
  placed.push([x, z, opts.radius ?? Math.max(c.max[0] - c.min[0], c.max[2] - c.min[2]) * scale * 0.5]);
}
function scatter(count, tries, test, place) {
  let n = 0;
  for (let i = 0; i < tries && n < count; i++) {
    const x = (rnd() - 0.5) * 300, z = (rnd() - 0.5) * 300;
    const h = height(x, z);
    if (test(x, z, h)) { place(x, z, h); n++; }
  }
  return n;
}

const trees = [...of("island_tree_01"), ...of("island_tree_02"), ...of("island_tree_03")];
const treeSpots = [];
scatter(16, 20000, (x, z, h) => h > 4.5 && h < 24 && veg(x, z, h) > 0.6 && slope(x, z) < 0.45 && free(x, z, 9), (x, z) => {
  const s = 1.7 + rnd() * 0.9;
  add(pick(trees), x, z, s, { sink: 0.15, sway: 0.8, radius: 6 });
  treeSpots.push([x, z]);
});
// big coastal rocks where the sand meets the sea, and a few out in the shallows
scatter(12, 20000, (x, z, h) => h > -1.2 && h < 0.8 && free(x, z, 4), (x, z) => add(pick(of("coast_rocks_05")), x, z, 0.8 + rnd() * 0.9, { sink: 0.35 }));
// boulders on the slopes and at the top of the beach
scatter(14, 20000, (x, z, h) => h > 2.5 && h < 26 && slope(x, z) > 0.25 && free(x, z, 3), (x, z) => add(pick(of("boulder_01")), x, z, 0.8 + rnd() * 1.6, { sink: 0.25 }));
// mossy rocks in small clusters in the grass
scatter(14, 20000, (x, z, h) => veg(x, z, h) > 0.5 && free(x, z, 3), (x, z) => {
  const k = 2 + Math.floor(rnd() * 3);
  for (let j = 0; j < k; j++) {
    const a = rnd() * 6.28, r = rnd() * 2.5, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    if (free(px, pz, 0.6)) add(pick(of("rock_moss_set_02")), px, pz, 1 + rnd() * 1.6, { sink: 0.12 });
  }
});
// undergrowth round the trees: ferns, calatheas, anthuriums, a pachira or two
const under = [...of("fern_02"), ...of("calathea_orbifolia_01"), ...of("anthurium_botany_01")];
for (const [tx, tz] of treeSpots) {
  const k = 8 + Math.floor(rnd() * 8);
  for (let j = 0; j < k; j++) {
    const a = rnd() * 6.28, r = 1.5 + rnd() * 5.5, px = tx + Math.cos(a) * r, pz = tz + Math.sin(a) * r;
    const h = height(px, pz);
    if (veg(px, pz, h) > 0.4 && slope(px, pz) < 0.7 && free(px, pz, 0.3)) add(pick(under), px, pz, 1.3 + rnd() * 1.5, { sink: 0.02, sway: 1, radius: 0.3 });
  }
  if (rnd() < 0.4) {
    const a = rnd() * 6.28, px = tx + Math.cos(a) * 6, pz = tz + Math.sin(a) * 6;
    if (free(px, pz, 1)) add(of("pachira_aquatica_01")[0], px, pz, 1 + rnd() * 0.4, { sink: 0.05, sway: 0.8 });
  }
}
// clumps of plants along the edge of the grass
scatter(30, 20000, (x, z, h) => { const v = veg(x, z, h); return v > 0.2 && v < 0.7 && free(x, z, 1); }, (x, z) => {
  const k = 2 + Math.floor(rnd() * 4);
  for (let j = 0; j < k; j++) {
    const a = rnd() * 6.28, r = rnd() * 1.2;
    add(pick(under), x + Math.cos(a) * r, z + Math.sin(a) * r, 1.2 + rnd() * 1.2, { sink: 0.02, radius: 0.25 });
  }
});

// ---- write the scene ------------------------------------------------------------------------------------------------
scene.entities = scene.entities.filter((e) => e.id < 1000).concat(entities);
const used = new Set(entities.map((e) => e.mesh));
scene.meshes = (scene.meshes || []).filter((m) => !m.gltf?.startsWith("models/")).concat([...used].map((n) => ({ name: n, gltf: `models/${n}.glb` })));
scene.materials = (scene.materials || []).filter((m) => m.name !== "prop").concat([{ name: "prop", color: [1, 1, 1, 1], roughness: 0.8 }]);
fs.writeFileSync(scenePath, JSON.stringify(scene, null, 2) + "\n");
console.log(`placed ${entities.length} props (${used.size} meshes)`);
