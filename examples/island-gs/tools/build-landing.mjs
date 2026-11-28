// Tidewatch Landing: deliberate beach arrival, pier, camp and a route through a sheltered grove to the lookout.
// Prepare stylized-props.mjs, coastal-props.mjs, harbor-props.mjs, cave-props.mjs and lantern-light.mjs first. This script owns the example's layout.
// Optional locally owned Synty packs are prepared by synty-props.mjs; --free selects only the free/original assets.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { height, slope } from "./island-height.mjs";
import { localFloor } from "./cave-shape.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalogs = ["stylized", "coastal", "harbor", "cave", "lighting"].map(dir => JSON.parse(fs.readFileSync(path.join(root, `models/${dir}/props.json`), "utf8")));
const syntyPath = path.join(root, "models/synty/props.json");
const useSynty = !process.argv.includes("--free") && fs.existsSync(syntyPath);
if (useSynty) catalogs.push(JSON.parse(fs.readFileSync(syntyPath, "utf8")));
const catalog = Object.assign({}, ...catalogs);
const scenePath = path.join(root, "scene.json");
const source = fs.readFileSync(scenePath, "utf8");
const scene = JSON.parse(source);
const backup = path.join(root, ".sgpu/before-landing-scene.json");
fs.mkdirSync(path.dirname(backup), { recursive: true });
if (!fs.existsSync(backup)) fs.writeFileSync(backup, source);

// Keep the island systems, replacing the old ring of generated palms and all scattered props.
scene.entities = scene.entities.filter(e => e.id < 1000 && !e.components?.some(c => ["Palms", "WalkableDeck", "CaveShelter", "BioTide", "CoastalOcclusion", "IslandLamp"].includes(c.type)));
scene.environment.bloom = { enabled: true, intensity: 0.12, threshold: 0.75, knee: 0.375 };
scene.entities.push({ id: 20, name: "Tidewatch landing walking surface", position: [77, 1.8, 50],
  components: [{ type: "WalkableDeck", Direction: [1, 0], Length: 19, Width: 3, RampLength: 3, Rise: 1, StairSteps: 6 }] });
scene.entities.push({ id: 21, name: "Hearthstone cave interior", position: [18, 10.2, 31],
  components: [{ type: "CaveShelter", Direction: [0, -1], Width: 6.9, Depth: 6.9, Front: -3.5, Height: 4.05, ApproachLength: 7, CacheRenderProfile: false }] });
scene.entities.push({ id: 22, name: "Tidewatch living sea", position: [0, 0, 0], components: [
  { type: "BioTide" },
  { type: "ParticleEmitter", Rate: 0, Burst: 4096, Lifetime: [0, 0], Speed: [0, 0], Gravity: [0, 0, 0],
    Size: [4.5, 4.5, 4.5, 4.5], Color0: [1, 1, 1, 1], Color1: [1, 1, 1, 1], Color2: [1, 1, 1, 1], Color3: [1, 1, 1, 1],
    Sprite: "builtin:spark", Blend: "Additive", Brightness: 1, Lighting: 0, Shadows: 0, Softness: 0, Reserve: 4096 }
] });
scene.entities.push({ id: 23, name: "Coastal contact and canopy visibility", position: [0, 0, 0],
  components: [{ type: "CoastalOcclusion" }] });
let id = 1000;
const used = new Set();
const planted = [];
function add(name, x, z, scale = 1, yaw = 0, opts = {}) {
  const a = catalog[name];
  if (!a || !fs.existsSync(path.join(root, a.mesh))) throw new Error(`Prepare missing asset ${name} before building the landing.`);
  const kind = a.kind === "tree" ? 1 : a.kind === "plant" ? 2 : 0;
  const fixed = opts.y !== undefined;
  const radius = opts.radius ?? (kind === 1 || kind === 2 ? (a.rootRadius || 0.12) * scale : Math.min((a.footprintRadius || 0.5) * scale * 0.72, 2.5));
  const sink = opts.sink ?? (kind === 0 ? 0.16 : 0.08);
  let y = height(x, z);
  if (!fixed && radius > 0) for (let k = 0; k < 16; k++) {
    const angle = k * Math.PI / 8;
    for (const r of kind === 0 ? [radius, radius * 0.5] : [radius]) y = Math.min(y, height(x + Math.cos(angle) * r, z + Math.sin(angle) * r));
  }
  y = fixed ? opts.y : y - sink;
  if (!fixed && kind > 0 && y < 0.4) throw new Error(`${name} at ${x},${z} needs dry ground above the swash.`);
  const prop = { type: "Prop", Albedo: a.albedo, Normal: a.normal, Kind: kind, Atlas: a.multi,
    LeafMaterials: a.leafMaterials, AlphaCutoff: a.alphaCutoff, Height: (a.max[1] - a.min[1]) * scale,
    Sway: kind === 1 ? 0.28 : kind === 2 ? 0.5 : 0,
    SnapToTerrain: !fixed, FootprintRadius: radius, Sink: sink,
    TerrainDrape: !!opts.drape,
    CollisionRadius: opts.solid ?? (kind === 1 ? Math.min(radius, 0.36) : 0) };
  if (kind !== 0) prop.LeafPalette = name.includes("palm") ? [0.07, 0.2, 0.045, 0.55] : [0.065, 0.18, 0.04, 0.94];
  if (opts.emissive) { prop.EmissiveMaterials = 1; prop.Emissive = opts.emissive; }
  const angle = yaw * Math.PI / 180;
  scene.entities.push({ id: id++, name: opts.name || a.original || name, mesh: name, material: "prop",
    position: [x, y, z], rotation: [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)], scale: [scale, scale, scale],
    castShadows: opts.castShadows ?? true, components: [prop] });
  used.add(name);
  planted.push({ name, x, z, y, radius, fixed, slope: slope(x, z) });
}

function addFitted(preferred, fallback, x, z, targetHeight, yaw, opts = {}) {
  const name = useSynty ? preferred : fallback;
  const a = catalog[name];
  add(name, x, z, targetHeight / (a.max[1] - a.min[1]), yaw, opts);
}

// The working landing projects out of the inlet; stairs connect to sand at the low-water line.
for (const x of [82, 86, 90, 94]) add("harbor_pier_section", x, 50, 1, 90, { y: 1.8, name: "Tidewatch pier" });
add("harbor_stairs", 78.5, 50, 1, 90, { y: 1.8, name: "Landing steps" });
add("harbor_bollard", 94.8, 51.05, 1, 90, { y: 1.8, name: "Mooring cleat" });
add("harbor_bollard", 94.8, 48.95, 1, 90, { y: 1.8, name: "Mooring cleat" });
addFitted("realm_barrel_03", "qt_barrel", 81.2, 51.05, 0.89, 12, { y: 1.8, solid: 0.42, name: "Fresh water for arriving boats" });
add("harbor_waypost", 77, 55.5, 1, -146.7, { radius: 0.12, sink: 0.035, name: "Camp and lookout trail marker" });

// Furniture shares a southwest camp bay. Its feet and guy lines stay outside the whole 2.4m trail corridor.
add("harbor_canvas_shelter", 55, 73.5, 1, 180, { radius: 2.5, sink: 0.035, name: "Tidewatch canvas shelter" });
add("harbor_bench", 55.7, 72.8, 1, 180, { radius: 0.55, sink: 0.025, name: "Lookout crew bench" });
addFitted("realm_chest_02", "qt_chest", 53.4, 73.4, 0.62, -45, { radius: 0.45, sink: 0.025, solid: 0.55, name: "Chart and supply chest" });
addFitted("realm_barrel_01", "qt_barrel", 58.2, 72.7, 0.96, 18, { radius: 0.4, sink: 0.025, solid: 0.44, name: "Rainwater barrel" });
addFitted("realm_barrel_02", "qt_barrel", 58.7, 74, 0.73, -25, { radius: 0.3, sink: 0.025, solid: 0.34, name: "Spare supplies" });
add("harbor_driftwood", 62.5, 69.7, 0.85, 45, { radius: 0.3, sink: 0.045, name: "Driftwood seat beside the camp" });

// Long axes follow the beach contours. Ground the narrow contact strip, not a circle as wide as the log is long.
add("harbor_branch_log", 78, 68, 1.05, 60, { radius: 0.3, sink: 0.045, name: "Storm-washed forked timber" });
add("harbor_driftwood", 72, 79, 0.78, 40, { radius: 0.2, sink: 0.04, name: "Weathered log at the high-tide line" });
add("harbor_driftwood", 89, 23, 0.95, 30, { radius: 0.2, sink: 0.035, name: "Northern beach driftwood" });

if (useSynty) {
  // A boat hauled above the wash, its oar and repair supplies, give the landing a clear working purpose.
  add("realm_rowboat",78,62,1,22,{radius:0.3,sink:0.065,solid:0.75,name:"Tidewatch fishing boat hauled ashore"});
  add("realm_oar",79.4,62,0.85,-68,{radius:0.08,sink:0.015,name:"Oar beside the beached boat"});
  add("realm_anchor_laid",81,65.8,0.65,-18,{radius:0.2,sink:0.025,name:"Recovered anchor beside the wrack"});
  add("realm_ropes",80.1,64.7,1,15,{radius:0.1,sink:0,drape:true,name:"Boat's coiled mooring line"});
  add("pirate_wood_plank",86.5,51,0.35,90,{y:1.8,name:"Replacement planks drying on the pier"});
  add("pirate_fishing_crate",76,59.5,1,22,{radius:0.25,sink:0.025,solid:0.38,name:"Fishing supplies ready to load"});
  add("isles_harpoon_crate",72.5,61.5,0.8,-68,{radius:0.2,sink:0.055,solid:0.45,name:"Spare harpoons for the fishing crew"});
  // Cargo sits against the outer rail, leaving the centre of the deck open.
  add("realm_crate_03",84,51.05,1,0,{y:1.8,solid:0.4,name:"Cargo awaiting collection"});
  add("realm_lantern",84.15,51.05,0.7,20,{y:1.8+catalog.realm_crate_03.max[1]-0.015,name:"Landing lantern resting on cargo"});
  add("harbor_lantern_light",84.15,51.05,0.7,20,{y:1.8+catalog.realm_crate_03.max[1]-0.015,
    emissive:[12,7,2.4,1],castShadows:false,name:"Warm windows behind the lantern bars"});
  scene.entities.push({ id: 24, name: "Landing lantern light", position: [84.15,1.8+catalog.realm_crate_03.max[1]-0.015+0.26*0.7,51.05],
    components: [{ type: "IslandLamp", Tint: [1,0.43,0.12,1], Intensity: 3, Range: 6 }] });
  add("realm_ropes",92.8,51.0,0.9,-15,{y:1.805,name:"Spare mooring line on the pier"});
  add("realm_crate_04",59.8,72.8,1,18,{radius:0.25,sink:0.025,solid:0.4,name:"Dry camp provisions"});
  add("isles_vase_02",50.7,73.2,1.2,25,{radius:0.14,sink:0.02,name:"Water jar beside the camp"});
  add("isles_message_bottle_laid",74,77.6,1,-35,{radius:0.04,sink:0.008,name:"A message washed above the tide"});
}

// Sculpted outcrops enclose the cove without blocking its entrance or the pier approach.
const rockGroups = [[97,18,1.7],[104,16,1.25],[91,20,0.9],[111,26,1.9],[99,88,1.6],[106,87,1.2],[92,85,0.85],
  [46,80,1.05],[43,78,0.75],[36,39,1.2],[34,36,0.8],[-6.5,9,1.4],[-17,14,0.9],[-27,-9,1.15],[-31,-8,0.8]];
rockGroups.forEach(([x,z,s],i) => add(`qt_rock_medium_${1+i%3}`, x,z,s,i === 12 ? 50 : i === 14 ? 70 : i*57,
  { radius: i === 12 ? 0.5 : i === 14 ? 0.4 : undefined, sink: 0.08, solid: s * 0.65, name: "Grounded coastal outcrop" }));

// The palms form sheltering groves, with clear trunks framing each view. Five authored silhouettes replace the old ring.
const palms = [[65,73,1.55,20],[69,78,1.35,-35],[47,72,1.65,80],[45,65,1.35,-20],[51,78,1.1,130],
  [70,39,1.5,170],[75,30,1.4,115],[83,22,1.45,-15],[85,15,1.2,40],
  [69,72,1.55,-80],[61,80,1.4,20],[66,81,1.05,60],
  [31,74,1.4,-30],[26,69,1.1,45],[10,81,1.45,100],[6,77,1.2,-75],
  [-42,54,1.5,20],[-49,48,1.2,55],[-72,-22,1.4,130],[-67,-30,1.1,35]];
palms.forEach(([x,z,s,yaw],i) => add(`qt_palm_${1+i%3}`,x,z,s,yaw,{ sink: 0.12, name: "Tidewatch coconut grove" }));
add("qt_palm_4", 49,76,0.9,90,{ sink:0.1, name:"Young leaning palm" });
add("qt_palm_5", 63,83,1.1,-25,{ sink:0.08, name:"Young beach palm" });

// Broadleaf trees gather inland. The path through their edges stays legible and clear.
const grove = [[33,44,1.05],[20,53,1.15],[10,38,1.05],[7,44,0.9],[-4,35,1.1],[-12,23,0.95],[-35,21,1.0],[-49,6,1.1],[-45,-22,0.95],[-18,-37,1.05]];
grove.forEach(([x,z,s],i) => add(`qt_commontree_${1+i%5}`,x,z,s,i*83,{ sink:0.12, name:"Sheltered inland grove" }));

// Small understory groups belong to the roots and rock margins. No island-wide random scatter.
const clusters = [[46,67],[50,76],[66,76],[67,80],[78,31],[82,18],[29,70],[34,44.8],[19,52],[13,39],[6,45],[-8,34],[-34,23],[43,79],[36,37]];
clusters.forEach(([x,z],i) => {
  add("qt_fern_1",x,z,0.9+(i%3)*0.12,i*41,{ radius:0.15, sink:0.04, name:"Root-side fern" });
  add(i%3===0?"qt_bush_common":"qt_plant_1",x+1.15,z+0.7,0.55+(i%2)*0.18,i*71,{ radius:0.2,sink:0.05,name:"Grove understory" });
});

// Sparse stone markers and a sheltered bench reward following the route inland.
for (const [i,p] of [[0,[53,60.5]],[1,[40,51]],[2,[26,39]],[3,[11,26]]]) add(`qt_pebble_round_${1+i%3}`,p[0],p[1],1.5,i*34,{radius:0.22,sink:0.025,name:"Trail-edge stone"});
// The cleared path ends 3.1m in front of the bench, leaving an open standing apron on the level summit.
add("harbor_bench",-19.5,-6,1,0,{radius:1,sink:0.025,name:"Tidewatch lookout bench"});
add("harbor_waypost",24,47.5,0.9,130.8,{radius:0.12,sink:0.035,name:"Lookout trail marker"});

// Hearthstone is excavated by CaveShelter directly from the terrain volume. There is no freestanding cave shell.
// Painted traces follow the natural rock faces; furniture occupies the worn floor beneath the hillside.
add("cave_wall_paintings",18,31,1,180,{y:10.2,name:"Ochre hands, boats and a faded route"});
add("cave_cold_hearth",18,31.8,1,180,{y:10.2+localFloor(0,-0.8),name:"Cold hearth and charcoal"});
add("cave_sleeping_mat",16.4,29.4,1,180,{y:10.2+localFloor(1.6,1.6),name:"Abandoned woven sleeping mat"});
add("cave_pottery_shards",20.1,29.5,1,180,{y:10.2+localFloor(-2.1,1.5),name:"Water jar and broken pottery"});
add("qt_rock_medium_1",14,26.5,1.25,35,{radius:1.2,sink:0.1,solid:0.85,name:"Shelter weathered flank"});
add("qt_rock_medium_2",23,27,1.4,150,{radius:1.3,sink:0.15,solid:0.9,name:"Shelter weathered flank"});
add("qt_rock_medium_2",18,25,1.55,75,{radius:1.3,sink:0.1,solid:1.1,name:"Shelter rear outcrop"});

const refs = new Set(scene.entities.map(e=>e.mesh).filter(Boolean));
// Replace this layout's catalog meshes while retaining referenced system meshes, including the field instances' batches.
scene.meshes = scene.meshes.filter(m=>refs.has(m.name) && !used.has(m.name));
scene.meshes.push(...[...used].sort().map(name=>({name,gltf:catalog[name].mesh})));
fs.writeFileSync(scenePath,JSON.stringify(scene,null,2)+"\n");
fs.writeFileSync(path.join(root,".sgpu/landing-placement.json"),JSON.stringify(planted,null,2)+"\n");
console.log(`Tidewatch Landing: ${planted.length} deliberately placed props, ${used.size} meshes; ${planted.filter(p=>p.fixed).length} fixed structural pieces.`);
