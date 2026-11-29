// Rebuilds examples/audio-town/models/ (git-ignored) from the Synty pack in ~/Downloads. Nothing licensed is tracked.
//
//   editor-rs/tools/slot perl -e 'alarm 1200; exec @ARGV' node examples/audio-town/tools/build-assets.mjs [--only <regex>] [--force]
//
//   SYNTY_SOURCE_DIR   where the packs are (default ~/Downloads)
//   --only <regex>     convert only the models whose name matches (the rest of models.json is kept)
//   --force            re-import even what the work project already holds
//
// The pack: POLYGON Apocalypse for Unity (POLYGON_Apocalypse_Unity_*.unitypackage; it also carries the PolygonGeneric
// kit: SM_Gen_*, SM_Bld_Base_*, SM_Generic_*). Converted with the repository's own importers (libraries/agpu-unitypackage
// + agpu-importers-common through editor-rs/target/debug/agpu-assets) in a work project, .assets-work/ (ignored):
// each prefab becomes one GLB with its child pieces baked where Unity puts them, LOD0 only, Unity's materials (atlas,
// normal and emission maps, the glass material) and the pack's metres.
//
// What this script adds on top, writing models/:
//   <name>.glb             the prefab, its embedded images moved out to models/textures/ (one shared copy of each
//                          atlas: the loader keys external images by path), materials renamed with an acoustic keyword
//                          ("PolygonApocalypse_01_A wood") so the sound simulation hears what the eye sees
//                          (docs/audio.md: render material name keyword). Pivot: the authored Unity prefab origin is
//                          kept, so kit pieces snap on Synty's grid; place whole buildings by models.json min / max.
//                          Axes: glTF right-handed +Y up; +X is the FBX's +X (Unity shows it as -X).
//   <name>_Collision.glb   the pack's own simplified collision hull(s) of that prefab (Models/Collision/*_Collision.fbx
//                          the prefab's MeshColliders name), merged, positions only, one material named by its acoustic
//                          class: an acoustic / physics proxy with the openings of the real building.
//   models.json            per model: file, min, max, triangles, materials, acoustic class (+ per material), collision
//                          (file + triangles) or null, proxy box (min, max) for anything without a hull.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), project = path.resolve(here, ".."), repo = path.resolve(project, "../..");
const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const only = arg("--only") ? new RegExp(arg("--only")) : null, force = process.argv.includes("--force");
const source = path.resolve(process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), "Downloads"));
const out = path.join(project, "models"), work = path.join(project, ".assets-work");
const tool = path.join(repo, "editor-rs/target/debug/agpu-assets");

// ------------------------------------------------------------------ what the town uses (level's list, DESIGN.md)
const MODELS = `
SM_Bld_Diner_01 SM_Bld_Motel_01 SM_Bld_Church_01 SM_Bld_AutoRepair_01 SM_Bld_House_03 SM_Bld_WaterTower_01
SM_Bld_Door_01 SM_Bld_Door_02 SM_Bld_Door_03 SM_Bld_Door_04 SM_Bld_Door_05 SM_Bld_Door_06 SM_Bld_Door_07 SM_Bld_Door_08
SM_Bld_Door_09 SM_Bld_Diner_Door_01
SM_Bld_Bunker_Wall_Concrete_x1_01 SM_Bld_Bunker_Wall_Concrete_x2_01 SM_Bld_Bunker_Wall_Concrete_Door_01
SM_Bld_Bunker_Wall_Metal_Door_x1_01 SM_Bld_Bunker_Wall_Container_x1_01 SM_Bld_Bunker_Wall_Container_x2_01
SM_Bld_Bunker_Wall_Container_Door_01 SM_Bld_Bunker_Wall_Curved_Concrete_01 SM_Bld_Bunker_Ceiling_Concrete_01
SM_Bld_Bunker_Ceiling_Corrugated_01 SM_Bld_Bunker_Ceiling_Vent_01 SM_Bld_Bunker_Concrete_Floor_01
SM_Bld_Bunker_Floor_Pallet_01 SM_Bld_Bunker_Floor_Container_x2_01 SM_Bld_Bunker_Stairs_Double_01
SM_Bld_Bunker_Stairs_Single_01 SM_Bld_Bunker_Beam_Concrete_01
SM_Bld_Base_Wall_01 SM_Bld_Base_Wall_Half_02 SM_Bld_Base_Wall_Door_01 SM_Bld_Base_Wall_Window_01
SM_Bld_Base_Wall_Window_Double_01 SM_Bld_Base_Door_01 SM_Bld_Base_Floor_01 SM_Bld_Base_Ceiling_01 SM_Bld_Base_Pillar_01
SM_Env_Road_01 SM_Env_Road_Lines_01 SM_Env_Sidewalk_Straight_01 SM_Env_Sidewalk_Edge_01 SM_Gen_Env_Cliff_01
SM_Gen_Env_Cliff_02 SM_Gen_Env_Cliff_03 SM_Gen_Env_Cliff_04 SM_Gen_Env_Dirt_Cliff_03 SM_Gen_Env_Dirt_Cliff_04
SM_Gen_Env_Mountain_01 SM_Gen_Env_Mountain_02 SM_Generic_Ground_Flat_01
SM_Prop_Piano_01 SM_Prop_Bathtub_01 SM_Prop_Shower_01 SM_Prop_BathroomSink_02 SM_Prop_Toilet_01 SM_Prop_Bedframe_01
SM_Prop_BedMatress_01 SM_Prop_Dresser_01 SM_Prop_Curtain_01 SM_Prop_Window_Curtain_01 SM_Prop_Rug_01 SM_Prop_Rug_03
SM_Prop_Couch_01 SM_Prop_Chair_Soft_01 SM_Prop_Table_01 SM_Prop_Television_Flat_01 SM_Gen_Prop_Clock_01 SM_Prop_Fan_01
SM_Prop_Radio_01 SM_Prop_Generator_01 SM_Prop_Vents_Straight_01 SM_Prop_Bed_Bunk_01 SM_Prop_Church_Pew_01
SM_Prop_Cross_01 SM_Bld_Diner_Booth_Seat_01 SM_Bld_Diner_Table_01 SM_Bld_Diner_Stool_01 SM_Prop_Kitchen_Fridge_01
SM_Prop_KitchenCabinet_01 SM_Prop_Workbench_01 SM_Prop_ToolBox_01 SM_Prop_Crate_01 SM_Prop_Crate_02 SM_Prop_Barrel_01
SM_Prop_Pallet_01 SM_Prop_Tire_Pile_01 SM_Prop_Light_Flurecent_01 SM_Prop_Light_Industrial_Ceiling_01 SM_Prop_Lamp_01
SM_Prop_LightPole_01 SM_Prop_Powerpole_01 SM_Prop_Mailbox_01 SM_Prop_Barricade_01 SM_Prop_Barricade_03 SM_Prop_Fence_01
SM_Prop_Dumpster_01 SM_Prop_Sign_Diner_01 SM_Prop_Sign_Hotel_01 SM_Prop_Sign_Repairs_01 SM_Veh_Car_Medium_01
SM_Veh_Muscle_01
SM_Env_Tree_01 SM_Env_Tree_02 SM_Env_Tree_03 SM_Env_Tree_04 SM_Env_Tree_Large_01 SM_Env_Tree_Dead_01 SM_Generic_Tree_01
SM_Generic_Tree_02 SM_Generic_Tree_03 SM_Env_GrassBlob_01 SM_Env_GrassBlob_03 SM_Env_Rock_02 SM_Env_Rock_03
SM_Gen_Env_Rock_04 SM_Gen_Env_Rock_05 SM_Gen_Env_Rock_06 SM_Gen_Env_Rock_07
SM_Env_Tunnel_Entrance_01 SM_Prop_Anvil_01 SM_Prop_Vice_01 SM_Prop_Drill_01 SM_Prop_Gramophone_01
SM_Prop_Stereo_Speaker_Tall_01 SM_Prop_Shipping_Container_01 SM_Bld_Bunker_Hatch_01 SM_Bld_Bunker_Ladder_01
SM_Prop_Bunker_Light_01 SM_Bld_Bunker_Wall_Curved_End_Concrete_01
SM_Bld_House_01 SM_Bld_Base_Wall_Half_01 SM_Bld_Base_Wall_Quarter_01 SM_Prop_Desk_01 SM_Prop_Shelf_01_Combined SM_Prop_Chair_Metal_01
SM_Generic_Mountains_Grass_01 SM_Generic_Mountains_Grass_02 SM_Generic_Mountains_Soft_01 SM_Env_Tree_Cluster_01
SM_Env_Tree_Cluster_02 SM_Env_Tree_Cluster_03 SM_Env_Tree_Pine_Cluster_01 SM_Env_Tree_Pine_Cluster_02 SM_Env_Tree_Large_02
SM_Env_Tree_Large_03 SM_Env_Tree_Pine_Tall_01 SM_Env_Overgrowth_01 SM_Env_Overgrowth_02 SM_Env_Overgrowth_03
SM_Env_Dirt_Flat_01 SM_Env_Dirt_Flat_02 SM_Env_DirtPile_01 SM_Prop_TrashPile_01 SM_Prop_TrashPile_02
SM_Prop_Car_Wrecked_01 SM_Prop_Car_Wrecked_Rusted_01 SM_Prop_Car_Wrecked_SUV_01 SM_Prop_Car_Wrecked_Van_01 SM_Veh_Ute_01
SM_Veh_Camper_01 SM_Prop_Fence_02 SM_Prop_Road_Barrier_01 SM_Prop_Sign_Stop_01 SM_Prop_Sign_SafeHouse_01
SM_Prop_Billboard_Sign_01 SM_Prop_Gaspump_01 SM_Env_Flowers_01 SM_Env_Flowers_02 SM_Env_Grass_01 SM_Env_Grass_02
SM_Env_Grass_Tuft_01 SM_Env_GroundLeaves_01 SM_Prop_Log_01 SM_Prop_Pallet_02 SM_Prop_CardboardBox_01
SM_Prop_ParkBench_Broken_01 SM_Prop_Plank_Bench_01 SM_Bld_WaterTank_01
SM_Item_Can_01 SM_Item_Can_02 SM_Item_Can_03 SM_Item_Alcohol_01 SM_Item_Alcohol_02 SM_Gen_Prop_Bottle_01 SM_Prop_Tool_Bucket_01
SM_Prop_Tire_01 SM_Prop_CardboardBox_02 SM_Prop_CardboardBox_03 SM_Gen_Prop_Cardboard_Box_01 SM_Prop_Cone_01 SM_Prop_GasCan_01
SM_Prop_TrashCan_01 SM_Prop_Barrel_02 SM_Prop_Barrel_Old_01 SM_Gen_Prop_Barrel_Wood_01 SM_Prop_Chair_Plastic_01
SM_Prop_Chair_Folding_01 SM_Prop_Cafe_Chair_01 SM_Prop_DiningChair_02 SM_Prop_Brick_01 SM_Prop_Rubble_Concrete_01
SM_Prop_Rubble_Concrete_02 SM_Prop_Plank_01 SM_Gen_Prop_Papers_01 SM_Prop_Papers_01 SM_Prop_Playground_Swing_01
SM_Prop_Railing_01 SM_Prop_TrashBag_01 SM_Prop_BarrelStack_01 SM_Prop_Flag_Straight_01 SM_Prop_Flag_Wall_03
SM_Prop_FlagLine_01 SM_Prop_FlagLine_02 SM_Prop_Sign_01 SM_Prop_Sign_MissingPapers_01 SM_Prop_Sign_MissingPapers_02 SM_Prop_Shelf_01_Drawer_01
SM_Bld_Tarp_Generic_01 SM_Bld_Tarp_Generic_02 SM_Bld_Tarp_Generic_03 SM_Prop_Iron_Sheet_01 SM_Prop_Iron_Sheet_02 SM_Prop_Iron_Sheet_03 SM_Prop_WoodSheet_01
SM_Prop_Sign_Caution_01 SM_Prop_Sign_Danger_01 SM_Prop_Sign_Radioactive_01 SM_Gen_Bld_Pipe_Straight_01 SM_Gen_Bld_Pipe_Corner_01
SM_Gen_Bld_Pipe_Valve_01 SM_Prop_Light_Industrial_Wall_01
`.split(/\s+/).filter(Boolean);

// Acoustic class of a model by its name (first match wins; names: docs/audio.md built-in materials). A material
// called *Glass* is glass whatever the model is.
const ACOUSTIC = [
  [/Barrel_Wood/, "wood"], [/Flag|Banner|Tarp/, "curtain"], [/Curtain/, "curtain"], [/Rug/, "carpet"],
  [/Couch|Chair_Soft|Matress|Mattress|Booth_Seat|Bed_Bunk|Sleeping/, "fabric"],
  [/Tree_Dead|TreeDead|Stump|Prop_Log/, "wood"], [/Tree|Bush|GrassBlob|Grass|Overgrowth|Flower/, "foliage"],
  [/Dirt_Cliff|Dirt|Ground/, "dirt"], [/Rock|Cliff|Mountain|Mountains_Soft/, "stone"],
  [/Road_Barrier/, "concrete"], [/Road/, "asphalt"], [/Sidewalk|Concrete|Cinderblock|Barrier|Bunker_Stairs|Bunker_Beam|Bunker_Wall_Curved|Tunnel/, "concrete"],
  [/Toilet|Sink|Bathtub|Shower/, "tile"], [/Bottle|Alcohol/, "glass"], [/Brick/, "brick"], [/Rubble/, "concrete"],
  [/Container|Metal|Corrugated|Vent|Dumpster|Fridge|Generator|ToolBox|Barrel|Veh_|Light|LightPole|Fan|Radio|Mailbox|Television|Sign|WaterTower|Diner_Door|Diner_Stool|Diner_Table|Bld_Diner_01|Lamp|Anvil|Vice|Drill|Hatch|Ladder|Car_Wrecked|Gaspump|WaterTank|Item_Can|Bucket|GasCan|TrashCan|Chair_Folding|Cafe_Chair|Railing|Swing|BarrelStack|Iron_Sheet/, "metal"],
  [/Crate|Pallet|Fence|Pew|Table|Dresser|Workbench|Piano|Cabinet|Bedframe|Barricade|Door|Floor|Clock|Cross|Powerpole|House|Church|Gramophone|Speaker|Desk|Shelf|Bench|DiningChair|Plank|Barrel_Wood|WoodSheet/, "wood"],
  [/Motel|Base_Wall|Base_Ceiling|Base_Pillar/, "plaster"],
  [/AutoRepair|Bunker/, "concrete"],
];
// Practical lights that are on: [name, "all" | "bright", emissive strength].
const GLOW = [
  [/Sign_Diner_01|Sign_Hotel_01|Sign_Repairs_01/, "all", 3.5],
  [/Light_Flurecent|Light_Industrial_Ceiling|Light_Industrial_Wall|Bunker_Light|Prop_Lamp_01|LightPole_01/, "bright", 6],
];
// Variants made from a converted model by dropping connected pieces (welded triangles) that match a rule:
// [new name, source, (piece bounds {lo, hi, tris}) => drop?]. Church_01 is the pack's ruined church; level wants it
// intact: the pews, rubble, the rock and the fallen beams inside the nave, and the debris outside the hole, go.
const VARIANTS = [
  ["SM_Bld_Church_01_Clean", "SM_Bld_Church_01", ({ lo, hi }) => {
    const c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const inNave = lo[0] > -4.6 && hi[0] < 4.6 && lo[2] > -12.8 && hi[2] < -0.2;
    if (inNave && hi[1] < 2.5) return true;                                              // pews, rubble, the rock
    if (c[0] > -1.6 && c[0] < 4.4 && lo[2] > -12.6 && c[2] < -6.5 && lo[1] < 6) return true;   // fallen beams in the hole (not the altar wall at z -12.8..-13.1)
    if (c[0] > 4.9 && c[2] < -6.5 && hi[1] < 2.5) return true;                          // rubble outside the hole
    if (c[0] > 2 && c[0] < 5.2 && c[2] > -14.5 && c[2] < -7 && hi[1] < 4.5 && hi[1] - lo[1] < 4) return true;   // wall stubs
    return false;
  }],
];
const acousticOf = name => (ACOUSTIC.find(([re]) => re.test(name)) || [null, "generic"])[1];

// ------------------------------------------------------------------ the pack
const STORE = "https://syntystore.com/products/polygon-apocalypse";
const packFile = fs.existsSync(source) && fs.readdirSync(source).filter(f => /^POLYGON_Apocalypse_Unity_.*\.unitypackage$/i.test(f)).sort().pop();
if (!packFile) {
  console.error(`MISSING PACK: POLYGON Apocalypse for Unity (POLYGON_Apocalypse_Unity_*.unitypackage) is not in ${source}.\n` +
    `  It is the source of every model of audio-town (buildings, bunker kit, props, the PolygonGeneric kit).\n` +
    `  Get it from ${STORE} (Unity package) into ~/Downloads, or set SYNTY_SOURCE_DIR. Nothing was changed.`);
  process.exit(1);
}
const pack = path.join(source, packFile);
if (!fs.existsSync(tool)) { console.error(`no ${tool}: build editor-rs first (cargo build -p agpu-assets)`); process.exit(1); }
for (const d of [out, path.join(out, "textures"), work]) fs.mkdirSync(d, { recursive: true });

// Index: GUID -> path, and for each prefab the GUIDs it names (its MeshColliders' collision FBX among them). One
// streaming pass over the gzip tar, cached by the package's size and time.
function readIndex() {
  const stat = fs.statSync(pack), stamp = `${stat.size}-${stat.mtimeMs}`, file = path.join(work, "index.json");
  try { const saved = JSON.parse(fs.readFileSync(file, "utf8")); if (saved.stamp === stamp) return saved; } catch {}
  const data = zlib.gunzipSync(fs.readFileSync(pack), { chunkSize: 1 << 24 });
  const paths = {}, refs = {}; let at = 0, longName = null;
  while (at + 512 <= data.length) {
    const h = data.subarray(at, at + 512); if (h.every(b => b === 0)) break;
    const str = (o, n) => h.subarray(o, o + n).toString("latin1").replace(/\0.*$/s, "");
    let name = longName || (str(345, 155) ? str(345, 155) + "/" : "") + str(0, 100); longName = null;
    const size = parseInt(str(124, 12).trim() || "0", 8), type = String.fromCharCode(h[156]), body = data.subarray(at + 512, at + 512 + size);
    if (type === "L") longName = body.toString("utf8").replace(/\0.*$/s, "");
    else if (type === "x") { const m = /\d+ path=([^\n]*)\n/.exec(body.toString("utf8")); if (m) longName = m[1]; }
    else {
      const [guid, part] = name.replace(/^\.\//, "").split("/");
      if (part === "pathname") paths[guid] = body.toString("utf8").split("\n")[0].trim();
      else if (part === "asset" && body.subarray(0, 5).toString() === "%YAML") refs[guid] = [...new Set(body.toString("latin1").match(/[0-9a-f]{32}/g) || [])];
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  const index = { stamp, paths, refs: Object.fromEntries(Object.entries(refs).filter(([g]) => /\.prefab$/.test(paths[g] || ""))) };
  fs.writeFileSync(file, JSON.stringify(index));
  return index;
}
const index = readIndex();
const prefabs = new Map(Object.entries(index.paths).filter(([, p]) => /\/Prefabs\/.*\.prefab$/.test(p)).map(([g, p]) => [path.basename(p, ".prefab"), g]));

// ------------------------------------------------------------------ import through the repository's importers
const wanted = MODELS.filter(n => !only || only.test(n)), missing = wanted.filter(n => !prefabs.has(n));
if (missing.length) console.warn(`not in ${packFile} (skipped): ${missing.join(", ")}`);
const todo = wanted.filter(n => prefabs.has(n));
const collisionsOf = name => (index.refs[prefabs.get(name)] || []).filter(g => /\/Collision\/.*_Collision\.fbx$/i.test(index.paths[g] || ""));
fs.writeFileSync(path.join(work, "agpu.json"), JSON.stringify({
  libraries: { "agpu-unitypackage": "path:" + path.join(repo, "libraries/agpu-unitypackage"), "agpu-importers-common": "path:" + path.join(repo, "libraries/agpu-importers-common") },
  sources: [{ id: "apoc", kind: "unitypackage", location: pack, license: "Synty Studios EULA (owned; not redistributable)" }],
}, null, 1));
const imported = guid => path.join(work, "Assets/apoc", index.paths[guid].replace(/\.(prefab|fbx)$/i, ".glb"));
function run(guids, options = []) {
  const need = guids.filter(g => force || !fs.existsSync(imported(g)));
  for (let i = 0; i < need.length; i += 40) {
    const r = execFileSync(tool, ["asset", "import", work, "apoc", ...need.slice(i, i + 40), ...options, ...(force ? ["--force"] : [])], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
    for (const line of r.split("\n")) if (/^FAILED|^\d+ imported/.test(line)) console.log("  " + line);
  }
}
console.log(`importing ${todo.length} prefabs from ${packFile}`);
run(todo.map(n => prefabs.get(n)));
const collisionGuids = [...new Set(todo.flatMap(collisionsOf))];
if (collisionGuids.length) { console.log(`importing ${collisionGuids.length} collision hulls`); run(collisionGuids, ["--option", "lods=true"]); }

// Ground textures for the scene's own terrain materials (level's look pass): RGB, 1024 x 1024, fixed names.
const GROUND = { "ground_grass.png": "PolygonGeneric/Textures/Generic_Grass.png", "ground_dirt.png": "PolygonGeneric/Textures/Generic_Dirt.png",
  "ground_dirt_01.png": "PolygonApocalypse/Textures/Misc/Dirt_01.png", "ground_rock.png": "PolygonGeneric/Textures/Generic_Rock.png" };
const groundGuids = Object.fromEntries(Object.entries(GROUND).map(([file, tail]) => [file, Object.keys(index.paths).find(g => index.paths[g].endsWith("/Synty/" + tail))]));
if (!only) {
  run(Object.values(groundGuids).filter(Boolean));
  const ffmpeg = process.env.FFMPEG || "ffmpeg";
  for (const [file, guid] of Object.entries(groundGuids)) {
    const src = guid && imported(guid), dst = path.join(out, "textures", file);
    if (!src || !fs.existsSync(src)) { console.warn(`  ground texture ${GROUND[file]}: not in the package`); continue; }
    try { execFileSync(ffmpeg, ["-y", "-v", "error", "-i", src, "-vf", "scale=1024:1024:flags=lanczos", "-pix_fmt", "rgb24", dst]); }
    catch { execFileSync("sips", ["-z", "1024", "1024", "-s", "format", "png", src, "--out", dst], { stdio: "ignore" }); }   // macOS fallback (keeps alpha)
  }
}

// ------------------------------------------------------------------ townspeople (play's Person component, Code/Life.gs)
// Skinned character prefabs of the same package with idle / emote clips from Synty's ANIMATION packs (zips in the
// source folder), baked into each character under the pack's own clip names (IDL_Base, ...: play picks them by name).
// Written as models/<name>.glb (pivot at the feet, facing +z), listed in models.json with "character": true. Clips the packs lack are reported and skipped.
const CHARACTERS = { SM_Chr_Waitress_Female_01: "Femn", SM_Chr_Biker_Male_01: "Masc", SM_Gen_Chr_Street_Male_01: "Masc",
  SM_Gen_Chr_Street_Female_01: "Femn", SM_Chr_Cool_Male_01: "Masc", SM_Gen_Chr_Street_Female_02: "Femn", SM_Chr_Homeless_Male_01: "Masc",
  SM_Chr_Mechanic_Female_01: "Femn", SM_Chr_Hunter_Male_01: "Masc", SM_Chr_Nun_Female_01: "Femn", SM_Gen_Chr_Business_Female_01: "Femn" };
const CLIPS = `IDL_ArmsFolded_Casual_Loop IDL_ArmsFolded_Grumpy_Loop IDL_HandsOnHips_Base_Loop IDL_Base IDL_Drink_Hold_Loop
IDL_Drink_Sip IDL_Drink_Swig IDL_Lean_B_ArmsFolded_Loop IDL_Lean_B_Base_Loop IDL_Lean_B_ArmsFoldedLegUp_Loop IDL_Pray_Kneeling_Loop
IDL_Bored_FootTap IDL_Bored_SwingArms IDL_Bored_KickGround IDL_HeadNod_Small IDL_HeadNod_Large IDL_HeadShake_Small
IDL_PointHand_Index_F_Small IDL_Thoughtful_R_ChinScratch IDL_Thoughtful_L_ChinScratch IDL_Inspect_Hands IDL_Look_Down IDL_Look_L
IDL_Look_R IDL_Stretch_Arms IDL_Yawn IDL_CheckWatch IDL_WeightShift_L EMOT_Taunt_LaughAndPoint`.split(/\s+/);
const ANIM_ZIPS = ["ANIMATION_Idles_SourceFiles_v3.zip", "ANIMATION_Emotes_And_Taunts_SourceFiles_v1.zip"];
const chrManifest = {};
function characters() {
  const wantedChars = Object.keys(CHARACTERS).filter(n => (!only || only.test(n)) && prefabs.has(n));
  if (!wantedChars.length) return;
  const zips = ANIM_ZIPS.map(z => path.join(source, z)).filter(z => fs.existsSync(z));
  for (const z of ANIM_ZIPS) if (!fs.existsSync(path.join(source, z))) console.warn(`MISSING PACK: ${z} (Synty ANIMATION pack: the townspeople's clips) not in ${source}`);
  const entries = zips.flatMap(z => execFileSync("unzip", ["-Z1", z], { encoding: "utf8", maxBuffer: 16 << 20 }).split("\n").map(e => [z, e]));
  const animDir = path.join(work, "anim");
  fs.mkdirSync(animDir, { recursive: true });
  const clipFiles = {}, clipNames = {}, missingClips = new Set();
  for (const g of ["Masc", "Femn"]) {
    clipFiles[g] = []; clipNames[g] = [];
    for (const c of CLIPS) {
      const hit = entries.find(([, e]) => e.includes("/Polygon/") && e.endsWith(`/A_POLY_${c}_${g}.fbx`));
      if (!hit) { missingClips.add(c); continue; }
      const file = path.join(animDir, path.basename(hit[1]));
      if (!fs.existsSync(file)) execFileSync("unzip", ["-o", "-j", "-q", hit[0], hit[1], "-d", animDir]);
      clipFiles[g].push(file); clipNames[g].push(c);
    }
  }
  if (missingClips.size) console.warn(`  clips not in the ANIMATION packs (skipped): ${[...missingClips].join(", ")}`);
  for (const g of ["Masc", "Femn"]) {
    const names = wantedChars.filter(n => CHARACTERS[n] === g);
    if (!names.length) continue;
    console.log(`importing ${names.length} characters (${g}) with ${clipFiles[g].length} clips`);
    run(names.map(n => prefabs.get(n)), ["--option", `clips=${clipFiles[g].join(",")}`, "--option", `clipRename=${JSON.stringify([["^.*A_POLY_(.+)_(Masc|Femn).*$", "\\1"]])}`]);
    for (const n of names) {
      const src = imported(prefabs.get(n));
      if (!fs.existsSync(src)) { console.error(`  ${n}: not imported`); continue; }
      const { json: g2, bin: b2 } = readGlb(src);
      // the clip files' takes carry inconsistent names (A_Idles_Look_Left_Femn, A_HeadNodSmall_Femn...): name them by
      // file, in the order they were merged (after the character's own take), with the pack's names (IDL_..., EMOT_...)
      const anims = g2.animations || [], first = anims.length - clipNames[g].length;
      if (first >= 0) clipNames[g].forEach((c, i) => { anims[first + i].name = c; });
      else console.warn(`  ${n}: ${anims.length} takes for ${clipNames[g].length} clip files: names left as they are`);
      writeGlb(path.join(out, `${n}.glb`), g2, b2);
      const clips = (g2.animations || []).map(a => a.name);
      chrManifest[n] = { file: `${n}.glb`, ...bounds(geometry(g2, b2)), tris: geometry(g2, b2).reduce((t, q) => t + q.ix.length / 3, 0), character: true, clips, acoustic: "fabric", collision: null };
      console.log(`  ${n}.glb: ${clips.length} clips (${clips.slice(0, 3).join(", ")}...)`);
    }
  }
}

// ------------------------------------------------------------------ GLB in / out
function readGlb(file) {
  const d = fs.readFileSync(file), jl = d.readUInt32LE(12), json = JSON.parse(d.subarray(20, 20 + jl).toString("utf8"));
  return { json, bin: d.subarray(28 + jl, 28 + jl + d.readUInt32LE(20 + jl)) };
}
function writeGlb(file, json, bin) {
  let j = Buffer.from(JSON.stringify(json)); j = Buffer.concat([j, Buffer.alloc((4 - j.length % 4) % 4, 32)]);
  const b = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4)]), head = Buffer.alloc(28);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + j.length + b.length, 8);
  head.writeUInt32LE(j.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(b.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(file, Buffer.concat([head.subarray(0, 20), j, bh, b]));
}
const view = (g, bin, i) => { const v = g.bufferViews[i]; return bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength); };
function floats(g, bin, a) {
  const acc = g.accessors[a], v = g.bufferViews[acc.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type];
  const stride = v.byteStride || n * 4, base = (v.byteOffset || 0) + (acc.byteOffset || 0), o = new Float32Array(acc.count * n);
  for (let i = 0; i < acc.count; i++) for (let c = 0; c < n; c++) o[i * n + c] = bin.readFloatLE(base + i * stride + c * 4);
  return o;
}
function indices(g, bin, a, count) {
  if (a === undefined) return Uint32Array.from({ length: count }, (_, i) => i);
  const acc = g.accessors[a], v = g.bufferViews[acc.bufferView], base = (v.byteOffset || 0) + (acc.byteOffset || 0), o = new Uint32Array(acc.count);
  const size = { 5121: 1, 5123: 2, 5125: 4 }[acc.componentType];
  for (let i = 0; i < acc.count; i++) o[i] = size === 4 ? bin.readUInt32LE(base + i * 4) : size === 2 ? bin.readUInt16LE(base + i * 2) : bin[base + i];
  return o;
}
// World-space triangles of every primitive (node transforms applied: the importers write identity nodes, but be safe).
function mul(a, b) { const o = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
function local(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, t[0], t[1], t[2], 1];
}
function geometry(g, bin) {
  const parts = [], walk = (i, m) => { const n = g.nodes[i], w = mul(m, local(n)); if (n.mesh !== undefined) for (const p of g.meshes[n.mesh].primitives) {
    const pos = floats(g, bin, p.attributes.POSITION), ix = indices(g, bin, p.indices, pos.length / 3), wp = new Float32Array(pos.length);
    for (let k = 0; k < pos.length; k += 3) for (let r = 0; r < 3; r++) wp[k + r] = w[r] * pos[k] + w[4 + r] * pos[k + 1] + w[8 + r] * pos[k + 2] + w[12 + r];
    parts.push({ material: p.material, pos: wp, ix });
  } for (const c of n.children || []) walk(c, w); };
  for (const r of g.scenes[g.scene || 0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return parts;
}
function bounds(parts) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let k = 0; k < p.pos.length; k++) { lo[k % 3] = Math.min(lo[k % 3], p.pos[k]); hi[k % 3] = Math.max(hi[k % 3], p.pos[k]); }
  return { min: lo.map(v => +v.toFixed(4)), max: hi.map(v => +v.toFixed(4)) };
}

// ------------------------------------------------------------------ write models/
const textures = new Map();   // content hash -> textures/<file>
function textureFile(bytes, hint) {
  const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  if (!textures.has(hash)) {
    const file = `textures/${hint.replace(/[^A-Za-z0-9_]+/g, "_")}_${hash}.png`;
    if (!fs.existsSync(path.join(out, file))) fs.writeFileSync(path.join(out, file), bytes);
    textures.set(hash, file);
  }
  return textures.get(hash);
}
function convert(name, file) {
  const { json: g, bin } = readGlb(file), cls = acousticOf(name), materialClass = {};
  // Images out to shared files, named after the first material that uses them and the slot.
  const role = new Map();
  for (const m of g.materials || []) {
    const slots = [["albedo", m.pbrMetallicRoughness?.baseColorTexture], ["normal", m.normalTexture], ["emissive", m.emissiveTexture], ["orm", m.pbrMetallicRoughness?.metallicRoughnessTexture], ["occlusion", m.occlusionTexture]];
    for (const [r, t] of slots) if (t && !role.has(g.textures[t.index].source)) role.set(g.textures[t.index].source, `${m.name}_${r}`);
  }
  const dropViews = new Set();
  (g.images || []).forEach((img, i) => {
    if (img.bufferView === undefined) return;
    img.uri = textureFile(view(g, bin, img.bufferView), role.get(i) || `${name}_${i}`); dropViews.add(img.bufferView); delete img.bufferView; delete img.mimeType;
  });
  // Re-pack the binary without the image bytes.
  const chunks = []; let offset = 0;
  g.bufferViews.forEach((v, i) => { if (dropViews.has(i)) return; const b = view(g, bin, i), pad = (4 - offset % 4) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; } chunks.push(b); v.byteOffset = offset; offset += b.length; });
  const kept = g.bufferViews.filter((_, i) => !dropViews.has(i)), newIndex = new Map(); let k = 0;
  g.bufferViews.forEach((_, i) => { if (!dropViews.has(i)) newIndex.set(i, k++); });
  for (const a of g.accessors) a.bufferView = newIndex.get(a.bufferView);
  g.bufferViews = kept; g.buffers = [{ byteLength: offset }];
  // Lights that are on (graphics): the pack's atlas has no emission for lamps or signs (its emissive map lights only
  // one LED sign), so the town's practicals get their own: "all" glows the whole surface with its own colour (a
  // sign made of letters), "bright" only the near-white texels of the atlas (the tube, the bulb, not the housing).
  const glow = GLOW.find(([re]) => re.test(name));
  if (glow) {
    const [, mode, strength] = glow;
    g.extensionsUsed = [...new Set([...(g.extensionsUsed || []), "KHR_materials_emissive_strength"])];
    for (const m of g.materials || []) {
      const base = m.pbrMetallicRoughness?.baseColorTexture;
      if (!base || /glass/i.test(m.name)) continue;
      let index = base.index;
      if (mode === "bright") {
        const src = path.join(out, g.images[g.textures[base.index].source].uri), dst = src.replace(/\.png$/, "_bright.png");
        if (!fs.existsSync(dst)) execFileSync(process.env.FFMPEG || "ffmpeg", ["-y", "-v", "error", "-i", src, "-vf",
          "format=rgb24,geq=r='if(gt(r(X,Y)+g(X,Y)+b(X,Y),640),r(X,Y),0)':g='if(gt(r(X,Y)+g(X,Y)+b(X,Y),640),g(X,Y),0)':b='if(gt(r(X,Y)+g(X,Y)+b(X,Y),640),b(X,Y),0)'", dst]);
        g.images.push({ uri: path.relative(out, dst) }); g.textures.push({ source: g.images.length - 1, sampler: 0 }); index = g.textures.length - 1;
      }
      m.emissiveTexture = { index }; m.emissiveFactor = [1, 1, 1];
      m.extensions = { ...(m.extensions || {}), KHR_materials_emissive_strength: { emissiveStrength: strength } };
    }
  }
  // Acoustic keyword in each material's name (glass by its own name).
  for (const m of g.materials || []) { const c = /glass/i.test(m.name) ? "glass" : cls; materialClass[m.name] = c; m.name = `${m.name} ${c}`; }
  for (const mesh of g.meshes) mesh.name = name;
  g.asset.generator = "audio-town build-assets.mjs (agpu-unitypackage)";
  writeGlb(path.join(out, `${name}.glb`), g, Buffer.concat(chunks));
  const parts = geometry(g, bin), tris = parts.reduce((s, p) => s + p.ix.length / 3, 0);
  return { file: `${name}.glb`, ...bounds(parts), tris, materials: Object.keys(materialClass), acoustic: cls, acousticParts: materialClass };
}
function collision(name, files, cls) {
  const pos = [], ix = [];
  for (const f of files) for (const p of geometry(...Object.values(readGlb(f)))) { const base = pos.length / 3; pos.push(...p.pos); for (const i of p.ix) ix.push(base + i); }
  if (!ix.length) return null;
  const P = Buffer.from(new Float32Array(pos).buffer), I = Buffer.from(new Uint32Array(ix).buffer), b = bounds([{ pos }]);
  writeGlb(path.join(out, `${name}_Collision.glb`), {
    asset: { version: "2.0", generator: "audio-town build-assets.mjs (pack collision hull)" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: `${name}_Collision` }],
    meshes: [{ name: `${name}_Collision`, primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ name: `collision ${cls}`, pbrMetallicRoughness: { baseColorFactor: [1, 0, 1, 1] }, doubleSided: true }],
    buffers: [{ byteLength: P.length + I.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: P.length, target: 34962 }, { buffer: 0, byteOffset: P.length, byteLength: I.length, target: 34963 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: pos.length / 3, type: "VEC3", min: b.min, max: b.max }, { bufferView: 1, componentType: 5125, count: ix.length, type: "SCALAR" }],
  }, Buffer.concat([P, I]));
  return { file: `${name}_Collision.glb`, tris: ix.length / 3, ...b };
}

characters();
const manifestFile = path.join(out, "models.json");
const manifest = only && fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : {};
const failed = [];
for (const name of todo) {
  const src = imported(prefabs.get(name));
  if (!fs.existsSync(src)) { failed.push(name); continue; }
  const entry = convert(name, src), hulls = collisionsOf(name).map(imported).filter(f => fs.existsSync(f));
  const hull = hulls.length ? collision(name, hulls, entry.acoustic) : null;
  if (hull) {   // a hull that misses the model by more than a metre was placed by a transform the import cannot see
    const off = Math.max(...[0, 1, 2].map(i => Math.max(Math.abs(hull.min[i] - entry.min[i]), Math.abs(hull.max[i] - entry.max[i]))));
    if (off > 1.5) console.warn(`  ${name}: collision hull bounds differ from the model's by ${off.toFixed(1)} m: check it`);
  }
  manifest[name] = { ...entry, collision: hull, proxy: { min: entry.min, max: entry.max } };
}
for (const [name, from, drop] of VARIANTS) {
  if (only && !only.test(name) && !only.test(from)) continue;
  const src = path.join(out, `${from}.glb`);
  if (!fs.existsSync(src) || !manifest[from]) { console.warn(`  ${name}: no ${from} to make it from`); continue; }
  const { json: g, bin } = readGlb(src), extra = []; let offset = bin.length, dropped = 0, kept = 0;
  for (const mesh of g.meshes) for (const prim of mesh.primitives) {
    const pos = floats(g, bin, prim.attributes.POSITION), ix = indices(g, bin, prim.indices, pos.length / 3);
    // weld by position, union the triangles' corners: a piece is one connected welded set
    const id = new Map(), parent = [], find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    const weld = v => { const k = `${Math.round(pos[v * 3] * 1000)},${Math.round(pos[v * 3 + 1] * 1000)},${Math.round(pos[v * 3 + 2] * 1000)}`; if (!id.has(k)) { id.set(k, parent.length); parent.push(parent.length); } return id.get(k); };
    const w = Array.from(ix, weld);
    for (let t = 0; t < w.length; t += 3) { const a = find(w[t]); parent[find(w[t + 1])] = a; parent[find(w[t + 2])] = a; }
    const box = new Map();
    for (let t = 0; t < w.length; t += 3) {
      const r = find(w[t]); let b = box.get(r); if (!b) box.set(r, b = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], tris: 0 });
      b.tris++; for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) { const v = pos[ix[t + k] * 3 + c]; b.lo[c] = Math.min(b.lo[c], v); b.hi[c] = Math.max(b.hi[c], v); }
    }
    const keep = [];
    for (let t = 0; t < w.length; t += 3) { if (drop(box.get(find(w[t])))) dropped++; else { keep.push(ix[t], ix[t + 1], ix[t + 2]); kept++; } }
    const buf = Buffer.from(new Uint32Array(keep).buffer), pad = (4 - offset % 4) % 4;
    if (pad) { extra.push(Buffer.alloc(pad)); offset += pad; }
    g.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target: 34963 });
    g.accessors.push({ bufferView: g.bufferViews.length - 1, componentType: 5125, count: keep.length, type: "SCALAR" });
    prim.indices = g.accessors.length - 1; extra.push(buf); offset += buf.length;
  }
  const all = Buffer.concat([bin, ...extra]); g.buffers = [{ byteLength: all.length }];
  for (const mesh of g.meshes) mesh.name = name;
  writeGlb(path.join(out, `${name}.glb`), g, all);
  manifest[name] = { ...manifest[from], file: `${name}.glb`, tris: kept, variantOf: from, ...bounds(geometry(g, all)) };
  console.log(`  ${name}: ${kept} triangles kept, ${dropped} dropped (pieces of ${from})`);
}
Object.assign(manifest, chrManifest);
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1) + "\n");
const total = Object.values(manifest);
console.log(`models/: ${total.length} models (${total.filter(m => m.collision).length} with the pack's collision hull), ${textures.size} shared textures, ` +
  `${total.reduce((s, m) => s + m.tris, 0)} triangles in all`);
if (failed.length) { console.error(`FAILED to import: ${failed.join(", ")}`); process.exit(1); }
