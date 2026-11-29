// make-scene.mjs: Hollow Creek, the audio town, from tables (DESIGN.md has the map and the route):
//
//   node examples/audio-town/tools/make-scene.mjs [--blockout]
//
// writes scenes/town.json, tools/places.json (for tools/make-play.mjs: places, boxes, spots, signs, doors, switches,
// the route) and project.json's acoustic materials. The Synty models come from models/ (git-ignored; models.json from
// the assets import). A model that is not there yet is left out and its place's proxies are drawn instead, so the town
// can be walked before the import has run. --blockout draws every proxy.
//
// Scene space: metres, Y up, north = -Z. GPU# space (component properties): s&box inches, X = -Z, Y = -X, Z = Y.
//
// What sound and the walker meet: simple boxes ("proxies"), one per wall / floor / ceiling, never the Synty meshes
// (detailed, thousands of triangles, holes and overlaps). A proxy is invisible, static, in the acoustic scene and a
// collider, with its acoustic material explicit and a Surface (place, material) for footsteps and balls. The Synty
// meshes are drawn with "acoustic": "none" and no body. Rooms line their own inside with 0.15 m proxies ("liners");
// two rooms side by side put theirs back to back, and project.json gives the built-in materials half their sound
// reduction index (as in audio-showcase), so a shared wall stops what one full wall does.
import fs from "node:fs";
import path from "node:path";
import { places, P, place, proxy, wall, shell, opening, piece, building, ent, lights, entities, meshes, doors, MATERIALS, LOOK, A, ACOUSTIC, sb, yawOf, quatY, r3, IN, T, MODELS, missing, model, bounds, rot, HERE, ROOT, BLOCKOUT } from "./lib.mjs";
import { build } from "./town.mjs";

// the town itself
const out = build();
// the town's indirect light, ambient occlusion and room fill (Code/Look.gs; graphics: assets)
ent({ name: "Look", components: [{ type: "Look", Sky: [0.34, 0.42, 0.58, 1], Ground: [0.30, 0.20, 0.11, 1], Indoor: [0.085, 0.07, 0.055, 1], AoStrength: 0.8, AoDirect: 0.25 }] });

// ------------------------------------------------------------------ write the scene
const scene = {
	schema: 1,
	info: { title: "Hollow Creek", what: "A small town after the end, built from Synty's POLYGON Apocalypse: a diner, a motel, a church, a garage with a bunker under it, a steel workshop, a greenhouse, a quarry with an echo, a road tunnel. Every place is there to be heard." },
	camera: { position: [out.start.at[0], 1.63, out.start.at[2]], target: [out.start.at[0] + out.start.look[0], 1.63, out.start.at[2] + out.start.look[1]], fov: 75, near: 0.05, far: 1500 },
	// GRAPHICS (owned by assets, editor-rs/handover/assets-synty.md): golden hour. A low warm sun from the west-south-west
	// with long soft shadows; the engine's flat ambient almost off, because Code/Look.gs adds the indirect light itself
	// (sky from above, the warm ground bounce from below, a dim fill inside rooms, ambient occlusion); warm aerial haze;
	// auto exposure that opens up a little indoors (darkAdapt < 1 keeps rooms dimmer than the street, as the eye sees).
	environment: {
		sky_top: [0.05, 0.17, 0.50], sky_horizon: [1.0, 0.70, 0.42], sky_ground: [0.28, 0.22, 0.17],
		sun: { direction: [0.62, -0.38, -0.69], color: [1.0, 0.72, 0.44], intensity: 6.0, size: 0.8, shadows: true },
		ambient: [0.012, 0.013, 0.016],
		fog: { color: [0.88, 0.72, 0.56], density: 0.0016, start: 45, heightFalloff: 0.035 },
		shadows: { distance: 110, bias: 0.04, normalBias: 0.04, softness: 1.8, strength: 1 },
		exposure: 1.12,
		tonemapSaturation: 1.15,
		autoExposure: { enabled: true, key: 0.2, minEv: -0.5, maxEv: 1.6, speedUp: 1.5, speedDown: 2.5, darkAdapt: 0.7 },
		bloom: { enabled: true, intensity: 0.12, threshold: 1.0, knee: 0.6 },
	},
	materials: MATERIALS.map(m => ({ ...m })),
	meshes,
	entities,
	lights,
};
fs.mkdirSync(path.join(ROOT, "scenes"), { recursive: true });
// --preview: write scenes/preview.json only (town.json, places.json and project.json untouched: a take may be running)
const PREVIEW = process.argv.includes("--preview");
fs.writeFileSync(path.join(ROOT, "scenes", PREVIEW ? "preview.json" : "town.json"), JSON.stringify(scene, null, 1) + "\n");
if (PREVIEW) { console.log(`preview: ${entities.length} entities -> scenes/preview.json`); process.exit(0); }

// ------------------------------------------------------------------ places.json (play's tools/make-play.mjs reads it)
const placesOut = {
	start: out.start,
	finishLooks: ["finish_concrete", "finish_wood", "finish_carpet", "finish_glass", "finish_metal"].map(n => LOOK[n]),
	finishAcoustic: ["concrete", "wood", "carpet", "glass", "metal"].map(n => A[n]),
	acoustic: ACOUSTIC,
	places: places.map(p => ({ key: p.key, name: p.name, listen: p.listen, size: p.size, made: p.made, main: p.main, floor: p.floorMat,
		outdoor: p.outdoor ? 1 : 0, cyclable: p.cyclable ? 1 : 0, hasSign: 0, boxes: (p.boxes.length || p.key === "meadow" || !p.lo ? p.boxes : [[...p.lo, ...p.hi]]).map(b => b.map(r3)),
		spot: p.spot?.[0], look: p.spot?.[1], sign: p.sign?.[0], signLook: p.sign?.[1] })),
	doors: doors.map(d => ({ name: d.name, index: d.index, label: d.label, middle: d.middle.map(r3) })),
	switches: out.switches,
	route: out.route,
};
fs.writeFileSync(path.join(HERE, "places.json"), JSON.stringify(placesOut, null, 1) + "\n");

// ------------------------------------------------------------------ project.json: scene, physics, acoustic materials
// Built-ins with half their sound reduction index per liner (two liners make one wall); doors and windows at the full
// value (src/audio/acoustics_materials.c and audio-showcase).
const R_DB = {
	concrete: [38, 40, 44, 50, 58, 65, 70, 75], brick: [30, 32, 36, 42, 48, 55, 60, 63], stone: [40, 44, 48, 55, 62, 70, 75, 80],
	plaster: [14, 18, 26, 34, 40, 43, 38, 44], wood: [16, 18, 20, 23, 26, 29, 27, 30], glass: [13, 16, 20, 24, 28, 31, 24, 28],
	metal: [8, 12, 18, 24, 30, 36, 42, 46], carpet: [2, 2, 3, 3, 4, 5, 6, 7], curtain: [1, 1, 2, 2, 3, 4, 5, 6],
	tile: [30, 32, 36, 42, 48, 55, 60, 63], fabric: [2, 3, 4, 5, 6, 7, 8, 9],
};
const acousticMaterials = {};
for (const [n, db] of Object.entries(R_DB)) acousticMaterials[n] = { transmissionLossDb: db.map(v => v / 2) };
acousticMaterials.door = { absorption: [0.15, 0.15, 0.11, 0.10, 0.07, 0.06, 0.07, 0.07], scattering: [0.1, 0.15, 0.2], transmissionLossDb: R_DB.wood };
acousticMaterials.pane = { absorption: [0.35, 0.35, 0.25, 0.18, 0.12, 0.07, 0.04, 0.04], scattering: [0.02, 0.04, 0.05], transmissionLossDb: R_DB.glass };
acousticMaterials.roof = { absorption: [0.12, 0.12, 0.18, 0.28, 0.35, 0.35, 0.3, 0.3], scattering: [0.1, 0.2, 0.3], transmissionLossDb: R_DB.metal.map(v => v / 2) };
acousticMaterials.steeldoor = { absorption: [0.05, 0.05, 0.05, 0.04, 0.04, 0.04, 0.05, 0.05], scattering: [0.05, 0.1, 0.15], transmissionLossDb: [25, 28, 32, 36, 40, 44, 46, 48] };
{
	const pj = path.join(ROOT, "project.json");
	const project = fs.existsSync(pj) ? JSON.parse(fs.readFileSync(pj, "utf8")) : {
		info: { name: "Audio Town", description: "Hollow Creek: a small town after the end, built from Synty's POLYGON Apocalypse, where every place is there to be heard." },
		renderpass: [], sgpu: {} };
	const s = project.sgpu = project.sgpu || {};
	s.tickRate ??= 60; s.components ??= "Code";
	s.scenes = { ...(s.scenes || {}), town: "scenes/town.json" }; s.scene ??= "town";
	s.maxInstances = Math.max(s.maxInstances || 0, 8192);
	const bodies = entities.filter(e => e.body).length;
	s.physics = { ...(s.physics || {}), maxBodies: Math.max(s.physics?.maxBodies || 0, Math.ceil((bodies + 64) / 256) * 256), maxQueries: 64, substeps: 2, cellSize: 16, maxRagdolls: 0 };
	s.audio = { ...(s.audio || {}), acoustics: s.audio?.acoustics || { quality: "medium" }, materials: acousticMaterials };
	fs.writeFileSync(pj, JSON.stringify(project, null, 2) + "\n");
}

const nProxy = entities.filter(e => e.acousticProxy || (BLOCKOUT && e.mesh === "box")).length;
console.log(`town: ${entities.length} entities (${nProxy} proxies, ${entities.filter(e => e.body).length} bodies), ${meshes.length - 2} models, ${lights.length} lights, ${doors.length} doors, ${places.length} places`);
if (missing.size) console.log(`models not imported yet (left out; their places drawn as proxies): ${[...missing].sort().join(", ")}`);
