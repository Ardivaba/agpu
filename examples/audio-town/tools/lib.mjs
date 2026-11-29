// lib.mjs (the scene builder behind make-scene.mjs): Hollow Creek, the audio town, from tables (DESIGN.md has the map and the route):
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
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const BLOCKOUT = process.argv.includes("--blockout");
const T = 0.15;            // liner thickness
const IN = 1 / 0.0254;     // inches per metre
const r3 = v => Math.round(v * 1000) / 1000;
const sb = ([x, y, z]) => [-z * IN, -x * IN, y * IN];                   // scene metres -> s&box inches
const yawOf = (dx, dz) => Math.atan2(-dx, -dz) * 180 / Math.PI;         // s&box yaw of a scene-space direction
const quatY = deg => { const t = deg * Math.PI / 360; return [0, r3(Math.sin(t)), 0, r3(Math.cos(t))]; };

// ------------------------------------------------------------------ acoustic materials
// built-in indices (src/audio/acoustics_materials.c order), then the project's own (project.json, in this order)
const ACOUSTIC = ["generic", "concrete", "brick", "stone", "plaster", "wood", "glass", "metal", "carpet", "curtain", "tile",
	"grass", "dirt", "water", "foliage", "asphalt", "fabric", "foam", "gravel", "snow", "sand", "open", "door", "pane", "roof", "steeldoor"];
const A = Object.fromEntries(ACOUSTIC.map((n, i) => [n, i]));

// ------------------------------------------------------------------ render materials (proxies in blockout, finishes)
const MATERIALS = [
	{ name: "plaster", color: [0.86, 0.83, 0.76, 1], roughness: 0.9 },
	{ name: "concrete", color: [0.50, 0.50, 0.49, 1], roughness: 0.92 },
	{ name: "wood", color: [0.58, 0.37, 0.20, 1], roughness: 0.65 },
	{ name: "tile", color: [0.80, 0.90, 0.94, 1], roughness: 0.15 },
	{ name: "carpet", color: [0.55, 0.13, 0.16, 1], roughness: 1 },
	{ name: "curtain", color: [0.20, 0.22, 0.50, 1], roughness: 1 },
	{ name: "fabric", color: [0.80, 0.72, 0.55, 1], roughness: 1 },
	{ name: "stone", color: [0.70, 0.65, 0.55, 1], roughness: 0.8 },
	{ name: "metal", color: [0.62, 0.66, 0.70, 1], roughness: 0.35, metallic: 0.9 },
	{ name: "glass", color: [0.70, 0.86, 0.95, 0.22], roughness: 0.05, translucent: true, twoSided: true },
	{ name: "grass", color: [0.33, 0.42, 0.20, 1], roughness: 1 },
	{ name: "gravel", color: [0.36, 0.31, 0.26, 1], roughness: 1 },
	{ name: "brick", color: [0.62, 0.30, 0.22, 1], roughness: 0.9 },
	{ name: "asphalt", color: [0.20, 0.20, 0.21, 1], roughness: 0.9 },
	{ name: "dirt", color: [0.40, 0.33, 0.25, 1], roughness: 1 },
	{ name: "door", color: [0.36, 0.20, 0.10, 1], roughness: 0.6 },
	{ name: "pane", color: [0.75, 0.90, 1.0, 0.25], roughness: 0.05, translucent: true, twoSided: true },
	{ name: "roof", color: [0.42, 0.44, 0.47, 1], roughness: 0.8 },
	{ name: "steeldoor", color: [0.35, 0.38, 0.36, 1], roughness: 0.5, metallic: 0.7 },
	{ name: "rock", color: [0.52, 0.47, 0.42, 1], roughness: 0.95 },
	{ name: "ground_grass", texture: "../models/textures/ground_grass.png", color: [1, 1, 1, 1], roughness: 0.95 },
	{ name: "ground_dirt", texture: "../models/textures/ground_dirt.png", color: [1.05, 1.0, 0.95, 1], roughness: 0.95 },
	{ name: "ground_quarry", texture: "../models/textures/ground_dirt.png", color: [1.25, 1.2, 1.12, 1], roughness: 0.95 },
	{ name: "finish_concrete", color: [0.50, 0.50, 0.49, 1], roughness: 0.92 },
	{ name: "finish_wood", color: [0.58, 0.37, 0.20, 1], roughness: 0.65 },
	{ name: "finish_carpet", color: [0.55, 0.13, 0.16, 1], roughness: 1 },
	{ name: "finish_glass", color: [0.70, 0.86, 0.95, 0.35], roughness: 0.05, translucent: true, twoSided: true },
	{ name: "finish_metal", color: [0.62, 0.66, 0.70, 1], roughness: 0.35, metallic: 0.9 },
];
const LOOK = Object.fromEntries(MATERIALS.map((m, i) => [m.name, i + 1]));   // scene material index: 0 is "default"
const lookFor = acoustic => ({ gravel: "gravel", steeldoor: "steeldoor", pane: "pane", door: "door", roof: "roof", generic: "plaster", open: "glass" })[acoustic] ?? (LOOK[acoustic] ? acoustic : "rock");

// ------------------------------------------------------------------ models
const MODELS = (() => {
	const f = path.join(ROOT, "models", "models.json");
	if (!fs.existsSync(f)) return {};
	const j = JSON.parse(fs.readFileSync(f, "utf8"));
	return j.models ? Object.fromEntries(j.models.map(m => [m.name, m])) : j;
})();
const missing = new Set();
const meshes = [{ name: "box", primitive: "box", size: [1, 1, 1] }, { name: "ball", primitive: "sphere", radius: 0.11, segments: 16 }];
const meshUsed = new Set();
function model(name) {
	const m = MODELS[name];
	if (!m) { missing.add(name); return null; }
	if (!meshUsed.has(name)) { meshUsed.add(name); meshes.push({ name, gltf: "../models/" + (m.file || name + ".glb") }); }   // relative to scenes/
	return m;
}
const bounds = m => ({ lo: m.min || m.lo || m.bounds?.[0], hi: m.max || m.hi || m.bounds?.[1] });

// ------------------------------------------------------------------ entities
const entities = [], lights = [];
let nextId = 1;
const ent = e => { e.id = nextId++; entities.push(e); return e; };

// A Synty model: by its origin (kit pieces, props: authored pivots) at `at` with a yaw (degrees about +Y).
function piece(name, modelName, at, yaw = 0, opts = {}) {
	const m = model(modelName);
	if (!m) return null;
	const e = { name, mesh: modelName, position: at.map(r3), acoustic: opts.acoustic ?? "none" };
	if (yaw) e.rotation = quatY(yaw);
	if (opts.scale) e.scale = Array.isArray(opts.scale) ? opts.scale : [opts.scale, opts.scale, opts.scale];
	if (opts.shadows === false) e.castShadows = false;
	if (opts.body) e.body = opts.body;
	if (opts.components) e.components = opts.components;
	if (opts.tint) e.tint = opts.tint;
	return ent(e);
}

// rotate a local (x, z) by yaw (the scene's quaternion about +Y): local +z -> (sin, cos), local +x -> (cos, -sin)
const rot = (yaw, x, z) => { const t = yaw * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); return [x * c + z * s, -x * s + z * c]; };

// A building placed by its bounds: `front` is the side its local +z faces in the world ("east" | "west" | "north" |
// "south"); the front face lands on `frontAt` (x for east / west, z for north / south) and the building is centred on
// `along` (the other horizontal axis). `fbx`: the bounds of the pack's FBX the local measurements below were taken in;
// the model's own bounds (models.json) give the offset between them (a prefab may move its mesh). Returns L(), which
// turns a point measured in the FBX into the world, and the world footprint.
const FRONT_YAW = { south: 0, east: 90, north: 180, west: -90 };
function building(name, modelName, fbx, front, frontAt, along, opts = {}) {
	// opts.back: the building's front is its local -z (turned round)
	const yaw = FRONT_YAW[front] + (opts.back ? 180 : 0);
	const m = MODELS[modelName];
	const off = opts.offset || [0, 0, 0];                                    // model frame = fbx frame + off
	const b = fbx;
	const cx = (b.lo[0] + b.hi[0]) / 2 + off[0], cz = (b.lo[2] + b.hi[2]) / 2 + off[2];
	const halfFront = (b.hi[2] - b.lo[2]) / 2;                               // centre to the front face (local z)
	const [fx, fz] = rot(yaw, 0, 1).map(v => v * (opts.back ? -1 : 1));   // the front direction... of local +z
	const wc = front === "east" || front === "west" ? [frontAt - fx * halfFront, along] : [along, frontAt - fz * halfFront];
	const [ox, oz] = rot(yaw, cx, cz);
	const origin = [wc[0] - ox, opts.y ?? 0, wc[1] - oz];
	if (m) { model(modelName); ent({ name, mesh: modelName, position: origin.map(r3), rotation: quatY(yaw), acoustic: "none", ...(opts.tint ? { tint: opts.tint } : {}) }); }
	else missing.add(modelName);
	const L = ([x, y, z]) => { const [rx, rz] = rot(yaw, x + off[0], z + off[2]); return [r3(origin[0] + rx), r3(origin[1] + y + off[1]), r3(origin[2] + rz)]; };
	const box = (lo, hi) => { const a = L(lo), c = L(hi); return [[Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.min(a[2], c[2])], [Math.max(a[0], c[0]), Math.max(a[1], c[1]), Math.max(a[2], c[2])]]; };
	return { name, yaw, L, box, drawn: !!m };
}

// ------------------------------------------------------------------ places
const places = [];   // index = place id (Places.gs); smallest / innermost first, the open outdoors last
const P = {};
function place(key, info) {
	const p = { key, index: places.length, boxes: [], holes: { n: [], s: [], e: [], w: [] }, ...info };
	places.push(p); P[key] = p;
	return p;
}

// A proxy: an invisible static box in the acoustic scene and the physics, with a Surface (place, material).
function proxy(name, a, b, acoustic, pl, opts = {}) {
	const c = [0, 1, 2].map(i => r3((a[i] + b[i]) / 2)), s = [0, 1, 2].map(i => r3(Math.abs(b[i] - a[i])));
	if (s.some(v => v <= 0.0005)) return null;
	const show = BLOCKOUT || opts.show || (pl && pl.show);
	const e = { name, mesh: "box", material: lookFor(acoustic), position: c, scale: s, acoustic, castShadows: !!show && opts.shadows !== false };
	if (!show) { e.visible = false; e.acousticProxy = true; }
	if (opts.body !== false) e.body = { type: "static", shape: "box", size: [1, 1, 1] };
	if (opts.rotation) e.rotation = opts.rotation;
	const cyc = pl && pl.cyclable;
	e.components = [{ type: "Surface", Room: pl ? pl.index : places.length - 1, Acoustic: A[acoustic], Look: cyc ? LOOK[lookFor(acoustic)] : -1, Creaky: opts.creaky ?? (pl?.creaky ? 1 : 0) }];
	return ent(e);
}

// A wall liner: plane `axis` ("x": constant x, "z": constant z) at `at` (the interior face), `side` -1 / +1 (which way
// the liner goes from the face), along u = the other horizontal axis from u0 to u1, from y0 to y1, minus holes.
function wall(name, axis, at, side, u0, u1, y0, y1, acoustic, holes, pl) {
	const w0 = side < 0 ? at - T : at, w1 = side < 0 ? at : at + T;
	const part = (pu0, pu1, pv0, pv1) => {
		if (pu1 - pu0 < 0.01 || pv1 - pv0 < 0.01) return;
		const a = axis === "x" ? [w0, pv0, pu0] : [pu0, pv0, w0], b = axis === "x" ? [w1, pv1, pu1] : [pu1, pv1, w1];
		proxy(name, a, b, acoustic, pl);
	};
	const hs = [...(holes || [])].filter(h => h.u1 > u0 && h.u0 < u1).sort((p, q) => p.u0 - q.u0);
	let u = u0;
	for (const h of hs) { part(u, h.u0, y0, y1); part(h.u0, h.u1, y0, h.v0); part(h.u0, h.u1, h.v1, y1); u = h.u1; }
	part(u, u1, y0, y1);
}

// A room's proxy shell: interior lo..hi, mats { floor, ceiling, walls, n, s, e, w }, skip: sides without a wall,
// open: no ceiling.
function shell(p) {
	const [x0, y0, z0] = p.lo, [x1, y1, z1] = p.hi, m = p.mats, skip = p.skip || [];
	p.boxes.push([x0, y0, z0, x1, y1, z1]);
	if (!skip.includes("floor")) proxy(`${p.name} floor`, [x0 - T, y0 - 0.3, z0 - T], [x1 + T, y0, z1 + T], m.floor, p);
	if (!p.open) proxy(`${p.name} ceiling`, [x0 - T, y1, z0 - T], [x1 + T, y1 + T, z1 + T], m.ceiling ?? m.walls, p);
	if (!skip.includes("w")) wall(`${p.name} wall`, "x", x0, -1, z0, z1, y0, y1, m.w ?? m.walls, p.holes.w, p);
	if (!skip.includes("e")) wall(`${p.name} wall`, "x", x1, +1, z0, z1, y0, y1, m.e ?? m.walls, p.holes.e, p);
	if (!skip.includes("n")) wall(`${p.name} wall`, "z", z0, -1, x0 - T, x1 + T, y0, y1, m.n ?? m.walls, p.holes.n, p);
	if (!skip.includes("s")) wall(`${p.name} wall`, "z", z1, +1, x0 - T, x1 + T, y0, y1, m.s ?? m.walls, p.holes.s, p);
}

// ------------------------------------------------------------------ doors and windows
const doors = [];
// An opening in place a's wall `side` (and b's opposite wall, when b is a room), centred at u along the wall (world x
// for n / s walls, z for e / w), `width` wide, from v0 to v1 above the floor. kind "hinged" | "slide" | "window" |
// "arch" (no panel). opts: model (a Synty door model: drawn, its pivot on the hinge edge), into (+1 / -1: which way it
// swings along the wall normal), creaks (0 none, 1 wood, 2 steel, 3 batwing, 4 roll-up), label, index (share one).
function opening(name, a, side, b, u, width, v0, v1, kind, opts = {}) {
	const opp = { n: "s", s: "n", e: "w", w: "e" }[side];
	const pa = P[a], y0 = opts.floor ?? pa.lo[1];
	const hole = { u0: u - width / 2, u1: u + width / 2, v0: y0 + v0, v1: y0 + v1 };
	pa.holes[side].push(hole);
	if (b) P[b].holes[opp].push(hole);
	if (kind === "arch") return null;
	const axis = side === "e" || side === "w" ? "x" : "z";
	const face = { w: pa.lo[0], e: pa.hi[0], n: pa.lo[2], s: pa.hi[2] }[side];
	const out = side === "w" || side === "n" ? -1 : 1;
	const mid = face + out * (b ? T : T / 2);
	const middle = axis === "x" ? [mid, y0, u] : [u, y0, mid];
	const acoustic = kind === "window" ? "pane" : opts.acoustic ?? (opts.creaks === 2 || opts.creaks === 4 ? "steeldoor" : "door");
	const thick = kind === "window" ? 0.03 : 0.05, w = width - 0.03, h = v1 - v0 - 0.02;
	const index = opts.index ?? doors.length;
	const comp = { type: "Door", Index: index, Creaks: opts.creaks ?? (kind === "hinged" ? 1 : 0), StartOpen: opts.open ? 1 : 0, Reach: opts.reach ?? 80,
		AutoClose: opts.autoClose ?? 0, Middle: sb(middle).map(r3) };
	if (opts.props) Object.assign(comp, opts.props);
	const along = axis === "x" ? [0, 0, 1] : [1, 0, 0];
	let e;
	if (kind === "hinged") {
		const hingeU = opts.hingeHigh ? u + width / 2 : u - width / 2;
		const hinge = axis === "x" ? [mid, y0, hingeU] : [hingeU, y0, mid];
		const into = opts.into ?? out;
		// the free edge from the hinge, turned by the open angle, must point to `into` along the wall normal
		const e0 = axis === "x" ? [0, opts.hingeHigh ? -1 : 1] : [opts.hingeHigh ? -1 : 1, 0];
		const turned = th => { const t = th * Math.PI / 180; return [e0[0] * Math.cos(t) + e0[1] * Math.sin(t), -e0[0] * Math.sin(t) + e0[1] * Math.cos(t)]; };
		const normalPart = d => axis === "x" ? d[0] : d[1];
		const angle = Math.sign(normalPart(turned(95))) === into ? 95 : -95;
		comp.Hinge = sb(hinge).map(r3); comp.OpenAngle = angle;
		const dm = opts.model && model(opts.model);
		if (dm) {
			// a Synty door: pivot on its hinge edge at the floor, width along local +x, thickness along z
			const db = bounds(dm), dw = db.hi[0] - db.lo[0], dh = db.hi[1] - db.lo[1];
			const yaw = axis === "x" ? (opts.hingeHigh ? 90 : -90) : (opts.hingeHigh ? 180 : 0);
			e = ent({ name, mesh: opts.model, position: [hinge[0], hinge[1] + v0, hinge[2]].map(r3), rotation: quatY(yaw), scale: [r3(w / dw), r3(h / dh), 1], acoustic,
				body: { type: "kinematic", shape: "box", size: [r3(dw), r3(dh), 0.06], center: [r3(dw / 2 + db.lo[0]), r3(dh / 2 + db.lo[1]), 0] }, components: [comp] });
		}
	} else {
		const v = kind === "window" ? [0, (v1 - v0 - 0.1), 0] : kind === "roll" ? [0, v1 - v0 - 0.1, 0] : along.map(c => c * (width - 0.1) * (opts.slideSign ?? 1));
		comp.Slide = sb(v).map(r3);
	}
	if (!e) {
		const centre = axis === "x" ? [mid, y0 + (v0 + v1) / 2, u] : [u, y0 + (v0 + v1) / 2, mid];
		const size = axis === "x" ? [thick, h, w] : [w, h, thick];
		e = ent({ name, mesh: "box", material: lookFor(acoustic), position: centre.map(r3), scale: size.map(r3), acoustic, castShadows: kind !== "window",
			body: { type: "kinematic", shape: "box", size: [1, 1, 1] }, components: [comp] });
	}
	doors.push({ name, index, entity: e.id, middle, kind, label: opts.label || name.toLowerCase() });
	return index;
}

export { places, P, place, proxy, wall, shell, opening, piece, building, ent, lights, entities, meshes, doors, MATERIALS, LOOK, A, ACOUSTIC, sb, yawOf, quatY, r3, IN, T, MODELS, missing, model, bounds, rot, HERE, ROOT, BLOCKOUT };
