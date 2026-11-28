// make-scene.mjs — the audio showcase's world, built from boxes so every surface's size and material is exact:
//
//   node examples/audio-showcase/tools/make-scene.mjs
//
// writes scenes/showcase.json (geometry, materials, lights, sources, doors) and Code/Layout.gs (the rooms, their boxes
// and what to listen for in each, the signs, the teleport spots and the guided tour) from the same tables.
//
// Scene space: metres, Y up, north = -Z. GPU# space (Layout.gs): s&box inches, X = -Z, Y = -X, Z = Y.
//
// Walls: every room lines its own inside with 0.15 m boxes ("liners") of its own material; two rooms next to each other
// put their liners back to back (interiors 0.30 m apart). project.json gives the built-in materials HALF their sound
// reduction index (dB), so a wall between two rooms (two liners) stops what the full material does, and each side
// reflects as its own surface (the bathroom's side is tile, the hallway's plaster). Doors and windows are holes cut in
// both liners with a moving panel ("door", "pane": full reduction) in the middle.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const T = 0.15;            // liner thickness
const IN = 1 / 0.0254;     // inches per metre
const r3 = v => Math.round(v * 1000) / 1000;
const sb = ([x, y, z]) => [-z * IN, -x * IN, y * IN];                   // scene metres -> s&box inches
const yawOf = (dx, dz) => Math.atan2(-dx, -dz) * 180 / Math.PI;         // s&box yaw of a scene-space direction

// ------------------------------------------------------------------ materials (render + acoustic)
// The built-in acoustic indices (src/audio/acoustics_materials.c k_defs order), then the project's own (project.json).
const ACOUSTIC = ["generic", "concrete", "brick", "stone", "plaster", "wood", "glass", "metal", "carpet", "curtain", "tile",
	"grass", "dirt", "water", "foliage", "asphalt", "fabric", "foam", "gravel", "snow", "sand", "open", "door", "pane", "roof"];
const A = Object.fromEntries(ACOUSTIC.map((n, i) => [n, i]));
const MATERIALS = [
	{ name: "plaster",  color: [0.86, 0.83, 0.76, 1], roughness: 0.9, acoustic: "plaster" },
	{ name: "concrete", color: [0.50, 0.50, 0.49, 1], roughness: 0.92, acoustic: "concrete" },
	{ name: "wood",     color: [0.58, 0.37, 0.20, 1], roughness: 0.65, acoustic: "wood" },
	{ name: "tile",     color: [0.80, 0.90, 0.94, 1], roughness: 0.15, acoustic: "tile" },
	{ name: "carpet",   color: [0.55, 0.13, 0.16, 1], roughness: 1, acoustic: "carpet" },
	{ name: "curtain",  color: [0.20, 0.22, 0.50, 1], roughness: 1, acoustic: "curtain" },
	{ name: "fabric",   color: [0.80, 0.72, 0.55, 1], roughness: 1, acoustic: "fabric" },
	{ name: "stone",    color: [0.70, 0.65, 0.55, 1], roughness: 0.8, acoustic: "stone" },
	{ name: "metal",    color: [0.62, 0.66, 0.70, 1], roughness: 0.35, metallic: 0.9, acoustic: "metal" },
	{ name: "glass",    color: [0.70, 0.86, 0.95, 0.22], roughness: 0.05, translucent: true, twoSided: true, acoustic: "glass" },
	{ name: "grass",    color: [0.26, 0.46, 0.18, 1], roughness: 1, acoustic: "grass" },
	{ name: "gravel",   color: [0.62, 0.58, 0.52, 1], roughness: 1, acoustic: "gravel" },
	{ name: "brick",    color: [0.62, 0.30, 0.22, 1], roughness: 0.9, acoustic: "brick" },
	{ name: "asphalt",  color: [0.17, 0.17, 0.18, 1], roughness: 0.9, acoustic: "asphalt" },
	{ name: "door",     color: [0.36, 0.20, 0.10, 1], roughness: 0.6, acoustic: "door" },
	{ name: "pane",     color: [0.75, 0.90, 1.0, 0.25], roughness: 0.05, translucent: true, twoSided: true, acoustic: "pane" },
	{ name: "water",    color: [0.20, 0.42, 0.55, 0.75], roughness: 0.05, translucent: true, acoustic: "water" },
	{ name: "banner",   color: [0.55, 0.10, 0.12, 1], roughness: 1, acoustic: "curtain" },
	{ name: "roof",     color: [0.42, 0.44, 0.47, 1], roughness: 0.8, acoustic: "roof" },
	{ name: "towel",    color: [0.95, 0.95, 0.92, 1], roughness: 1, acoustic: "fabric" },
	{ name: "ember",    color: [1, 0.4, 0.1, 1], emissive: [6, 1.6, 0.3], roughness: 1, acoustic: "stone" },
	{ name: "lamp",     color: [1, 0.95, 0.85, 1], emissive: [5, 4.6, 4], roughness: 1, acoustic: "glass" },
	{ name: "glow",     color: [1, 0.6, 0.2, 1], emissive: [4, 1.8, 0.6], roughness: 0.5, acoustic: "glass" },
	{ name: "car",      color: [0.75, 0.08, 0.06, 1], roughness: 0.3, metallic: 0.7, acoustic: "metal" },
	{ name: "dark",     color: [0.12, 0.12, 0.13, 1], roughness: 0.5, metallic: 0.5, acoustic: "metal" },
	{ name: "ball",     color: [1, 0.45, 0.05, 1], roughness: 0.6, acoustic: "generic" },
	{ name: "marble",   color: [0.88, 0.87, 0.84, 1], roughness: 0.2, acoustic: "stone" },
	{ name: "log",      color: [0.48, 0.29, 0.15, 1], roughness: 0.75, acoustic: "wood" },
	{ name: "foliage",  color: [0.16, 0.38, 0.12, 1], roughness: 1, acoustic: "foliage" },
	{ name: "paint",    color: [0.30, 0.55, 0.62, 1], roughness: 0.7, acoustic: "metal" },
	{ name: "sodium",   color: [1, 0.7, 0.3, 1], emissive: [6, 3.4, 1.0], roughness: 1, acoustic: "glass" },
];
const LOOK = Object.fromEntries(MATERIALS.map((m, i) => [m.name, i + 1]));   // scene material index: 0 is "default"
const lookAcoustic = name => A[MATERIALS.find(m => m.name === name).acoustic];

// ------------------------------------------------------------------ the scene
const entities = [], lights = [];
let nextId = 1;
const ent = e => { e.id = nextId++; entities.push(e); return e; };
const STATIC = { type: "static", shape: "box" };

// a box by two corners; opts: room (cyclable surface of that room), body (false: none), acoustic, components, ...
function box(name, a, b, material, opts = {}) {
	const c = [0, 1, 2].map(i => r3((a[i] + b[i]) / 2)), s = [0, 1, 2].map(i => r3(Math.abs(b[i] - a[i])));
	if (s.some(v => v <= 0.0005)) return null;
	const e = { name, mesh: "box", material, position: c, scale: s };
	if (opts.body !== false) e.body = STATIC;
	if (opts.acoustic) e.acoustic = opts.acoustic;
	if (opts.shadows === false || material === "glass" || material === "pane") e.castShadows = false;
	const comps = [...(opts.components || [])];
	if (opts.room != null) comps.push({ type: "Surface", Room: opts.room, Acoustic: opts.acousticIndex ?? lookAcoustic(material), Look: LOOK[material] });
	if (comps.length) e.components = comps;
	return ent(e);
}

// A wall liner: plane `axis` ("x": constant x, "z": constant z) at `at` (the interior face), `side` -1 / +1 (which way
// the liner goes from the face), along u = the other horizontal axis from u0 to u1, from y0 to y1, minus holes
// [{ u0, u1, v0, v1 }].
function wall(name, axis, at, side, u0, u1, y0, y1, material, holes, room) {
	const w0 = side < 0 ? at - T : at, w1 = side < 0 ? at : at + T;
	const piece = (pu0, pu1, pv0, pv1) => {
		if (pu1 - pu0 < 0.001 || pv1 - pv0 < 0.001) return;
		const a = axis === "x" ? [w0, pv0, pu0] : [pu0, pv0, w0], b = axis === "x" ? [w1, pv1, pu1] : [pu1, pv1, w1];
		box(name, a, b, material, { room });
	};
	const hs = [...(holes || [])].sort((p, q) => p.u0 - q.u0);
	let u = u0;
	for (const h of hs) {
		piece(u, h.u0, y0, y1);
		piece(h.u0, h.u1, y0, h.v0);
		piece(h.u0, h.u1, h.v1, y1);
		u = h.u1;
	}
	piece(u, u1, y0, y1);
}

// ------------------------------------------------------------------ rooms
const rooms = [];      // index = room id in Layout.gs
const R = {};
function addRoom(key, info) {
	const r = { key, index: rooms.length, boxes: [], holes: { n: [], s: [], e: [], w: [] }, ...info };
	rooms.push(r); R[key] = r;
	return r;
}
// a rectangular room: interior lo..hi; mats { floor, ceiling, walls, n, s, e, w }; skip: sides without a wall
function shoebox(r) {
	const [x0, y0, z0] = r.lo, [x1, y1, z1] = r.hi, m = r.mats, cyc = r.cyclable === false ? null : r.index;
	r.boxes.push([x0 - T, y0 - T, z0 - T, x1 + T, y1 + T, z1 + T]);
	box(`${r.name} floor`, [x0 - T, y0 - T, z0 - T], [x1 + T, y0, z1 + T], m.floor, { room: cyc });
	if (!r.open) box(`${r.name} ceiling`, [x0 - T, y1, z0 - T], [x1 + T, y1 + T, z1 + T], m.ceiling ?? m.walls, { room: cyc });
	const skip = r.skip || [];
	if (!skip.includes("w")) wall(`${r.name} wall`, "x", x0, -1, z0, z1, y0, y1, m.w ?? m.walls, r.holes.w, cyc);
	if (!skip.includes("e")) wall(`${r.name} wall`, "x", x1, +1, z0, z1, y0, y1, m.e ?? m.walls, r.holes.e, cyc);
	if (!skip.includes("n")) wall(`${r.name} wall`, "z", z0, -1, x0 - T, x1 + T, y0, y1, m.n ?? m.walls, r.holes.n, cyc);
	if (!skip.includes("s")) wall(`${r.name} wall`, "z", z1, +1, x0 - T, x1 + T, y0, y1, m.s ?? m.walls, r.holes.s, cyc);
}

// ------------------------------------------------------------------ doors
const doors = [];
// An opening between room a (its wall `side`) and room b (or the outdoors): centred at u along the wall, `width` wide,
// from v0 to v1. kind: "hinged" | "slide" | "arch" (no panel) | "window" (a sliding pane).
function opening(name, a, side, b, u, width, v0, v1, kind, opts = {}) {
	const opp = { n: "s", s: "n", e: "w", w: "e" }[side];
	const hole = { u0: u - width / 2, u1: u + width / 2, v0, v1 };
	R[a].holes[side].push(hole);
	if (b) R[b].holes[opp].push(hole);
	if (kind === "arch") return null;
	const ra = R[a];
	const axis = side === "e" || side === "w" ? "x" : "z";
	const face = { w: ra.lo[0], e: ra.hi[0], n: ra.lo[2], s: ra.hi[2] }[side];
	const out = side === "w" || side === "n" ? -1 : 1;
	const mid = face + out * (b ? T : T / 2);                // the middle of the wall (one liner when outdoors)
	const thick = kind === "window" ? 0.02 : 0.05, w = width - 0.02, h = v1 - v0 - 0.01;
	const centre = axis === "x" ? [mid, (v0 + v1) / 2, u] : [u, (v0 + v1) / 2, mid];
	const size = axis === "x" ? [thick, h, w] : [w, h, thick];
	const along = axis === "x" ? [0, 0, 1] : [1, 0, 0];      // scene direction of u
	const index = doors.length;
	const comp = { type: "Door", Index: index, Swing: kind === "hinged" ? 0.9 : 0.7, Creaks: kind === "hinged" ? 1 : 0, StartOpen: opts.open ? 1 : 0 };
	if (kind === "hinged") {
		// hinge on the u0 edge; swing into `into` (+1: towards +x / +z) by trying both signs
		const hinge = axis === "x" ? [mid, v0, u - width / 2] : [u - width / 2, v0, mid];
		const into = opts.into ?? out;
		let angle = 95;
		const e0 = axis === "x" ? [0, 1] : [1, 0];   // (x, z) from the hinge to the free edge
		const rot = th => { const t = th * Math.PI / 180; return [e0[0] * Math.cos(t) + e0[1] * Math.sin(t), -e0[0] * Math.sin(t) + e0[1] * Math.cos(t)]; };
		const normalPart = d => axis === "x" ? d[0] : d[1];
		if (Math.sign(normalPart(rot(95))) !== into) angle = -95;
		comp.Hinge = sb(hinge).map(r3); comp.OpenAngle = angle;
	} else {
		// a sliding door moves along the wall by its width; a window's sash slides down into the wall below it
		const v = kind === "window" ? [0, -(v1 - v0 - 0.08), 0] : along.map(c => c * (width - 0.1) * (opts.slideSign ?? 1));
		comp.Slide = sb(v).map(r3);
	}
	const e = box(name, centre.map((c, i) => c - size[i] / 2), centre.map((c, i) => c + size[i] / 2),
		kind === "window" || opts.glass ? "pane" : "door", { body: false, components: [comp] });
	doors.push({ name, index, entity: e.id, centre, kind });
	return index;
}

// ------------------------------------------------------------------ the world
// Rooms, smallest first (Layout.RoomAt takes the first box a point is in; the field is everything else).
addRoom("closet", { name: "Closet", material: "fabric", floorMat: "wood",
	listen: "1.7 x 2 m full of clothes: hardly any room sound at all. Clap: it stops dead.",
	lo: [-26.3, 0, -5.3], hi: [-24.6, 2.4, -3.3], mats: { floor: "wood", ceiling: "plaster", walls: "fabric" } });
addRoom("bathroom", { name: "Tiled bathroom", material: "tile", floorMat: "tile",
	listen: "Tile all round: bright, short and ringing. The dripping tap, the extractor fan.",
	lo: [-30, 0, -7.3], hi: [-26.6, 2.6, -3.3], mats: { floor: "tile", ceiling: "tile", walls: "tile" } });
addRoom("bedroom", { name: "Bedroom", material: "carpet", floorMat: "carpet",
	listen: "Carpet, curtains, a bed: dead and intimate, voices close and dry.",
	lo: [-24.3, 0, -8.3], hi: [-19.3, 2.6, -3.3], mats: { floor: "carpet", ceiling: "plaster", walls: "plaster", n: "curtain", w: "curtain" } });
addRoom("cabin", { name: "Wooden cabin", material: "wood", floorMat: "wood",
	listen: "Warm wood, the fire and the jukebox. Press M to change what this room is made of.",
	lo: [-19.0, 0, -11.3], hi: [-12.3, 3.4, -3.3], mats: { floor: "wood", ceiling: "log", walls: "log" } });
addRoom("hallway", { name: "Hallway", material: "plaster", floorMat: "wood",
	listen: "Plaster and floorboards. The jukebox comes through the cabin wall and its window.",
	lo: [-30, 0, -3], hi: [12, 3, 0], mats: { floor: "wood", ceiling: "plaster", walls: "plaster" } });
addRoom("corridor", { name: "L-shaped corridor", material: "concrete", floorMat: "concrete",
	listen: "Bare concrete with a corner: the jukebox reaches you round it, from the corner.",
	custom: true });
addRoom("stairwell", { name: "Stairwell", material: "concrete", floorMat: "concrete",
	listen: "Four floors of concrete stairs: flutter echo up the shaft. Clap at the bottom and listen up.",
	lo: [6.3, 0, -24.3], hi: [16.3, 12, -18.3], mats: { floor: "concrete", ceiling: "concrete", walls: "concrete" } });
addRoom("atrium", { name: "Glass atrium", material: "glass", floorMat: "marble",
	listen: "Glass walls and a glass roof over marble: rain on the roof, bright hard reflections.",
	lo: [12.3, 0, -12], hi: [30.3, 8, 0], mats: { floor: "marble", ceiling: "glass", walls: "glass" } });
addRoom("hangar", { name: "Steel hangar", material: "metal", floorMat: "concrete",
	listen: "32 x 32 x 14 m, steel walls under an insulated roof: metallic and boomy, the generator droning.",
	lo: [18, 0, -44], hi: [50, 14, -12.3], mats: { floor: "concrete", ceiling: "roof", walls: "metal" } });
addRoom("hall", { name: "Stone hall", material: "stone", floorMat: "stone",
	listen: "24 x 48 x 22 m of stone: seconds of reverb. The organ, the bell; clap and wait.",
	lo: [-30, 0, -70], hi: [-6, 22, -22.3], mats: { floor: "stone", ceiling: "stone", walls: "stone" } });
addRoom("tunnel", { name: "Road tunnel", material: "concrete", floorMat: "asphalt",
	listen: "A concrete tube with an open end: a long dense ring, the car rushing through.",
	lo: [-34.3, 0, -30], hi: [-30.3, 4.5, 6], skip: ["s"], mats: { floor: "asphalt", ceiling: "concrete", walls: "concrete" } });
addRoom("courtyard", { name: "Courtyard", material: "gravel", floorMat: "gravel", outdoor: true, cyclable: false,
	listen: "One tall brick wall 21 m to the west: clap and a single echo comes back from it.",
	lo: [-72, 0, 8], hi: [-42, 12, 44] });
addRoom("field", { name: "Open field", material: "grass", floorMat: "grass", outdoor: true, cyclable: false,
	listen: "Open air: almost dry. Birds, wind, the drone passing over (Doppler), thunder far off.",
	lo: [-160, 0, -160], hi: [160, 40, 200] });

// openings (before the walls are built: they cut the holes)
const H = R.hallway;
opening("Bathroom door", "hallway", "n", "bathroom", -28.3, 1.0, 0, 2.1, "hinged", { into: -1 });
opening("Closet door", "hallway", "n", "closet", -25.45, 1.0, 0, 2.1, "hinged", { into: -1 });
opening("Bedroom door", "hallway", "n", "bedroom", -21.0, 1.0, 0, 2.1, "hinged", { into: -1 });
const cabinWindow = opening("Cabin window", "hallway", "n", "cabin", -15.6, 1.6, 1.0, 2.1, "window");
opening("Corridor arch", "hallway", "n", null, -10.8, 2.4, 0, 2.4, "arch");   // the corridor's own end gets the same hole below
opening("Atrium door", "hallway", "e", "atrium", -1.5, 1.2, 0, 2.2, "hinged", { into: 1 });
opening("Front door", "hallway", "s", null, -2.0, 1.2, 0, 2.2, "hinged", { into: -1 });
opening("Atrium garden door", "atrium", "s", null, 21, 1.6, 0, 2.4, "slide", { glass: true });
opening("Hangar door", "atrium", "n", "hangar", 22, 1.8, 0, 2.8, "slide");
opening("Tunnel door", "hall", "w", "tunnel", -26, 1.4, 0, 2.6, "hinged", { into: -1 });
// the corridor's doors are cut in its custom walls below
const corridorHoles = { cabin: { u0: -8.5, u1: -7.5, v0: 0, v1: 2.1 }, hall: { u0: -8.6, u1: -7.4, v0: 0, v1: 2.4 },
	stairs: { u0: -21.4, u1: -20.2, v0: 0, v1: 2.1 }, arch: { u0: -12.0, u1: -9.6, v0: 0, v1: 2.4 } };
R.cabin.holes.e.push({ u0: corridorHoles.cabin.u0, u1: corridorHoles.cabin.u1, v0: 0, v1: 2.1 });
R.hall.holes.s.push(corridorHoles.hall);
R.stairwell.holes.w.push(corridorHoles.stairs);

for (const r of rooms) if (!r.custom && !r.outdoor) shoebox(r);

// the L-shaped corridor: leg 1 x -12 .. -9.6 from the hallway north to z -22, leg 2 z -22 .. -19.6 east to x 6
{
	const r = R.corridor, c = r.index, y1 = 3, m = "concrete";
	r.boxes.push([-12 - T, -T, -22 - T, -9.6 + T, y1 + T, -3.3 + T], [-9.6, -T, -22 - T, 6 + T, y1 + T, -19.6 + T]);
	box("Corridor floor", [-12 - T, -T, -19.6], [-9.6 + T, 0, -3.3 + T], m, { room: c });
	box("Corridor floor", [-12 - T, -T, -22 - T], [6 + T, 0, -19.6], m, { room: c });
	box("Corridor ceiling", [-12 - T, y1, -19.6], [-9.6 + T, y1 + T, -3.3 + T], m, { room: c });
	box("Corridor ceiling", [-12 - T, y1, -22 - T], [6 + T, y1 + T, -19.6], m, { room: c });
	wall("Corridor wall", "x", -12, -1, -22, -3.3, 0, y1, m, [corridorHoles.cabin], c);
	wall("Corridor wall", "x", -9.6, +1, -19.6, -3.3, 0, y1, m, [], c);
	wall("Corridor wall", "z", -22, -1, -12 - T, 6 + T, 0, y1, m, [corridorHoles.hall], c);
	wall("Corridor wall", "z", -19.6, +1, -9.6, 6 + T, 0, y1, m, [], c);
	wall("Corridor wall", "z", -3.3, +1, -12 - T, -9.6 + T, 0, y1, m, [corridorHoles.arch], c);
	wall("Corridor wall", "x", 6, +1, -22 - T, -19.6 + T, 0, y1, m, [corridorHoles.stairs], c);
	// the doors in it
	const cabinDoor = { name: "Cabin door", centre: [-12.15, 1.05, -8.0] };
	const hinge = [-12.15, 0, -8.5];
	const e1 = box("Cabin door", [-12.175, 0, -8.49], [-12.125, 2.09, -7.51], "door", { body: false,
		components: [{ type: "Door", Index: doors.length, Swing: 0.9, Creaks: 1, Hinge: sb(hinge).map(r3), OpenAngle: 0 }] });
	// swings into the cabin: the free edge (+z from the hinge) turned towards -x
	e1.components[0].OpenAngle = -95;
	doors.push({ ...cabinDoor, index: doors.length, entity: e1.id, kind: "hinged" });
	const e2 = box("Hall door", [-8.59, 0, -22.175], [-7.41, 2.39, -22.125], "door", { body: false,
		components: [{ type: "Door", Index: doors.length, Swing: 1.2, Creaks: 1, Hinge: sb([-8.6, 0, -22.15]).map(r3), OpenAngle: -95 }] });   // into the corridor (+z)
	doors.push({ name: "Hall door", centre: [-8, 1.2, -22.15], index: doors.length, entity: e2.id, kind: "hinged" });
	const e3 = box("Stairwell door", [6.125, 0, -21.39], [6.175, 2.09, -20.21], "door", { body: false,
		components: [{ type: "Door", Index: doors.length, Swing: 0.9, Creaks: 1, Hinge: sb([6.15, 0, -21.4]).map(r3), OpenAngle: -95 }] });   // into the corridor (-x): the stairs are behind it
	doors.push({ name: "Stairwell door", centre: [6.15, 1.05, -20.8], index: doors.length, entity: e3.id, kind: "hinged" });
}
// the stairwell's flights: 6 flights of 10 steps (0.15 m x 0.6 m) between landings at the west (3, 6, 9 m) and east
// (1.5, 4.5, 7.5 m) ends; even flights in the south half going east, odd in the north half going west, a 0.4 m well
{
	const c = R.stairwell.index;
	for (let k = 0; k < 6; k++) {
		const base = 1.5 * k, south = k % 2 === 0;
		const z0 = south ? -24.3 : -21.1, z1 = south ? -21.5 : -18.3;
		for (let i = 0; i < 10; i++) {
			const top = base + 0.15 * (i + 1);
			const x0 = south ? 8.3 + 0.6 * i : 14.3 - 0.6 * (i + 1), x1 = x0 + 0.6;
			box(`Stair ${k + 1}.${i + 1}`, [x0, top - 0.22, z0], [x1, top, z1], "concrete");
		}
		const top = base + 1.5;
		if (south) box(`Landing ${top} m`, [14.3, top - 0.22, -24.3], [16.3, top, -18.3], "concrete");
		else box(`Landing ${top} m`, [6.3, top - 0.22, -24.3], [8.3, top, -18.3], "concrete");
	}
	for (const y of [2.7, 6.2, 9.7]) lights.push({ type: "point", position: [11.3, y, -21.3], color: [0.9, 0.95, 1], intensity: 0.5, range: 7 });
}

// ------------------------------------------------------------------ outdoors
box("Ground", [-160, -2, -160], [160, -0.02, 200], "grass");
box("Courtyard gravel", [-72, -0.1, 8], [-42, 0.005, 44], "gravel");
box("Echo wall", [-76, 0, 4], [-75, 12, 48], "brick");
box("Road", [-34.3, -0.1, 6], [-30.3, 0.004, 70], "asphalt");
// the fountain
box("Fountain basin", [-59, 0, 20], [-55, 0.5, 20.3], "stone");
box("Fountain basin", [-59, 0, 23.7], [-55, 0.5, 24], "stone");
box("Fountain basin", [-59, 0, 20.3], [-58.7, 0.5, 23.7], "stone");
box("Fountain basin", [-55.3, 0, 20.3], [-55, 0.5, 23.7], "stone");
box("Fountain water", [-58.7, 0, 20.3], [-55.3, 0.38, 23.7], "water", { body: false });
box("Fountain column", [-57.25, 0, 21.75], [-56.75, 1.4, 22.25], "stone");
// trees (bark + crown)
const trees = [[-22, 52], [6, 44], [-48, 72], [24, 70], [-8, 90]];
for (const [x, z] of trees) {
	box("Tree trunk", [x - 0.25, 0, z - 0.25], [x + 0.25, 3.2, z + 0.25], "log");
	box("Tree crown", [x - 2, 3, z - 2], [x + 2, 6.5, z + 2], "foliage", { body: false });
}
// the ball rack by the start
box("Ball rack", [-37.6, 0, 37.4], [-36.4, 0.6, 38.0], "wood");

// ------------------------------------------------------------------ props
// bathroom: bath, sink, mirror
box("Bath", [-30, 0, -5.4], [-28.4, 0.55, -3.5], "tile");
box("Sink", [-29.9, 0.7, -7.2], [-29.2, 0.85, -6.5], "tile");
box("Mirror", [-30, 1.1, -7.2], [-29.96, 1.9, -6.5], "glass", { body: false });
// what keeps a real bathroom from ringing for seconds: a shower curtain, towels, a mat (bare tile alone gives ~4.5 s)
box("Shower curtain", [-28.45, 0.3, -5.4], [-28.4, 2.2, -3.5], "curtain", { body: false });
box("Towels", [-26.65, 0.9, -6.9], [-26.6, 1.6, -5.4], "towel", { body: false });
box("Bath mat", [-28.3, 0, -5.2], [-27.3, 0.02, -4.4], "towel", { body: false });
lights.push({ type: "point", position: [-28.3, 2.35, -5.3], color: [0.85, 0.95, 1], intensity: 0.45, range: 5 });
// closet: clothes on both sides
box("Clothes", [-26.3, 0.3, -5.3], [-24.6, 1.9, -4.8], "fabric");
lights.push({ type: "point", position: [-25.45, 2.2, -4.3], color: [1, 0.85, 0.6], intensity: 0.2, range: 3 });
// bedroom: bed, wardrobe, rug
box("Bed", [-24.2, 0, -8.2], [-22.2, 0.55, -6.0], "fabric");
box("Pillow", [-24.0, 0.55, -8.1], [-22.4, 0.7, -7.6], "fabric");
box("Wardrobe", [-20.0, 0, -8.2], [-19.35, 2.1, -6.6], "wood");
box("Bedside table", [-22.0, 0, -8.2], [-21.5, 0.5, -7.7], "wood");
lights.push({ type: "point", position: [-21.8, 2.3, -5.8], color: [1, 0.8, 0.55], intensity: 0.35, range: 6 });
// cabin: fireplace, jukebox, sofa, table
box("Fireplace", [-17.6, 0, -11.3], [-15.4, 1.6, -10.6], "stone");
box("Chimney", [-17.1, 1.6, -11.3], [-15.9, 3.4, -10.8], "stone");
box("Embers", [-17.1, 0.2, -10.62], [-15.9, 0.6, -10.58], "ember", { body: false });
box("Jukebox", [-13.3, 0, -11.25], [-12.4, 1.45, -10.7], "wood");
box("Jukebox front", [-13.2, 0.6, -10.7], [-12.5, 1.35, -10.66], "glow", { body: false });
box("Sofa", [-17.5, 0, -6.2], [-14.5, 0.8, -5.4], "fabric");
box("Table", [-16.6, 0, -8.6], [-15.4, 0.72, -7.6], "wood");
lights.push({ type: "point", position: [-15.6, 3.0, -7.3], color: [1, 0.8, 0.55], intensity: 0.5, range: 8 });
lights.push({ type: "point", position: [-16.5, 0.8, -10.2], color: [1, 0.5, 0.2], intensity: 0.5, range: 5 });
// hallway lights
for (const x of [-26, -17, -8, 2, 9]) lights.push({ type: "point", position: [x, 2.7, -1.5], color: [1, 0.88, 0.7], intensity: 0.4, range: 6 });
// corridor
for (const [x, z] of [[-10.8, -6], [-10.8, -14], [-6, -20.8], [2, -20.8]]) lights.push({ type: "point", position: [x, 2.7, z], color: [0.85, 0.92, 1], intensity: 0.35, range: 6 });
// hall: pillars, organ, bell
for (let z = -64; z <= -28; z += 9) for (const x of [-25, -11]) box("Pillar", [x - 0.7, 0, z - 0.7], [x + 0.7, 18, z + 0.7], "stone");
for (let i = 0; i < 9; i++) {
	const h = 4 + 3 * Math.sin(i / 8 * Math.PI);
	box("Organ pipe", [-21 + i * 0.7, 2, -69.9], [-20.6 + i * 0.7, 2 + h, -69.5], "metal");
}
box("Organ case", [-21.3, 0, -69.9], [-14.7, 2, -68.6], "wood");
box("Altar", [-19.5, 0, -62], [-16.5, 1.1, -60.5], "stone");
// banners between the pillars, a runner down the aisle and pews: bare stone this size rings for ~13 s, with them ~7 s
for (const z of [-59.5, -50.5, -41.5, -32.5]) {
	box("Banner", [-29.98, 5, z - 2.6], [-29.9, 16, z + 2.6], "banner", { body: false });
	box("Banner", [-6.1, 5, z - 2.6], [-6.02, 16, z + 2.6], "banner", { body: false });
}
box("Aisle runner", [-20, 0, -66], [-16, 0.02, -26], "carpet", { body: false });
for (let z = -56; z <= -30; z += 2.2) for (const [x0, x1] of [[-24.5, -20.6], [-15.4, -11.5]]) {
	box("Pew", [x0, 0, z], [x1, 0.45, z + 0.5], "wood");
	box("Pew back", [x0, 0.45, z + 0.42], [x1, 0.95, z + 0.5], "wood", { body: false });
}
box("Bell", [-18.6, 17.4, -68.8], [-17.4, 18.6, -67.6], "metal", { body: false });
for (const z of [-62, -48, -34]) lights.push({ type: "point", position: [-18, 12, z], color: [1, 0.85, 0.65], intensity: 2.4, range: 26 });
lights.push({ type: "point", position: [-18, 5, -66], color: [1, 0.8, 0.55], intensity: 0.8, range: 10 });
// hangar: generator, crates, barrels
box("Generator", [31, 0, -32], [37, 2.6, -28], "paint");
box("Generator stack", [35.5, 2.6, -31.5], [36.5, 6, -30.5], "dark");
for (const [x, z, s] of [[22, -40, 1.2], [23.4, -40, 1.2], [22.6, -38.6, 1.2], [44, -16, 1.5], [46, -16, 1.5], [45, -18, 1.0]])
	box("Crate", [x, 0, z], [x + s, s, z + s], "wood");
for (const [x, z] of [[40, -40], [41, -40], [40.5, -39]]) box("Barrel", [x, 0, z], [x + 0.6, 0.9, z + 0.6], "dark");
for (const [x, z] of [[26, -20], [42, -20], [26, -36], [42, -36]]) lights.push({ type: "point", position: [x, 11, z], color: [0.85, 0.92, 1], intensity: 1.6, range: 18 });
// atrium: planters, benches
for (const [x, z] of [[16, -9], [26, -9], [16, -3], [26, -3]]) {
	box("Planter", [x - 0.8, 0, z - 0.8], [x + 0.8, 0.6, z + 0.8], "stone");
	box("Plant", [x - 0.6, 0.6, z - 0.6], [x + 0.6, 1.8, z + 0.6], "foliage", { body: false });
}
box("Bench", [13.0, 0, -8.0], [13.8, 0.45, -5.0], "wood");
lights.push({ type: "point", position: [21.3, 6, -6], color: [0.9, 0.95, 1], intensity: 0.7, range: 14 });
// tunnel lights (sodium)
for (let z = -26; z <= 2; z += 7) {
	box("Tunnel lamp", [-32.6, 4.38, z - 0.4], [-32.0, 4.5, z + 0.4], "sodium", { body: false });
	lights.push({ type: "point", position: [-32.3, 4.1, z], color: [1, 0.7, 0.35], intensity: 0.55, range: 7 });
}
// ceiling lamps where the lights are (looks only)
for (const l of lights) if (l.position[1] > 2 && l.position[1] < 3.2) box("Lamp", [l.position[0] - 0.15, l.position[1] + 0.05, l.position[2] - 0.15], [l.position[0] + 0.15, l.position[1] + 0.12, l.position[2] + 0.15], "lamp", { body: false });

// ------------------------------------------------------------------ sound sources
// Emitter: Slot (voice, -1: one-shots without a slot), Sound (Sfx name), loop or one-shots every Interval (+ Jitter)
const SOUNDS = JSON.parse(fs.readFileSync(path.join(HERE, "sounds.json"), "utf8")).sounds;
const SOUND = {};
{ let k = 0; for (const s of SOUNDS) { SOUND[s.name] = k; k += s.variants || 1; } }
const snd = name => { const k = SOUND[name.toLowerCase()]; if (k == null) throw new Error(`no sound ${name}`); return k; };
const emitters = [];
function emitter(name, at, props, extra = {}) {
	const e = ent({ name, position: at.map(r3), ...extra, components: [{ type: "Emitter", ...props, Clip: snd(props.Sound), Sound: undefined }] });
	emitters.push({ name, at, ...props });
	return e;
}
emitter("Jukebox music", [-12.85, 1.1, -10.4], { Slot: 0, Sound: "Music", Volume: 0.45, Range: 3000, Radius: 10, Directivity: 0.35, Priority: 250 },
	{ rotation: quatYaw(yawOf(0, 1)) });
emitter("Fire", [-16.5, 0.5, -10.3], { Slot: 1, Sound: "Fire", Volume: 0.55, Range: 1600, Radius: 12, Priority: 150 });
emitter("Extractor fan", [-28.3, 2.4, -6.5], { Slot: 2, Sound: "Fan", Volume: 0.22, Range: 1200, Priority: 120 });
emitter("Organ", [-18, 3.5, -68.2], { Slot: 3, Sound: "Organ", Volume: 0.3, Range: 6000, Radius: 60, Priority: 240 });
emitter("Generator", [34, 1.3, -27.4], { Slot: 4, Sound: "Machine", Volume: 0.5, Range: 4000, Radius: 40, Priority: 200 });
emitter("Fountain", [-57, 0.6, 22], { Slot: 5, Sound: "Fountain", Volume: 0.7, Range: 2400, Radius: 30, Priority: 150 });
emitter("Birds", [6, 5.2, 44], { Slot: 6, Sound: "Birds", Volume: 0.6, Range: 3600, Radius: 40, Priority: 90 });
emitter("Birds", [-48, 5.2, 72], { Slot: 7, Sound: "Birds", Volume: 0.5, Range: 3600, Radius: 40, Priority: 80, Pitch: 1.08 });
emitter("Rain on the roof", [21.3, 7.4, -6], { Slot: 9, Sound: "Rain", Volume: 0.6, Range: 2200, Radius: 250, Priority: 160 });
emitter("Dripping tap", [-29.55, 0.88, -6.85], { Slot: -1, Sound: "Drip", Variants: 2, Volume: 0.45, Range: 1200, Interval: 1.6, Jitter: 0.9 });
emitter("Church bell", [-18, 17, -68.2], { Slot: -1, Sound: "Bell", Volume: 0.9, Range: 8000, Interval: 20, Jitter: 0, Delay: 26 });
// moving: the drone over the field, the car through the tunnel
ent({ name: "Drone", mesh: "drone", material: "dark", position: [-140, 14, 35], components: [{ type: "Emitter", Slot: 10, Clip: snd("Drone"), Volume: 0.8,
	Range: 8000, Radius: 12, Priority: 220, Travel: sb([240, 0, 0]).map(r3), Speed: 20 * IN }] });
ent({ name: "Car", mesh: "car", material: "car", position: [-31.3, 0.7, 70], components: [{ type: "Emitter", Slot: 11, Clip: snd("Car"), Volume: 0.85,
	Range: 6000, Radius: 30, Priority: 220, Travel: sb([0, 0, -88]).map(r3), Speed: 15 * IN, Delay: 2 }] });
emitters.push({ name: "Drone" }, { name: "Car" });

// balls (thrown with the left mouse button or B)
for (let i = 0; i < 6; i++)
	ent({ name: "Ball", mesh: "ball", material: "ball", position: [-37.4 + (i % 3) * 0.4, 0.72 + Math.floor(i / 3) * 0.23, 37.7],
		body: { type: "dynamic", shape: "sphere", radius: 0.11, mass: 0.4, restitution: 0.72, friction: 0.5, linear_damping: 0.05, angular_damping: 0.3 },
		components: [{ type: "Ball", Index: i }] });

function quatYaw(deg) {   // scene-space quaternion of an s&box yaw (rotation about +Y)
	const t = deg * Math.PI / 360;
	return [0, r3(Math.sin(t)), 0, r3(Math.cos(t))];
}

// ------------------------------------------------------------------ the player
const START = [-38, 0, 40];
ent({ name: "Player", position: START, components: [{ type: "Showcase", StartYaw: r3(yawOf(-1, -0.6)), Balls: 6 }],
	body: { type: "dynamic", shape: "capsule", radius: 0.3, start: [0, 0.7, 0], end: [0, 1.0, 0], mass: 80, friction: 0, restitution: 0,
		gravity_scale: 0, lock_rotation: true } });

// ------------------------------------------------------------------ signs, teleport spots
// Sign: at the entrance of each room, readable from the side you come from. Spot: where [ and ] put you.
const SIGNS = {
	closet: [[-25.45, 2.35, -2.88], [0, 1]], bathroom: [[-28.3, 2.35, -2.88], [0, 1]], bedroom: [[-21, 2.35, -2.88], [0, 1]],
	cabin: [[-11.8, 2.35, -8.0], [1, 0]], hallway: [[-2, 2.6, 0.2], [0, 1]], corridor: [[-10.8, 2.6, -2.88], [0, 1]],
	stairwell: [[5.8, 2.35, -20.8], [-1, 0]], atrium: [[21, 2.7, 0.2], [0, 1]], hangar: [[22, 3.1, -11.8], [0, 1]],
	hall: [[-8, 2.7, -21.8], [0, 1]], tunnel: [[-32.3, 4.0, 6.2], [0, 1]], courtyard: [[-56, 2.0, 30], [1, 1]], field: [[-36, 2.4, 36], [0, 1]],
};
const SPOTS = {
	field: [[-38, 0, 40], [-1, -0.6]], courtyard: [[-53, 0, 22], [-1, 0]], tunnel: [[-32.3, 0, -10], [0, -1]], hall: [[-18, 0, -36], [0, -1]],
	corridor: [[-10.8, 0, -16], [0, 1]], stairwell: [[7.2, 0, -21.8], [1, 0]], cabin: [[-15.6, 0, -6.8], [0, -1]], hallway: [[-6, 0, -1.5], [-1, 0]],
	bedroom: [[-21.5, 0, -5.2], [0, -1]], closet: [[-25.45, 0, -4.1], [0, -1]], bathroom: [[-28, 0, -4.6], [-0.5, -1]],
	atrium: [[19, 0, -4], [1, -0.4]], hangar: [[28, 0, -20], [1, -1]],
};

// ------------------------------------------------------------------ the guided tour
// Stops in order: where to stand (feet, scene metres), where to look, how fast to walk there (m/s), how long to stay,
// and what happens there (seconds after arriving). The eye is 1.63 m above the feet.
const EYE = 1.63;
const EV = { clap: 1, shout: 2, whistle: 3, open: 4, close: 5, cycle: 6, off: 7, on: 8, ball: 9, thunder: 10, quality: 11, caption: 12 };
const D = name => doors.find(d => d.name === name).index;
const P = (x, y, z) => [x, y, z];
const STOPS = [
	{ at: P(-38, 0, 40), look: [-1, 0, -0.6], stay: 9, events: [[0.5, "caption", "field"], [2.5, "clap"], [6, "whistle"]] },
	{ at: P(-53, 0, 22), look: [-1, 0, 0], speed: 2.4, stay: 10, events: [[0, "caption", "courtyard"], [1, "clap"], [3.5, "clap"], [6, "shout"], [8, "thunder"]] },
	{ at: P(-33.0, 0, 12), look: [0.2, 0, -1], speed: 2.6, stay: 0 },
	{ at: P(-33.4, 0, 3), look: [0, 0, -1], speed: 2, stay: 0, events: [[0, "caption", "tunnel"]] },
	{ at: P(-33.4, 0, -10), look: [0, 0, -1], speed: 2, stay: 5, events: [[1, "clap"], [3, "shout"]] },
	{ at: P(-31.4, 0, -26), look: [1, 0, 0], speed: 2, stay: 1.6, events: [[-1.2, "open", D("Tunnel door")]] },
	{ at: P(-27.5, 0, -26), look: [1, 0, -0.6], speed: 1.4, stay: 0, events: [[0, "caption", "hall"], [0.2, "close", D("Tunnel door")]] },
	{ at: P(-18, 0, -28.5), look: [0, 0.05, -1], speed: 1.4, stay: 0 },
	{ at: P(-18, 0, -38), look: [0, 0.1, -1], speed: 1.4, stay: 13, events: [[1, "clap"], [5, "shout"], [9, "whistle"]] },
	{ at: P(-8, 0, -24.2), look: [0, 0, 1], speed: 1.6, stay: 1.4, events: [[-1, "open", D("Hall door")]] },
	{ at: P(-8, 0, -20.8), look: [1, 0, 0], speed: 1.2, stay: 0, events: [[0, "caption", "corridor"]] },
	{ at: P(5.2, 0, -20.8), look: [1, 0, 0], speed: 1.6, stay: 1.2, events: [[-1.2, "open", D("Stairwell door")], [-3.5, "close", D("Hall door")]] },
	{ at: P(7.3, 0, -20.8), look: [0.3, 0, -1], speed: 1.2, stay: 0, events: [[0, "caption", "stairwell"]] },
	{ at: P(7.6, 0, -22.9), look: [1, 0, 0], speed: 1.2, stay: 3, events: [[1, "clap"]] },
	{ at: P(14.6, 1.5, -22.9), look: [1, 0, 0], speed: 1.0, stay: 0 },
	{ at: P(15.3, 1.5, -21.3), look: [-1, 0.9, 0.1], speed: 0.8, stay: 6, events: [[1, "clap"], [3.5, "whistle"]] },
	{ at: P(14.3, 1.5, -22.9), look: [-1, 0, 0], speed: 0.8, stay: 0 },
	{ at: P(8.0, 0, -22.9), look: [-1, 0, 0], speed: 1.1, stay: 0 },
	{ at: P(7.0, 0, -20.8), look: [-1, 0, 0], speed: 1.0, stay: 0 },
	{ at: P(-9.5, 0, -20.8), look: [-1, 0, 0], speed: 1.6, stay: 0, events: [[0, "close", D("Stairwell door")], [0, "caption", "corridor"]] },
	{ at: P(-10.8, 0, -18.0), look: [0, 0, 1], speed: 1.2, stay: 3 },
	{ at: P(-10.8, 0, -9.4), look: [-0.6, 0, 1], speed: 1.1, stay: 3, events: [[1.5, "open", D("Cabin door")]] },
	{ at: P(-11.0, 0, -8.0), look: [-1, 0, 0], speed: 1.0, stay: 0 },
	{ at: P(-13.6, 0, -8.0), look: [-1, 0, -0.3], speed: 1.0, stay: 0, events: [[0, "caption", "cabin"]] },
	{ at: P(-15.4, 0, -7.0), look: [0.15, 0, -1], speed: 1.0, stay: 27, events: [[2, "clap"], [5, "off"], [7, "clap"], [10, "on"], [12, "clap"],
		[14, "cycle"], [15.2, "clap"], [17, "cycle"], [18, "cycle"], [19.2, "clap"], [21, "cycle"], [22, "cycle"], [23.2, "clap"], [25, "cycle"]] },
	{ at: P(-13.6, 0, -8.0), look: [1, 0, 0], speed: 1.2, stay: 0 },
	{ at: P(-10.8, 0, -8.0), look: [0.3, 0, 1], speed: 1.0, stay: 0, events: [[0, "caption", "corridor"]] },
	{ at: P(-10.8, 0, -1.5), look: [-1, 0, 0], speed: 1.4, stay: 0, events: [[0, "caption", "hallway"], [0.5, "close", D("Cabin door")]] },
	{ at: P(-20.5, 0, -1.5), look: [-0.2, 0, -1], speed: 1.6, stay: 1.4, events: [[-6, "clap"], [-1, "open", D("Bedroom door")]] },
	{ at: P(-21, 0, -5.4), look: [0, 0, -1], speed: 1.1, stay: 6, events: [[0, "caption", "bedroom"], [1.5, "clap"], [3.5, "shout"]] },
	{ at: P(-21, 0, -1.6), look: [-1, 0, 0], speed: 1.3, stay: 0, events: [[0, "caption", "hallway"]] },
	{ at: P(-25.2, 0, -1.5), look: [0, 0, -1], speed: 1.4, stay: 1.2, events: [[-1, "open", D("Closet door")], [-1.5, "close", D("Bedroom door")]] },
	{ at: P(-25.45, 0, -4.2), look: [0, 0, -1], speed: 1.0, stay: 4, events: [[0, "caption", "closet"], [1.5, "clap"]] },
	{ at: P(-25.45, 0, -1.6), look: [-1, 0, 0], speed: 1.2, stay: 0, events: [[0, "caption", "hallway"]] },
	{ at: P(-28.1, 0, -1.5), look: [0, 0, -1], speed: 1.4, stay: 1.2, events: [[-1, "open", D("Bathroom door")], [-1.4, "close", D("Closet door")]] },
	{ at: P(-28.1, 0, -4.8), look: [-0.4, 0, -1], speed: 1.0, stay: 7, events: [[0, "caption", "bathroom"], [2, "clap"], [4.5, "whistle"]] },
	{ at: P(-28.1, 0, -1.6), look: [1, 0, 0], speed: 1.2, stay: 0, events: [[0, "caption", "hallway"]] },
	{ at: P(10.8, 0, -1.5), look: [1, 0, 0], speed: 2.4, stay: 1.2, events: [[-2, "open", D("Atrium door")], [-15, "close", D("Bathroom door")]] },
	{ at: P(15, 0, -1.5), look: [1, 0.25, -0.5], speed: 1.4, stay: 0, events: [[0, "caption", "atrium"]] },
	{ at: P(19, 0, -1.5), look: [0.3, 0.3, -1], speed: 1.4, stay: 0 },
	{ at: P(21, 0, -6), look: [0.6, 0.35, -1], speed: 1.4, stay: 6, events: [[1.5, "clap"], [4, "shout"]] },
	{ at: P(22, 0, -10.6), look: [0, 0, -1], speed: 1.4, stay: 1.4, events: [[-1.2, "open", D("Hangar door")]] },
	{ at: P(23, 0, -15), look: [0.3, 0.1, -1], speed: 1.4, stay: 0, events: [[0, "caption", "hangar"]] },
	{ at: P(30, 0, -22), look: [0.6, 0.05, -1], speed: 1.6, stay: 11, events: [[1.5, "clap"], [4, "shout"], [6.5, "ball"], [7.3, "ball"], [9, "clap"]] },
];
const tourKeys = [], tourEvents = [];
{
	let t = 0, prev = null;
	for (const s of STOPS) {
		const feet = s.at, eye = [feet[0], feet[1] + EYE, feet[2]];
		const l = s.look, yaw = yawOf(l[0], l[2]), pitch = -Math.atan2(l[1], Math.hypot(l[0], l[2])) * 180 / Math.PI;
		if (prev) t += Math.hypot(eye[0] - prev[0], eye[1] - prev[1], eye[2] - prev[2]) / (1.6 * (s.speed || 1.4));   // a brisk walk
		const arrive = t;
		tourKeys.push({ t, eye, yaw, pitch });
		if (s.stay > 0) { t += s.stay; tourKeys.push({ t, eye, yaw, pitch }); }
		for (const [dt, kind, arg] of s.events || []) {
			const a = typeof arg === "string" ? R[arg].index : (arg ?? 0);
			tourEvents.push({ t: Math.max(0, arrive + dt), kind: EV[kind], arg: a });
		}
		prev = eye;
	}
	tourEvents.push({ t: t + 0.5, kind: 0, arg: 0 });   // the end
	tourEvents.sort((a, b) => a.t - b.t);
}
const TOUR_SECONDS = tourKeys[tourKeys.length - 1].t + 0.5;

// ------------------------------------------------------------------ write the scene
const scene = {
	schema: 1,
	info: { title: "Audio showcase", what: "Rooms of every size and material, doors, corridors, a stairwell, a hangar, a stone hall, a glass atrium, a tunnel and a courtyard, each with sounds placed to show what the acoustic simulation does." },
	camera: { position: [START[0], EYE, START[2]], target: [START[0] - 1, EYE, START[2] - 0.6], fov: 75, near: 0.05, far: 900 },
	environment: {
		sky_top: [0.22, 0.38, 0.68], sky_horizon: [0.66, 0.74, 0.84], sky_ground: [0.3, 0.3, 0.28],
		sun: { direction: [-0.45, -0.78, -0.42], color: [1, 0.93, 0.82], intensity: 3, shadows: true },
		ambient: [0.16, 0.17, 0.2],
		shadows: { distance: 60, bias: 0.06, normalBias: 0.06, softness: 1, strength: 1 },
	},
	materials: MATERIALS,
	meshes: [
		{ name: "box", primitive: "box", size: [1, 1, 1] },
		{ name: "ball", primitive: "sphere", radius: 0.11, segments: 16 },
		{ name: "car", primitive: "box", size: [1.8, 1.3, 4.2] },
		{ name: "drone", primitive: "box", size: [0.9, 0.25, 0.9] },
	],
	entities,
	lights,
};
fs.mkdirSync(path.join(ROOT, "scenes"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "scenes", "showcase.json"), JSON.stringify(scene, null, 1) + "\n");

// ------------------------------------------------------------------ project.json: the acoustic materials
// The built-ins this world uses, with half their sound reduction index per liner (two liners make one wall), and the
// door and window panels at the full value of a 40 mm wooden door and 4 mm glass (src/audio/acoustics_materials.c).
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
acousticMaterials.roof = { absorption: [0.12, 0.12, 0.18, 0.28, 0.35, 0.35, 0.3, 0.3], scattering: [0.1, 0.2, 0.3], transmissionLossDb: R_DB.metal.map(v => v / 2) };   // a steel deck over mineral wool
{
	const pj = path.join(ROOT, "project.json"), project = JSON.parse(fs.readFileSync(pj, "utf8"));
	project.sgpu.audio = { ...(project.sgpu.audio || {}), materials: acousticMaterials };
	fs.writeFileSync(pj, JSON.stringify(project, null, 2) + "\n");
}

// ------------------------------------------------------------------ write Layout.gs
const f = v => { const s = (Math.round(v * 100) / 100).toString(); return (s.includes(".") || s.includes("e") ? s : s + ".0") + "f"; };
const fl = a => a.map(f).join(", ");
const str = s => JSON.stringify(s);
const boxes = [];
for (const r of rooms) for (const b of r.boxes.length ? r.boxes : (r.outdoor && r.key !== "field" ? [[...r.lo, ...r.hi]] : [])) boxes.push({ room: r.index, b });
const bmin = [], bmax = [];
for (const { b } of boxes) {
	const p = sb([b[0], b[1], b[2]]), q = sb([b[3], b[4], b[5]]);
	bmin.push(...p.map((v, i) => Math.min(v, q[i]))); bmax.push(...p.map((v, i) => Math.max(v, q[i])));
}
const size = r => r.lo ? `${(r.hi[0] - r.lo[0]).toFixed(1)} x ${(r.hi[2] - r.lo[2]).toFixed(1)} x ${(r.hi[1] - r.lo[1]).toFixed(1)} m` : "2.4 m wide, 21 + 18 m legs, 3 m high";
const roomSize = rooms.map(r => r.outdoor ? (r.key === "field" ? "open air" : "open air, one wall") : size(r));
const spot = rooms.map(r => SPOTS[r.key]);
const sign = rooms.map(r => SIGNS[r.key]);
const CYCLE = ["as built", "concrete", "wood", "carpet", "glass", "metal"];
const layout = `// Generated by tools/make-scene.mjs. Do not edit: change the tables there and run it again.

/// <summary>The rooms of the showcase (smallest first; the last is the open field around everything), their boxes for
/// finding which one a point is in, what to listen for, the signs, the teleport spots and the guided tour.</summary>
public static class Layout
{
	public const int Rooms = ${rooms.length};
	public const int Outdoors = ${R.field.index};
	public static readonly string[] Name = { ${rooms.map(r => str(r.name)).join(", ")} };
	public static readonly string[] Listen = { ${rooms.map(r => str(r.listen)).join(",\n\t\t")} };
	public static readonly string[] Size = { ${roomSize.map(str).join(", ")} };
	public static readonly string[] Made = { ${rooms.map(r => str(r.material)).join(", ")} };
	/// <summary>Acoustic material indices: the main surfaces and the floor (footsteps, a ball landing).</summary>
	public static readonly int[] Main = { ${rooms.map(r => A[MATERIALS.find(m => m.name === r.material)?.acoustic ?? r.material]).join(", ")} };
	public static readonly int[] Floor = { ${rooms.map(r => A[MATERIALS.find(m => m.name === r.floorMat)?.acoustic ?? r.floorMat]).join(", ")} };
	public static readonly int[] Cyclable = { ${rooms.map(r => r.outdoor || r.cyclable === false ? 0 : 1).join(", ")} };
	public static readonly int[] Outdoor = { ${rooms.map(r => r.outdoor ? 1 : 0).join(", ")} };

	public const int Boxes = ${boxes.length};
	public static readonly int[] BoxRoom = { ${boxes.map(b => b.room).join(", ")} };
	public static readonly float[] BoxMin = { ${fl(bmin)} };
	public static readonly float[] BoxMax = { ${fl(bmax)} };

	/// <summary>Where [ and ] put you (feet, inches) and which way you face.</summary>
	public static readonly float[] Spot = { ${fl(spot.flatMap(s => sb(s[0])))} };
	public static readonly float[] SpotYaw = { ${fl(spot.map(s => yawOf(s[1][0], s[1][1])))} };
	public static readonly float[] Sign = { ${fl(sign.flatMap(s => sb(s[0])))} };
	public static readonly float[] SignYaw = { ${fl(sign.map(s => yawOf(s[1][0], s[1][1])))} };

	/// <summary>M: what the room you stand in becomes (0 = as built), as acoustic and scene render material indices.</summary>
	public const int Cycles = ${CYCLE.length};
	public static readonly string[] CycleName = { ${CYCLE.map(str).join(", ")} };
	public static readonly int[] CycleAcoustic = { -1, ${CYCLE.slice(1).map(n => A[n]).join(", ")} };
	public static readonly int[] CycleLook = { -1, ${CYCLE.slice(1).map(n => LOOK[n]).join(", ")} };
	public static readonly string[] AcousticName = { ${ACOUSTIC.map(str).join(", ")} };

	/// <summary>The tour: camera keys (eye, inches; yaw, pitch) at times, and what happens when.</summary>
	public const float TourSeconds = ${f(TOUR_SECONDS)};
	public const int Keys = ${tourKeys.length};
	public static readonly float[] KeyTime = { ${fl(tourKeys.map(k => k.t))} };
	public static readonly float[] KeyEye = { ${fl(tourKeys.flatMap(k => sb(k.eye)))} };
	public static readonly float[] KeyYaw = { ${fl(tourKeys.map(k => k.yaw))} };
	public static readonly float[] KeyPitch = { ${fl(tourKeys.map(k => k.pitch))} };
	public const int Events = ${tourEvents.length};
	public static readonly float[] EventTime = { ${fl(tourEvents.map(e => e.t))} };
	public static readonly int[] EventKind = { ${tourEvents.map(e => e.kind).join(", ")} };
	public static readonly int[] EventArg = { ${tourEvents.map(e => e.arg).join(", ")} };
	public const int Clap = 1, Shout = 2, Whistle = 3, Open = 4, Close = 5, Cycle = 6, Off = 7, On = 8, Throw = 9, Thunder = 10, Quality = 11, Caption = 12;

	/// <summary>The room a point (inches) is in: the first box that holds it, else the field.</summary>
	public static int RoomAt( Vector3 p )
	{
		for ( int i = 0; i < Boxes; i++ )
		{
			if ( p.x >= BoxMin[i * 3] && p.x <= BoxMax[i * 3] && p.y >= BoxMin[i * 3 + 1] && p.y <= BoxMax[i * 3 + 1]
				&& p.z >= BoxMin[i * 3 + 2] && p.z <= BoxMax[i * 3 + 2] ) return BoxRoom[i];
		}
		return Outdoors;
	}

	/// <summary>Footstep and bounce sounds by acoustic material: 0 hard, 1 wood, 2 soft, 3 tile / glass, 4 metal, 5 grass, 6 gravel.</summary>
	public static int Kind( int material )
	{
		if ( material == ${A.wood} || material == ${A.door} ) return 1;
		if ( material == ${A.carpet} || material == ${A.curtain} || material == ${A.fabric} || material == ${A.foam} || material == ${A.snow} ) return 2;
		if ( material == ${A.tile} || material == ${A.glass} || material == ${A.pane} ) return 3;
		if ( material == ${A.metal} ) return 4;
		if ( material == ${A.grass} || material == ${A.dirt} || material == ${A.foliage} ) return 5;
		if ( material == ${A.gravel} || material == ${A.sand} ) return 6;
		return 0;
	}
}
`;
fs.writeFileSync(path.join(ROOT, "Code", "Layout.gs"), layout);
console.log(`scene: ${entities.length} entities (${entities.filter(e => e.body).length} bodies), ${lights.length} lights, ${doors.length} doors, ${rooms.length} rooms; tour ${TOUR_SECONDS.toFixed(0)} s, ${tourEvents.length} events`);
for (const d of doors) console.log(`  door ${d.index}: ${d.name}`);
