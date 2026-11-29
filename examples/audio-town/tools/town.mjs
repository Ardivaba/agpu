// town.mjs: what Hollow Creek is made of and where (read by make-scene.mjs; DESIGN.md has the map).
// Scene metres, x east, y up, north = -z; the street's centre line is x = 0.
import fs from "node:fs";
import path from "node:path";
import { meshes, places, place, P, proxy, shell, opening, piece, building, ent, lights, doors, A, sb, yawOf, quatY, r3, IN, MODELS, bounds, rot, ROOT } from "./lib.mjs";

// ------------------------------------------------------------------ sounds: Code/Sfx.gs (sound's list) by name
const SFX = {};
{
	const f = path.join(ROOT, "Code", "Sfx.gs");
	if (fs.existsSync(f)) for (const m of fs.readFileSync(f, "utf8").matchAll(/const int (\w+) = (\d+), \w+Count = (\d+)/g)) SFX[m[1].toLowerCase()] = { index: +m[2], count: +m[3] };
}
const yawFromBh = (b, d) => { const [x, z] = rot(b.yaw, d[0], d[1]); return [x, z]; };
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const snd = name => SFX[name.toLowerCase()] ?? { index: -1, count: 1 };

// ------------------------------------------------------------------ helpers
const light = (at, color, intensity, range) => { lights.push({ type: "point", position: at.map(r3), color, intensity, range }); return lights.length - 1; };
const WARM = [1, 0.78, 0.52], COOL = [0.92, 0.95, 1], TUBE = [1, 0.96, 0.8];   // graphics (assets): warm practicals, tubes slightly warm

// A doorway or window in a building: a point measured in the building's FBX on the wall line, the place (and the
// room behind it, or null for outdoors). The side of the place's box it is on and the position along it follow.
function door(b, a, other, local, width, v0, v1, kind, opts = {}) {
	const w = b.L([local[0], 0, local[1]]), p = P[a];
	const d = { w: Math.abs(w[0] - p.lo[0]), e: Math.abs(w[0] - p.hi[0]), n: Math.abs(w[2] - p.lo[2]), s: Math.abs(w[2] - p.hi[2]) };
	const side = Object.keys(d).sort((x, y) => d[x] - d[y])[0];
	const u = side === "e" || side === "w" ? w[2] : w[0];
	return opening(opts.name || `${p.name} door`, a, side, other, u, width, v0, v1, kind, opts);
}
const roomBox = (b, lo, hi) => b.box(lo, hi);

// emitters (sound's map, editor-rs/handover/sound-synty.md): Slot -1 = one-shots every Interval (+ Jitter)
const emitters = [];
function emitter(name, at, props, extra = {}) {
	const s = snd(props.Sound);
	const c = { type: "Emitter", Slot: -1, Volume: 0.5, Range: 3000, Radius: 0, Priority: 100, ...props, Clip: s.index, Variants: props.Variants ?? s.count };
	delete c.Sound;
	const e = ent({ name, position: at.map(r3), ...extra, components: [c] });
	emitters.push({ name, at, sound: props.Sound });
	return e;
}
const switches = [];
// a Switch on an object (the piano, a lever...): Kind 0 music loop, 1 light, 2 machine, 3 bell, 4 pump, 5 one-shot
function switcher(name, at, label, props, extra = {}) {
	const s = props.Sound ? snd(props.Sound).index : -1;
	const c = { type: "Switch", Index: switches.length, Clip: s, Reach: 90, ...props };
	delete c.Sound;
	const e = ent({ name, position: at.map(r3), ...extra, components: [...(extra.components || []), c] });
	switches.push({ name, index: c.Index, label, at: at.map(r3) });
	return e;
}

// ------------------------------------------------------------------ dressing: the land round the town (looks only)
// Deterministic scatter (a fixed seed), nothing on the road, the street, the square or in the buildings. No bodies, no
// acoustics: the meadow's sound is the open air.
function dress() {
	let seed = 12345;
	const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
	const free = (x, z, r = 0) => {
		if (Math.abs(x) < 7 + r && z > -130) return false;                   // the road
		if (x > -32 - r && x < 40 + r && z > -42 - r && z < 44 + r) return false; // the town
		if (x > -50 - r && x < 46 + r && z > -100 - r && z < -36 + r) return false; // the square and the hill
		if (x > 6 && x < 26 && z > 58 && z < 90) return false;                // the motel
		return true;
	};
	const scatter = (n, models, x0, x1, z0, z1, r, s0 = 0.8, s1 = 1.3) => {
		for (let i = 0; i < n; i++) {
			const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0), m = models[Math.floor(rnd() * models.length)];
			if (!free(x, z, r)) continue;
			piece("Dressing", m, [r3(x), 0, r3(z)], r3(rnd() * 360), { scale: r3(s0 + rnd() * (s1 - s0)) });
		}
	};
	// the horizon: grassy mountains all round, far out
	for (let k = 0; k < 10; k++) {
		const a = k / 10 * Math.PI * 2 + 0.3, d = 330 + (k % 3) * 40;
		piece("Far hill", k % 3 === 2 ? "SM_Generic_Mountains_Soft_01" : k % 2 ? "SM_Generic_Mountains_Grass_02" : "SM_Generic_Mountains_Grass_01",
			[r3(Math.sin(a) * d), -2, r3(Math.cos(a) * d)], k * 47, { scale: 4 + (k % 4) });
	}
	// woods: clusters behind the town on both sides and along the meadow's edges
	const clusters = ["SM_Env_Tree_Cluster_01", "SM_Env_Tree_Cluster_02", "SM_Env_Tree_Cluster_03", "SM_Env_Tree_Pine_Cluster_01", "SM_Env_Tree_Pine_Cluster_02"];
	scatter(18, clusters, -140, -45, -120, 60, 10);
	scatter(18, clusters, 50, 150, -120, 60, 10);
	scatter(16, clusters, -160, 160, 150, 240, 10);
	const trees = ["SM_Env_Tree_01", "SM_Env_Tree_02", "SM_Env_Tree_03", "SM_Env_Tree_04", "SM_Env_Tree_Large_02", "SM_Env_Tree_Large_03", "SM_Env_Tree_Pine_Tall_01", "SM_Generic_Tree_01", "SM_Generic_Tree_02", "SM_Env_Tree_Dead_01"];
	scatter(70, trees, -120, 120, 44, 170, 4);
	scatter(30, trees, -45, -32, -40, 44, 3);
	scatter(30, trees, 40, 55, -40, 44, 3);
	// ground cover
	scatter(220, ["SM_Env_GrassBlob_01", "SM_Env_GrassBlob_03", "SM_Env_Grass_Tuft_01", "SM_Env_Flowers_01", "SM_Env_Flowers_02"], -110, 110, 44, 170, 1, 0.8, 1.6);
	scatter(40, ["SM_Env_GrassBlob_01", "SM_Env_Grass_Tuft_01", "SM_Env_GroundLeaves_01", "SM_Env_DirtPile_01"], -45, 55, -45, 48, 1);
	scatter(12, ["SM_Gen_Env_Rock_04", "SM_Gen_Env_Rock_05", "SM_Gen_Env_Rock_06", "SM_Gen_Env_Rock_07", "SM_Env_Rock_02"], -110, 110, 44, 170, 2);
	// the road in: power poles, wrecks, a billboard, the stop sign at the gate
	for (let z = 50; z < 160; z += 22) piece("Power pole", "SM_Prop_Powerpole_01", [-7.5, 0, z], 0);
	piece("Wreck", "SM_Prop_Car_Wrecked_01", [-9, 0, 96], 160);
	piece("Wreck", "SM_Prop_Car_Wrecked_Rusted_01", [8.5, 0, 128], 20);
	piece("Wreck", "SM_Prop_Car_Wrecked_Van_01", [-12, 0, 52], 75);
	piece("Billboard", "SM_Prop_Billboard_Sign_01", [-16, 2.6, 110], 60);
	piece("Stop sign", "SM_Prop_Sign_Stop_01", [5.8, 0, 44], 180);
	piece("Safe house sign", "SM_Prop_Sign_SafeHouse_01", [-6, 0, 44], 180);
	// yards: dirt, junk, a camper and a ute
	piece("Camper", "SM_Veh_Camper_01", [-26, 0, 30], 80);
	for (const [x, z, m, y] of [[-24, 16, "SM_Env_Dirt_Flat_02", 0], [-24, -5, "SM_Env_Dirt_Flat_02", 0], [30, 14, "SM_Env_Dirt_Flat_02", 0], [32, -2, "SM_Env_Dirt_Flat_01", 0]]) piece("Yard", m, [x, 0.012 + y, z], x * 7);
	for (const [x, z, m] of [[-12, 17.5, "SM_Prop_TrashPile_01"], [-20, 12, "SM_Prop_TrashPile_02"], [27, 33, "SM_Prop_TrashPile_01"], [-28, -8, "SM_Prop_Pallet_02"], [33, 18, "SM_Prop_Log_01"],
		[-10.5, 17, "SM_Prop_CardboardBox_01"], [30, -28, "SM_Prop_Fence_02"]]) piece("Junk", m, [x, 0, z], x * 31);
	// the quarry floor: fallen rock along the cliff foot and the hill, a pallet stack, an old wreck
	for (const [x, z, m, sc, y] of [[-43.5, -45, "SM_Gen_Env_Rock_06", 1.6, 0], [-44, -71, "SM_Gen_Env_Rock_05", 2.0, 0], [-42.5, -83, "SM_Env_Rock_03", 0.9, -0.5],
		[-30, -85, "SM_Gen_Env_Rock_07", 1.8, 0], [22, -84, "SM_Gen_Env_Rock_04", 2.0, 0], [-15, -86, "SM_Env_Rock_02", 1.2, 0], [12, -62, "SM_Gen_Env_Rock_06", 1.0, 0]])
		piece("Fallen rock", m, [x, y, z], x * 17, { scale: sc });
	piece("Wreck", "SM_Prop_Car_Wrecked_SUV_01", [14, 0, -55], 200);
	for (const [x, z] of [[-6, -47], [-5.2, -48.8]]) piece("Pallets", "SM_Prop_Pallet_01", [x, 0, z], x * 30);
	piece("Gas pump", "SM_Prop_Gaspump_01", [7.2, 0, 22], 90);
	piece("Gas pump", "SM_Prop_Gaspump_01", [7.2, 0, 25], 90);
}

// a textured ground plane (drawn only: the proxies under it are what the walker and sound meet), tiles of `tile` m
function ground(name, x0, z0, x1, z1, y, material, tile) {
	const w = x1 - x0, d = z1 - z0, mesh = `plane ${r3(w)}x${r3(d)}/${tile}`;
	if (!meshes.some(m => m.name === mesh)) meshes.push({ name: mesh, primitive: "plane", size: [r3(w), r3(d)], uvScale: [r3(w / tile), r3(d / tile)] });
	ent({ name: `${name} ground`, mesh, material, position: [r3((x0 + x1) / 2), y, r3((z0 + z1) / 2)], castShadows: false, acoustic: "none" });
}

export function build() {
	const route = [];

	// ================================================================== the buildings (placed first: places need them)
	const diner = building("Diner", "SM_Bld_Diner_01", { lo: [-8.01, 0, -4.94], hi: [8.01, 4.51, 5.51] }, "east", -8, 28);
	// the boarding house: SM_Bld_House_01, an open L-shaped shell; its front (FBX -z) faces the street
	const bh = building("Boarding house", "SM_Bld_House_01", { lo: [-8.48, -0.54, -3.49], hi: [5.69, 5.82, 8.50] }, "east", -8, 5, { back: true });
	const church = building("Church", MODELS.SM_Bld_Church_01_Clean ? "SM_Bld_Church_01_Clean" : "SM_Bld_Church_01", { lo: [-5.19, -0.54, -14.84], hi: [7.09, 16.52, 1.68] }, "east", -8, -22);
	// the motel: roadside scenery at the meadow (its rooms are closed boxes behind baked doors)
	building("Motel", "SM_Bld_Motel_01", { lo: [-14.71, -0.27, -4.84], hi: [14.54, 10.24, 6.42] }, "west", 14, 74);
	const garage = building("Garage", "SM_Bld_AutoRepair_01", { lo: [-11.79, -0.38, -8.23], hi: [11.81, 7.32, 8.27] }, "west", 8, 28);
	const house = building("House", "SM_Bld_House_03", { lo: [-4.45, -0.54, -3.19], hi: [4.15, 6.46, 6.01] }, "west", 8, 8);

	// ================================================================== places, innermost first, the meadow last
	// The boarding house (FBX frame, floor 0.5, ceiling 3.4): the main wing x -7.5 .. 5, z -2.5 .. 2.5 and the ell
	// x -2.5 .. 5, z 2.5 .. 7.5, partitioned with the PolygonGeneric walls: bedroom, bathroom and closet in the west
	// end, the hall from the front door, the landlady's office with the TV (a hatch onto the hall), the kitchen in the ell.
	const BF = 0.5, BC = 3.4, PZ = 0.675, PX = -2.5, OX = 0;
	{
		const [lo, hi] = roomBox(bh, [-4.4, BF, PZ + 0.11], [-2.61, BC, 2.5]);
		place("closet", { name: "Closet", made: "clothes (fabric)", main: "fabric", floorMat: "wood", lo, hi, size: "",
			listen: "1.8 x 1.7 m, full of clothes: hardly any room at all. Clap: it stops dead.",
			mats: { floor: "wood", ceiling: "plaster", walls: "fabric" } });
	}
	{
		const [lo, hi] = roomBox(bh, [-7.5, BF, PZ + 0.11], [-4.64, BC, 2.5]);
		place("bathroom", { name: "Bathroom", made: "tile", main: "tile", floorMat: "tile", lo, hi, size: "",
			listen: "Tile all round: bright, short and ringing. The dripping tap, the extractor fan.",
			mats: { floor: "tile", ceiling: "tile", walls: "tile" } });
	}
	{
		const [lo, hi] = roomBox(bh, [-7.5, BF, -2.5], [PX - 0.11, BC, PZ - 0.11]);
		place("bedroom", { name: "Bedroom", made: "carpet, curtains, a bed", main: "carpet", floorMat: "carpet", lo, hi, size: "",
			listen: "Carpet, curtains, a bed: dead and intimate. The landlady's TV comes through the wall, muffled.",
			mats: { floor: "carpet", ceiling: "plaster", walls: "plaster" } });
	}
	{
		const [lo, hi] = roomBox(bh, [OX + 0.11, BF, -2.5], [5.0, BC, 2.39]);
		place("office", { name: "Landlady's office", made: "plaster, a rug", main: "plaster", floorMat: "wood", lo, hi, size: "",
			listen: "The TV: bright in here; from the hall through the hatch (open it with E) or muffled through the wall.",
			mats: { floor: "wood", ceiling: "plaster", walls: "generic" } });
	}
	{
		const [lo, hi] = roomBox(bh, [PX + 0.11, BF, -2.5], [OX - 0.11, BC, 2.5]);
		place("hall", { name: "Boarding house hall", made: "plaster, floorboards", main: "plaster", floorMat: "wood", lo, hi, size: "", creaky: true,
			listen: "A narrow hall: the TV through the office hatch, the bedroom and the kitchen off it.",
			mats: { floor: "wood", ceiling: "plaster", walls: "plaster" } });
	}
	{
		const [lo, hi] = roomBox(bh, [-2.5, BF, 2.5], [5.0, BC, 7.5]);
		place("kitchen", { name: "Kitchen", made: "plaster, floorboards", main: "plaster", floorMat: "wood", lo, hi, size: "",
			listen: "The boarding house kitchen: the back door to the yard.",
			mats: { floor: "wood", ceiling: "plaster", walls: "generic" } });
	}
	{
		const [lo, hi] = roomBox(diner, [-7.6, 0.5, -3.8], [7.6, 3.3, 3.8]);
		place("diner", { name: "The Diner", made: "panels, glass, tile", main: "plaster", floorMat: "tile", lo, hi, size: "", cyclable: true,
			listen: "The survivors' saloon: the piano, the murmur, glasses. Press M to re-finish the room.",
			mats: { floor: "tile", ceiling: "plaster", walls: "plaster", e: "glass" } });
	}
	{
		const [lo, hi] = roomBox(house, [-3.8, 0.7, -2.5], [3.8, 3.6, 2.5]);
		place("parlour", { name: "House parlour", made: "wood", main: "wood", floorMat: "wood", lo, hi, size: "", creaky: true,
			listen: "A small wooden room: the clock ticking, the kettle. Open the window and the street comes in.",
			mats: { floor: "wood", ceiling: "wood", walls: "wood" } });
	}
	const GH = { lo: [19.5, 0.03, 4.5], hi: [27, 3.0, 12] };
	place("greenhouse", { name: "Greenhouse", made: "glass", main: "glass", floorMat: "tile", ...GH, size: "", show: true,
		listen: "Glass walls and a glass roof: the sprinkler drumming on the glass, bright hard reflections.",
		mats: { floor: "gravel", ceiling: "glass", walls: "glass" } });
	// the bunker: the shaft behind the garage, then the corridor and the common room 9 m down
	const BY = -9;
	const SH = { lo: [25, BY, 22.5], hi: [35, 3.0, 27.5] };
	place("shaft", { name: "Bunker stairs", made: "concrete", main: "concrete", floorMat: "concrete", ...SH, size: "",
		listen: "A 12 m concrete shaft: flutter between the walls, the shaft ringing. Clap at the top, the landing and the bottom.",
		mats: { floor: "concrete", ceiling: "concrete", walls: "concrete" } });
	const LEG_A = { lo: [7.5, BY, 25], hi: [24.85, BY + 3, 27.5] }, LEG_B = { lo: [5, BY, -7.35], hi: [7.5, BY + 3, 27.5] };
	place("corridor", { name: "Bunker corridor", made: "concrete", main: "concrete", floorMat: "concrete", lo: LEG_A.lo, hi: LEG_A.hi, size: "2.5 m wide, 17 + 35 m legs, 3 m high",
		listen: "Bare concrete round a corner: the radio in the common room reaches you round it, from the corner.", custom: true,
		mats: { floor: "concrete", ceiling: "concrete", walls: "concrete" } });
	const BK = { lo: [-2.5, BY, -17.35], hi: [10, BY + 3, -7.5] };
	place("bunker", { name: "Bunker common room", made: "concrete, rugs, bunks", main: "concrete", floorMat: "concrete", ...BK, size: "", cyclable: false,
		listen: "A low concrete room: the radio, the ventilation, a flickering tube.",
		mats: { floor: "concrete", ceiling: "concrete", walls: "concrete" } });
	const WS = { lo: [10, 0, -25], hi: [30, 6, -7.5] };
	place("workshop", { name: "Container workshop", made: "steel on a concrete slab", main: "metal", floorMat: "concrete", ...WS, size: "",
		listen: "Shipping-container steel: metallic and boomy. The generator, the anvil, the welder. Throw a ball.",
		mats: { floor: "concrete", ceiling: "roof", walls: "metal" } });
	{
		const [lo, hi] = roomBox(garage, [-7.9, 0.2, -3.5], [4.6, 5.3, 5.6]);
		place("garage", { name: "Garage", made: "concrete block", main: "concrete", floorMat: "concrete", lo, hi, size: "",
			listen: "A big hard workshop open to the street: the compressor, air tools, the radio's jazz. The bunker is behind it.",
			mats: { floor: "concrete", ceiling: "metal", walls: "concrete" } });
	}
	{
		const [lo, hi] = roomBox(church, [-4.6, 0.3, -12.6], [4.6, 8.3, -0.2]);
		place("church", { name: "Church", made: "plaster, wood, stone", main: "plaster", floorMat: "stone", lo, hi, size: "", creaky: false,
			listen: "The longest reverb in town: the organ, the bell up in the steeple. Shout and listen to it die away.",
			mats: { floor: "stone", ceiling: "wood", walls: "plaster" } });
	}
	const TN = { lo: [-2.5, 0, -128], hi: [2.5, 5.6, -88] };
	place("tunnel", { name: "Road tunnel", made: "concrete", main: "concrete", floorMat: "asphalt", ...TN, size: "5 x 40 x 5.6 m, arched",
		listen: "A concrete tube into the hill: a long dense ring, the car rushing in and out, water dripping through the vault.",
		mats: { floor: "asphalt", ceiling: "concrete", walls: "concrete" }, skip: ["s"] });
	place("square", { name: "Quarry square", made: "gravel, a rock face", main: "stone", floorMat: "gravel", outdoor: true, lo: [-46, 0, -88], hi: [30, 25, -40], size: "open air, one cliff",
		listen: "Clap facing the cliff: one echo comes back from it about 130 ms later. Thunder rolls off the rock." });
	place("street", { name: "Main Street", made: "asphalt, facades", main: "asphalt", floorMat: "asphalt", outdoor: true, lo: [-12, 0, -40], hi: [12, 25, 40], size: "14 m between the facades",
		listen: "Two rows of facades: a clap flutters between them. The car's pass is louder and longer here than in the meadow." });
	place("meadow", { name: "The meadow", made: "grass", main: "grass", floorMat: "grass", outdoor: true, lo: [-300, -20, -300], hi: [300, 60, 300], size: "open air",
		listen: "Open air: almost dry. Birds in the trees, the wind, the car coming up the road, a dog far off." });

	// ================================================================== openings (they cut the proxy walls)
	// diner: batwing doors in the front (3 m), the kitchen's back door
	const dinerFront = diner.L([0, 0, 3.8]);
	{
		const iBat = doors.length;
		door(diner, "diner", null, [-0.75, 3.8], 1.5, 0.35, 1.85, "hinged", { name: "Diner batwing", model: "SM_Bld_Door_07", creaks: 3, autoClose: 2.5, index: iBat, label: "the diner's batwing doors", into: -1, hingeHigh: true });   // each half hinges at its outer jamb
		// the second half hinges on the far side; same index: they move together
		const h2 = opening("Diner batwing", "diner", "e", null, diner.L([0.75, 0, 3.8])[2], 1.5, 0.35, 1.85, "hinged", { model: "SM_Bld_Door_07", creaks: 3, autoClose: 2.5, index: iBat, into: -1 });
		// the batwings leave the doorway's lower and upper part open: one hole, the full 3 m x 2.3 m
		P.diner.holes.e.pop(); P.diner.holes.e.pop();
		P.diner.holes.e.push({ u0: dinerFront[2] - 1.5, u1: dinerFront[2] + 1.5, v0: P.diner.lo[1], v1: P.diner.lo[1] + 2.3 });
		doors.splice(iBat + 1, 1);   // one entry in the door list for the pair
		void h2;
	}
	door(diner, "diner", null, [2.25, -3.8], 1.2, 0, 2.1, "hinged", { name: "Diner back door", model: "SM_Bld_Door_02", label: "the diner's back door" });

	// the boarding house: front door into the hall, the bedroom's side door, the kitchen's back door; inside, the
	// Base kit doorways (each piece's opening is 0.7 .. 1.8 m along it)
	door(bh, "hall", null, [-1.25, -2.5], 1.1, 0, 2.2, "hinged", { name: "Boarding house door", model: "SM_Bld_Door_04", label: "the front door", into: 1 });
	door(bh, "bedroom", null, [-7.5, -1.25], 1.1, 0, 2.2, "hinged", { name: "Bedroom side door", model: "SM_Bld_Door_02", label: "the side door", into: 1 });
	door(bh, "kitchen", null, [1.25, 7.5], 1.1, 0, 2.2, "hinged", { name: "Kitchen door", model: "SM_Bld_Door_03", label: "the back door", into: 1 });
	door(bh, "bedroom", "hall", [PX, -1.25], 1.1, 0, 2.15, "hinged", { name: "Bedroom door", model: "SM_Bld_Door_05", label: "the bedroom door", into: 1 });
	door(bh, "bathroom", "bedroom", [-6.25, PZ], 1.1, 0, 2.15, "hinged", { name: "Bathroom door", model: "SM_Bld_Door_05", label: "the bathroom door", into: 1, props: { Stuck: 1 } });
	door(bh, "closet", "bedroom", [-3.75, PZ], 1.1, 0, 2.15, "hinged", { name: "Closet door", model: "SM_Bld_Door_09", label: "the closet door", into: 1 });
	door(bh, "office", "hall", [OX, 1.25], 1.1, 0, 2.15, "hinged", { name: "Office door", model: "SM_Bld_Door_06", label: "the office door", into: 1 });
	door(bh, "office", "hall", [OX, -1.25], 1.1, 1.0, 2.15, "window", { name: "Office hatch", label: "the office hatch" });
	door(bh, "hall", "kitchen", [-1.25, 2.5], 2.49, 0, BC - BF, "arch");

	// church: the double door in its front
	{
		const i = doors.length;
		door(church, "church", null, [-0.55, -0.2], 1.1, 0, 2.4, "hinged", { name: "Church door", model: "SM_Bld_Door_01", creaks: 1, index: i, label: "the church doors", into: -1 });
		const w = church.L([0.55, 0, -0.2]);
		opening("Church door", "church", "e", null, w[2], 1.1, 0, 2.4, "hinged", { model: "SM_Bld_Door_01", creaks: 1, index: i, hingeHigh: true, into: -1 });
		doors.splice(i + 1, 1);
	}
	// house: the front door and the window beside it (FBX: door at x 0, windows either side)
	door(house, "parlour", null, [0, 2.5], 1.0, 0, 2.1, "hinged", { name: "House door", model: "SM_Bld_Door_06", label: "the front door", into: 1 });
	door(house, "parlour", null, [-2.5, 2.5], 1.0, 1.0, 2.2, "window", { name: "Parlour window", label: "the window" });
	// greenhouse: its door faces the house
	opening("Greenhouse door", "greenhouse", "w", null, 8.25, 1.0, 0, 2.1, "hinged", { model: "SM_Bld_Door_09", label: "the greenhouse door", into: 1 });
	// workshop: a steel door from the street side
	opening("Workshop door", "workshop", "w", null, -15, 1.2, 0, 2.2, "hinged", { model: "SM_Bld_Door_08", creaks: 2, label: "the workshop door", into: 1 });
	// garage: the two bays stay open to the street (arches in the proxies), the back wall has a door to the yard
	{
		const [g0, g1] = [garage.L([-4.7, 0, 5.6]), garage.L([1.5, 0, 5.6])];
		opening("Garage bay", "garage", "w", null, g0[2], 4.4, 0, 3.6, "arch");
		opening("Garage bay", "garage", "w", null, g1[2], 4.4, 0, 3.6, "arch");
	}
	door(garage, "garage", null, [-6.5, -3.5], 1.0, 0, 2.1, "hinged", { name: "Garage back door", model: "SM_Bld_Door_03", label: "the garage's back door" });
	// the bunker: the stair house's door at the top, the steel doors at the bottom and into the common room
	opening("Bunker hatch door", "shaft", "n", null, 26.0, 1.1, 0, 2.2, "hinged", { model: "SM_Bld_Door_08", creaks: 2, label: "the bunker door", into: -1, floor: 0 });
	// at the bottom: the shaft's west wall into leg A (the hole is cut by hand: the shaft's floor is 9 m down)
	P.shaft.holes.w.push({ u0: 25.65, u1: 26.85, v0: BY, v1: BY + 2.2 });
	P.corridor.holes.e.push({ u0: 25.65, u1: 26.85, v0: BY, v1: BY + 2.2 });
	{
		const comp = { type: "Door", Index: doors.length, Creaks: 2, StartOpen: 0, Reach: 80, AutoClose: 0, Middle: sb([24.85, BY, 26.25]).map(r3) };
		const hinge = [24.85 + 0.075, BY, 25.65];
		comp.Hinge = sb(hinge).map(r3); comp.OpenAngle = -95;   // swings into the corridor (-x)
		const e = ent({ name: "Shaft door", mesh: "SM_Bld_Door_08", position: hinge.map(r3), rotation: quatY(-90), scale: [1.13, 0.99, 1], acoustic: "steeldoor",
			body: { type: "kinematic", shape: "box", size: [1.03, 2.22, 0.06], center: [0.515, 1.11, 0] }, components: [comp] });
		doors.push({ name: "Shaft door", index: comp.Index, entity: e.id, middle: [24.85, BY, 26.25], kind: "hinged", label: "the steel door" });
	}
	opening("Common room door", "bunker", "s", null, 6.25, 1.2, 0, 2.2, "hinged", { model: "SM_Bld_Door_08", creaks: 2, label: "the common room door", into: 1 });

	// the shells
	for (const p of [P.closet, P.bathroom, P.bedroom, P.office, P.hall, P.kitchen, P.diner, P.parlour, P.greenhouse, P.shaft, P.bunker, P.workshop, P.garage, P.church, P.tunnel]) shell(p);

	// the L corridor: leg A (east-west) and leg B (north-south), one place
	{
		const p = P.corridor, m = "concrete", y0 = BY, y1 = BY + 3;
		p.boxes.length = 0;
		p.boxes.push([...LEG_A.lo, ...LEG_A.hi], [...LEG_B.lo, ...LEG_B.hi]);
		const T = 0.15;
		proxy("Corridor floor", [5 - T, y0 - 0.3, -7.35], [24.85 + T, y0, 27.5 + T], m, p);
		proxy("Corridor ceiling", [7.5, y1, 25 - T], [24.85 + T, y1 + T, 27.5 + T], m, p);
		proxy("Corridor ceiling", [5 - T, y1, -7.35], [7.5 + T, y1 + T, 27.5 + T], m, p);
		const wl = (a, b) => proxy("Corridor wall", a, b, m, p);
		wl([7.5, y0, 25 - T], [24.85, y1, 25]);                 // leg A north wall
		wl([5 - T, y0, 27.5], [24.85, y1, 27.5 + T]);             // leg A south wall (and leg B's south end)
		wl([7.5, y0, -7.35], [7.5 + T, y1, 25]);                  // leg B east wall
		wl([5 - T, y0, -7.35], [5, y1, 27.5]);                    // leg B west wall
		// the east end of leg A is the shaft's west wall: cut the door hole in a liner of its own
		wl([24.85, y0, 25 - T], [24.85 + T, y1, 25.65]); wl([24.85, y0, 26.85], [24.85 + T, y1, 27.5 + T]); wl([24.85, y0 + 2.2, 25.65], [24.85 + T, y1, 26.85]);
		// leg B's north end opens into the common room (its door is in the room's south wall)
	}

	// ================================================================== the ground, the street, the square
	const G = P.meadow, ST = P.street, SQ = P.square;
	// the ground, with a hole where the bunker shaft goes down
	for (const [a, b] of [[[-700, -700], [700, 22.35]], [[-700, 27.65], [700, 700]], [[-700, 22.35], [24.85, 27.65]], [[35.15, 22.35], [700, 27.65]]])
		{ proxy("Meadow ground", [a[0], -1, a[1]], [b[0], 0, b[1]], "grass", G); ground("Meadow", a[0], a[1], b[0], b[1], 0, "ground_grass", 7); }
	proxy("Town ground", [-14, 0, -40], [14, 0.01, 42], "dirt", ST); ground("Town", -14, -40, 14, 42, 0.01, "ground_dirt", 6);
	ground("Yard", -32, -40, -14, 44, 0.008, "ground_grass", 7); // (the yard behind the garage has a hole where the bunker shaft goes down: the stair house stands over it)
	ground("Yard", 14, -40, 40, 22.35, 0.008, "ground_grass", 7); ground("Yard", 14, 27.65, 40, 44, 0.008, "ground_grass", 7);
	ground("Yard", 14, 22.35, 24.85, 27.65, 0.008, "ground_grass", 7); ground("Yard", 35.15, 22.35, 40, 27.65, 0.008, "ground_grass", 7);
	proxy("Road", [-5, 0, -128], [5, 0.02, 160], "asphalt", ST, { show: !MODELS.SM_Env_Road_01, shadows: false });
	proxy("Sidewalk", [-8, 0, -40], [-5, 0.15, 40], "concrete", ST, { show: !MODELS.SM_Env_Sidewalk_Straight_01, shadows: false });
	proxy("Sidewalk", [5, 0, -40], [8, 0.15, 40], "concrete", ST, { show: !MODELS.SM_Env_Sidewalk_Straight_01, shadows: false });
	proxy("Quarry gravel", [-46, 0, -88], [30, 0.03, -40], "gravel", SQ); ground("Quarry", -50, -95, 34, -40, 0.03, "ground_quarry", 6);
	// road pieces: 5 x 5 m, pivot at a corner (+x, -z)
	for (let z = 160; z > -128; z -= 5) for (const x of [-5, 0]) piece("Road", "SM_Env_Road_01", [x, 0.021, z], 0);
	for (let z = 40; z > -40; z -= 5) {
		piece("Sidewalk", "SM_Env_Sidewalk_Straight_01", [5, 0.15, z], 0, { scale: [0.6, 1, 1] });
		piece("Sidewalk", "SM_Env_Sidewalk_Straight_01", [-5, 0.15, z - 5], 180, { scale: [0.6, 1, 1] });
	}

	// the quarry: a rock face on the west (the echo wall), the hill on the north with the tunnel in it
	proxy("Quarry cliff", [-49, -1, -92], [-46, 16, -36], "stone", SQ);
	proxy("Hill face", [-49, -1, -91], [-2.65, 18, -88], "stone", SQ);
	proxy("Hill face", [2.65, -1, -91], [40, 18, -88], "stone", SQ);
	proxy("Hill face", [-2.65, 5.75, -91], [2.65, 18, -88], "stone", SQ);
	// the rock: cliff pieces of every kind, turned and sized so no two neighbours repeat
	const CLIFFS = ["SM_Gen_Env_Cliff_04", "SM_Gen_Env_Cliff_01", "SM_Gen_Env_Cliff_03", "SM_Gen_Env_Cliff_02"];
	const jit = i => ((i * 7919) % 97) / 97;                 // a fixed pseudo-random 0..1
	let ci = 0;
	for (let z = -36; z > -98; z -= 9.5, ci++) piece("Quarry cliff", CLIFFS[ci % 4], [-50 - jit(ci) * 2.5, -1.2, z], 90 + (jit(ci + 3) - 0.5) * 40, { scale: 1.1 + jit(ci + 5) * 0.4 });
	for (let x = -44; x < 46; x += 9.5, ci++) {
		if (Math.abs(x) < 7) continue;                         // the portal
		piece("Hill", CLIFFS[ci % 4], [x, -1.2, -93 - jit(ci) * 3], (jit(ci + 3) - 0.5) * 50 + (ci % 2) * 180, { scale: 1.15 + jit(ci + 5) * 0.45 });
	}
	for (let x = -40; x < 46; x += 13, ci++) piece("Hill", CLIFFS[(ci + 1) % 4], [x + jit(ci) * 4, 8, -101 - jit(ci + 1) * 4], jit(ci + 2) * 360, { scale: 1.3 + jit(ci + 4) * 0.4 });
	// the tunnel's concrete portal: a headwall round the arch, rock above
	for (const [x0, y] of [[-12.5, 0], [-12.5, 3], [2.5, 0], [2.5, 3], [-12.5, 6], [-7.5, 6], [-2.5, 6], [2.5, 6], [7.5, 6]]) piece("Portal", "SM_Bld_Bunker_Wall_Concrete_x2_01", [x0, y, -88.12], 0);
	piece("Hill over the tunnel", "SM_Gen_Env_Cliff_04", [0, 8.5, -95], 180, { scale: 1.2 });
	piece("Hill", "SM_Gen_Env_Mountain_01", [0, -2, -170], 0);
	piece("Hill", "SM_Gen_Env_Mountain_02", [-110, -2, -110], 0);
	// the tunnel: arched concrete (two curved pieces a segment), the far end fallen in
	for (let z = -88; z > -128; z -= 2.5) {
		piece("Tunnel", "SM_Bld_Bunker_Wall_Concrete_x1_01", [2.62, 0, z - 2.5], -90);
		piece("Tunnel", "SM_Bld_Bunker_Wall_Concrete_x1_01", [-2.62, 0, z], 90);
		piece("Tunnel", "SM_Bld_Bunker_Wall_Curved_Concrete_01", [2.5, 2.9, z - 2.5], -90);
		piece("Tunnel", "SM_Bld_Bunker_Wall_Curved_Concrete_01", [-2.5, 2.9, z], 90);
	}
	proxy("Tunnel rockfall", [-2.5, 0, -129], [2.5, 5.6, -128], "stone", P.tunnel);
	for (const [x, z, m, s, y] of [[-1, -126.5, "SM_Gen_Env_Rock_06", 1.0, 0], [1.2, -126, "SM_Gen_Env_Rock_05", 0.9, 0], [0, -127.2, "SM_Gen_Env_Rock_07", 1.0, 1]]) piece("Rockfall", m, [x, y, z], x * 40, { scale: s });

	// ================================================================== the bunker, built from the bunker kit
	// walls: x2 pieces (5 m) along a run, pivot at the start, centred on the line; inner face on the room's side
	// a run of kit walls (5 m pieces, the last one scaled to fit), pivot at the start, centred 0.12 m outside the face;
	// door: [distance from the start to the doorway's middle, width, height]: two runs and a lintel over the doorway
	const kitWall = (modelName, from, to, y, inside, door) => {
		const dx = to[0] - from[0], dz = to[1] - from[1], len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
		const yaw = Math.atan2(-uz, ux) * 180 / Math.PI;    // local +x along the run
		const nx = -uz * inside, nz = ux * inside;
		const at = s => [from[0] + ux * s - nx * 0.12, y, from[1] + uz * s - nz * 0.12];
		const run = (s0, s1, yy = 0, sy = 1) => {
			for (let s = s0; s < s1 - 0.01; s += 5) {
				const w = Math.min(5, s1 - s), x1 = w <= 2.51, mm = x1 ? modelName.replace("_x2_", "_x1_") : modelName;
				const p = at(s); p[1] += yy;
				piece("Bunker wall", mm, p, yaw, { scale: [r3(w / (x1 ? 2.5 : 5)), sy, 1] });
			}
		};
		if (!door) return run(0, len);
		const [m, w, h] = door;
		run(0, m - w / 2); run(m + w / 2, len); run(m - w / 2, m + w / 2, h, r3((3 - h) / 3));
	};
	// the shaft (10.5 x 5 x 12.5 m): four rows of walls
	for (let y = BY; y < 2.9; y += 3) {
		kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [25, 22.5], [35, 22.5], y, 1, y === 0 ? [1.0, 1.2, 2.2] : null);
		kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [35, 27.5], [25, 27.5], y, 1);
		kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [25, 27.5], [25, 22.5], y, 1, y === BY ? [1.25, 1.2, 2.2] : null);
		kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [35, 22.5], [35, 27.5], y, 1);
	}
	// the flights: the double (6 m down) along the north side eastwards, the single (3 m) along the south side back west
	piece("Stairs", "SM_Bld_Bunker_Stairs_Double_01", [26.5, 0, 25.35], 180);
	piece("Stairs", "SM_Bld_Bunker_Stairs_Single_01", [34, -6, 24.85], 0);
	{
		const p = P.shaft;
		proxy("Top landing", [25, -0.3, 22.5], [26.5, 0, 25.35], "concrete", p);
		proxy("Landing", [34, -6.3, 22.5], [35, -6, 27.5], "concrete", p);
		const ramp = (name, a, b, w0, w1) => {   // a sloped slab from a (x, y) to b (x, y) between z w0..w1
			const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
			const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.15, (w0 + w1) / 2];
			const t = ang / 2;
			proxy(name, [c[0] - len / 2, c[1] - 0.15, c[2] - (w1 - w0) / 2], [c[0] + len / 2, c[1] + 0.15, c[2] + (w1 - w0) / 2], "concrete", p,
				{ rotation: [0, 0, r3(Math.sin(t)), r3(Math.cos(t))] });
		};
		ramp("Flight", [26.5, 0], [34, -6], 22.5, 25.35);
		ramp("Flight", [34, -6], [29, -9], 24.85, 27.5);
		proxy("Rail", [25, -6, 25.35], [34, 1.0, 25.5], "metal", p, { shadows: false });   // keeps the walker on the upper flight
	}
	// leg A, leg B and the common room
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [7.5, 25], [25, 25], BY, 1);
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [25, 27.5], [5, 27.5], BY, 1);
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [7.5, -7.5], [7.5, 25], BY, -1);
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [5, 27.5], [5, -7.5], BY, -1);
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [-2.5, -7.5], [10, -7.5], BY, -1, [8.75, 1.2, 2.2]);
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [10, -7.5], [10, -17.5], BY, -1);
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [10, -17.5], [-2.5, -17.5], BY, -1);
	kitWall("SM_Bld_Bunker_Wall_Concrete_x2_01", [-2.5, -17.5], [-2.5, -7.5], BY, -1);
	for (let x = 5; x < 25; x += 2.5) for (const z of x < 7.5 ? [] : [25]) { piece("Ceiling", "SM_Bld_Bunker_Ceiling_Concrete_01", [x, BY + 3.25, z], 0); piece("Floor", "SM_Bld_Bunker_Concrete_Floor_01", [x, BY - 0.25, z], 0); }
	for (let z = -7.5; z < 27.5; z += 2.5) { piece("Ceiling", "SM_Bld_Bunker_Ceiling_Concrete_01", [5, BY + 3.25, z], 0); piece("Floor", "SM_Bld_Bunker_Concrete_Floor_01", [5, BY - 0.25, z], 0); }
	for (let x = -2.5; x < 10; x += 2.5) for (let z = -17.5; z < -7.5; z += 2.5) {
		piece("Ceiling", "SM_Bld_Bunker_Ceiling_Concrete_01", [x, BY + 3.25, z], 0);
		piece("Concrete floor", "SM_Bld_Bunker_Concrete_Floor_01", [x, BY - 0.25, z], 0);
	}
	for (let x = 25; x < 34.9; x += 2.5) for (let z = 22.5; z < 27.5; z += 2.5) {
		piece("Shaft floor", "SM_Bld_Bunker_Concrete_Floor_01", [x, BY - 0.25, z], 0);
		piece("Shaft roof", "SM_Bld_Bunker_Ceiling_Concrete_01", [x, 3.25, z], 0);
	}
	// the stair house above the ground: a concrete hut over the shaft (its walls are the shaft's top row)

	// ================================================================== the container workshop (20 x 17.5 x 6 m)
	for (const y of [0, 3]) {
		kitWall("SM_Bld_Bunker_Wall_Container_x2_01", [10, -25], [30, -25], y, 1);
		kitWall("SM_Bld_Bunker_Wall_Container_x2_01", [30, -7.5], [10, -7.5], y, 1);
		kitWall("SM_Bld_Bunker_Wall_Container_x2_01", [30, -25], [30, -7.5], y, 1);
		if (y === 3) kitWall("SM_Bld_Bunker_Wall_Container_x2_01", [10, -7.5], [10, -25], y, 1);
	}
	// the street wall: containers either side of the door
	kitWall("SM_Bld_Bunker_Wall_Container_x2_01", [10, -7.5], [10, -25], 0, 1, [7.5, 1.2, 2.2]);
	for (let x = 10; x < 30; x += 2.5) for (let z = -25; z < -7.5; z += 2.5) piece("Roof", "SM_Bld_Bunker_Ceiling_Corrugated_01", [x, 6.25, z], 0);
	for (let x = 10; x < 30; x += 2.5) for (let z = -25; z < -7.5; z += 2.5) piece("Concrete floor", "SM_Bld_Bunker_Concrete_Floor_01", [x, -0.22, z], 0);

	// ================================================================== the greenhouse: posts, a low brick base, glass (its proxies are drawn)
	for (let x = 19.5; x <= 27.01; x += 2.5) for (const z of [4.5, 12]) piece("Greenhouse post", "SM_Bld_Base_Pillar_01", [x, 0, z], 0, { scale: [0.5, 1, 0.5] });
	for (let z = 7; z <= 9.51; z += 2.5) for (const x of [19.5, 27]) piece("Greenhouse post", "SM_Bld_Base_Pillar_01", [x, 0, z], 0, { scale: [0.5, 1, 0.5] });
	for (let x = 19.5; x < 27; x += 2.5) { piece("Greenhouse base", "SM_Bld_Base_Wall_Half_01", [x, 0, 4.5], 0, { scale: [1, 0.35, 0.8] }); piece("Greenhouse base", "SM_Bld_Base_Wall_Half_01", [x, 0, 12], 0, { scale: [1, 0.35, 0.8] }); }
	for (let z = 4.5; z < 12; z += 2.5) {
		piece("Greenhouse base", "SM_Bld_Base_Wall_Half_01", [27, 0, z], -90, { scale: [1, 0.35, 0.8] });
		if (z !== 7) piece("Greenhouse base", "SM_Bld_Base_Wall_Half_01", [19.5, 0, z], -90, { scale: [1, 0.35, 0.8] });
	}

	// ================================================================== the boarding house's partitions (PolygonGeneric walls)
	{
		const sy = (BC - BF) / 3.01;
		const alongZ = (m, x, z0, len = 2.5) => piece("Partition", m, bh.L([x, BF, z0]), bh.yaw - 90, { scale: [len / 2.5, sy, 1] });   // a piece along FBX +z
		const alongX = (m, z, x0, len = 2.5) => piece("Partition", m, bh.L([x0, BF, z]), bh.yaw, { scale: [len / 2.5, sy, 1] });      // along FBX +x
		alongZ("SM_Bld_Base_Wall_Door_01", PX, -2.5); alongZ("SM_Bld_Base_Wall_01", PX, 0);                   // bedroom / closet | hall
		alongX("SM_Bld_Base_Wall_Door_01", PZ, -7.5); alongX("SM_Bld_Base_Wall_Door_01", PZ, -5.0);           // bedroom | bathroom, closet
		alongZ("SM_Bld_Base_Wall_01", -4.52, PZ, 2.5 - PZ);                                                   // bathroom | closet
		alongZ("SM_Bld_Base_Wall_Door_01", OX, -2.5); alongZ("SM_Bld_Base_Wall_Door_01", OX, 0);              // hall | office: the hatch, the door
		alongX("SM_Bld_Base_Wall_01", 2.5, 0); alongX("SM_Bld_Base_Wall_01", 2.5, 2.5);                       // office | kitchen
		// the hatch's counter fills its doorway up to 1 m
		proxy("Hatch counter", bh.L([OX - 0.2, BF, -1.8]), bh.L([OX + 0.2, BF + 1.0, -0.7]), "wood", P.hall, { show: true });
	}

	// ================================================================== props (drawn; bodies only where they matter)
	const F = (b, x, z, y = 0) => b.L([x, y, z]);
	const yawB = (b, d) => b.yaw + d;
	// furniture that matters to sound is a box of its material, not its mesh (fewer triangles): the piece is drawn,
	// its bounds (turned with it, 90-degree steps) are the acoustic surface
	const furnish = (name, m, at, yaw, acoustic, pl, opts = {}) => {
		const e = piece(name, m, at, yaw, { ...opts, acoustic: "none" }); const md = MODELS[m];
		if (!e || !md) return e;
		const b = bounds(md), sc = opts.scale || 1, cs = [[b.lo[0], b.lo[2]], [b.hi[0], b.hi[2]]].map(([x, z]) => rot(yaw, x * sc, z * sc));
		proxy(name, [at[0] + Math.min(cs[0][0], cs[1][0]), at[1] + b.lo[1] * sc, at[2] + Math.min(cs[0][1], cs[1][1])],
			[at[0] + Math.max(cs[0][0], cs[1][0]), at[1] + b.hi[1] * sc, at[2] + Math.max(cs[0][1], cs[1][1])], acoustic, pl, { body: false });
		return e;
	};
	// the diner: the piano against the north wall, booths along the windows, the counter is the model's
	const piano = F(diner, -6.6, -2.8, 0.5);
	piece("Piano", "SM_Prop_Piano_01", piano, yawB(diner, 0), { body: { type: "static", shape: "box", size: [2, 1.5, 1], center: [0, 0.75, 0] }, acoustic: "none" });
	for (const x of [-5.5, -3.0, 3.5, 6.0]) {
		furnish("Booth", "SM_Bld_Diner_Booth_Seat_01", F(diner, x - 0.9, 2.8, 0.5), yawB(diner, 90), "fabric", P.diner);
		furnish("Booth", "SM_Bld_Diner_Booth_Seat_01", F(diner, x + 0.9, 2.8, 0.5), yawB(diner, -90), "fabric", P.diner);
		piece("Table", "SM_Bld_Diner_Table_01", F(diner, x, 2.8, 0.5), yawB(diner, 0));
	}
	for (const x of [-4, -2.8, -1.6, 2.2, 3.4]) piece("Stool", "SM_Bld_Diner_Stool_01", F(diner, x, -0.6, 0.5), 0);
	const dinerLight = [light(F(diner, -4, 0, 3.0), WARM, 1.5, 8), light(F(diner, 4, 0, 3.0), WARM, 1.5, 8)];
	piece("Diner sign", "SM_Prop_Sign_Diner_01", F(diner, 4.5, 4.6, 4.5), diner.yaw);
	light(F(diner, 4.5, 6.2, 4.4), [1, 0.22, 0.18], 3.0, 10);   // the neon spills red on the sidewalk and the facade
	// the boarding house: the bed, dresser, rug, curtains; the bath, sink, toilet; clothes; the office's desk and TV
	piece("Bed", "SM_Prop_Bedframe_01", F(bh, -6.4, -1.0, BF), yawB(bh, 90), { body: { type: "static", shape: "box", size: [1.06, 0.6, 2.0], center: [0, 0.3, 0] }, acoustic: "none" });
	furnish("Mattress", "SM_Prop_BedMatress_01", F(bh, -6.4, -1.0, BF + 0.35), yawB(bh, 90), "fabric", P.bedroom);
	piece("Dresser", "SM_Prop_Dresser_01", F(bh, -3.3, 0.25, BF), yawB(bh, 180));
	piece("Rug", "SM_Prop_Rug_03", F(bh, -5, -1, BF + 0.01), yawB(bh, 0));
	piece("Curtain", "SM_Prop_Window_Curtain_01", F(bh, -4.0, -2.4, BF + 0.9), yawB(bh, 0));
	piece("Bathtub", "SM_Prop_Bathtub_01", F(bh, -6.4, 2.0, BF), yawB(bh, 90));
	// what keeps a real bathroom from ringing for seconds: the shower curtain, towels, a mat (bare tile alone rings ~3 s)
	proxy("Shower curtain", F(bh, -7.45, 1.45, BF + 0.4), F(bh, -5.4, 1.5, BF + 2.2), "curtain", P.bathroom, { show: true, body: false });
	proxy("Towels", F(bh, -4.7, 1.0, BF + 0.9), F(bh, -4.65, 2.0, BF + 1.6), "fabric", P.bathroom, { show: true, body: false });
	proxy("Bath mat", F(bh, -6.0, 0.9, BF), F(bh, -5.2, 1.4, BF + 0.02), "fabric", P.bathroom, { show: true, body: false });
	// the hall's runner, the office curtains
	proxy("Hall runner", F(bh, -2.1, -2.2, BF), F(bh, -0.4, 2.4, BF + 0.015), "carpet", P.hall, { show: true, body: false });
	const sink = F(bh, -5.0, 1.4, BF);
	piece("Sink", "SM_Prop_BathroomSink_02", sink, yawB(bh, -90));
	piece("Toilet", "SM_Prop_Toilet_01", F(bh, -5.1, 2.15, BF), yawB(bh, -90));
	proxy("Clothes", F(bh, -4.35, 2.05, BF + 0.4), F(bh, -2.65, 2.45, BF + 1.9), "fabric", P.closet, { show: true, body: false });
	proxy("Clothes", F(bh, -2.95, 0.85, BF + 0.4), F(bh, -2.65, 2.0, BF + 1.9), "fabric", P.closet, { show: true, body: false });
	piece("Desk", "SM_Prop_Desk_01", F(bh, 2.6, 1.7, BF), yawB(bh, 180));
	const tv = F(bh, 3.4, 1.9, BF + 0.8);
	piece("TV", "SM_Prop_Television_Flat_01", tv, yawB(bh, 180));
	piece("Chair", "SM_Prop_Chair_Metal_01", F(bh, 2.6, 0.6, BF + 0.57), yawB(bh, 0));
	piece("Shelf", "SM_Prop_Shelf_01_Combined", F(bh, 4.6, -1.5, BF), yawB(bh, -90));
	piece("Rug", "SM_Prop_Rug_01", F(bh, 2.5, -0.5, BF + 0.01), yawB(bh, 0));
	piece("Fridge", "SM_Prop_Kitchen_Fridge_01", F(bh, 4.4, 6.9, BF), yawB(bh, 180));
	piece("Cabinet", "SM_Prop_KitchenCabinet_01", F(bh, 3.0, 7.0, BF), yawB(bh, 180));
	piece("Table", "SM_Prop_Table_01", F(bh, 1.0, 5.0, BF), yawB(bh, 0));
	light(F(bh, -5, -1, 3.1), WARM, 0.7, 6); light(F(bh, -6, 1.6, 3.1), COOL, 0.6, 4); light(F(bh, -3.5, 1.6, 3.0), WARM, 0.24, 3);
	light(F(bh, 2.5, 0, 3.1), WARM, 0.7, 6); light(F(bh, -1.25, 0, 3.1), WARM, 0.6, 5); light(F(bh, 1.2, 5, 3.1), WARM, 0.7, 6);
	piece("Hotel sign", "SM_Prop_Sign_Hotel_01", [-6.5, 0, 13.5], 90);
	light([-5.6, 2.6, 13.5], [0.25, 0.75, 1], 1.8, 7);
	// steps up to the raised floors (the walker steps 0.45 m)
	for (const [b, x, z, h, out] of [[bh, -1.25, -2.5, BF, [0, -1]], [bh, -7.5, -1.25, BF, [-1, 0]], [bh, 1.25, 7.5, BF, [0, 1]], [diner, 0, 3.8, 0.5, [0, 1]], [diner, 2.25, -3.8, 0.5, [0, -1]],
		[house, 0, 2.5, 0.7, [0, 1]], [church, 0, -0.2, 0.3, [0, 1]]]) {
		for (let k = 1; k <= 2; k++) {
			const d = 0.45 * k + 0.2, a = F(b, x + out[0] * (d - 0.45) - (out[0] ? 0 : 0.8), z + out[1] * (d - 0.45) - (out[1] ? 0 : 0.8), 0), c = F(b, x + out[0] * d + (out[0] ? 0 : 0.8), z + out[1] * d + (out[1] ? 0 : 0.8), h * (3 - k) / 3);
			proxy("Step", a, c, "concrete", P.street, { show: false });
		}
	}
	// the church: pews in two rows, the cross at the altar end
	for (let z = -10.5; z <= -2.5; z += 1.6) for (const x of [-2.4, 2.4]) piece("Pew", "SM_Prop_Church_Pew_01", F(church, x, z, 0.3), yawB(church, 0), { acoustic: "none",
		body: { type: "static", shape: "box", size: [3.1, 0.5, 0.48], center: [0, 0.25, 0] } });
	piece("Cross", "SM_Prop_Cross_01", F(church, 0, -12.38, 2.6), yawB(church, 0), { scale: 2.5 });
	// the church as the survivors keep it: the fallen side wall boarded up with PolygonGeneric walls (a window in it),
	// the roof hole covered with corrugated iron and a tarp (church FBX frame: the hole is the +x slope over
	// z -13.6 .. -6.9, the wall gap x 4.7, z -12.9 .. -7.4 above 1.8 m; the roof runs from the ridge, x 0 y 8.1, to the
	// eaves, x 5.5 y 4.4: 34 degrees)
	{
		const along = (m, z0, y, len, sy) => piece("Boarded wall", m, church.L([4.85, y, z0]), church.yaw - 90, { scale: [r3(len / 2.5), sy, 1] });
		along("SM_Bld_Base_Wall_01", -14.1, 0.3, 2.5, 1); along("SM_Bld_Base_Wall_Window_01", -11.6, 0.3, 2.5, 1); along("SM_Bld_Base_Wall_01", -9.1, 0.3, 1.8, 1);
		along("SM_Bld_Base_Wall_Half_01", -14.1, 3.3, 2.5, 0.75); along("SM_Bld_Base_Wall_Half_01", -11.6, 3.3, 2.5, 0.75); along("SM_Bld_Base_Wall_Half_01", -9.1, 3.3, 1.8, 0.75);
		// corrugated iron: three rows down the +x slope from just over the ridge, one row down the -x slope
		const tan = Math.tan(34 * Math.PI / 180), cos = Math.cos(34 * Math.PI / 180), sin = Math.sin(34 * Math.PI / 180);
		const roll = d => { const t = d * Math.PI / 360; return [0, 0, Math.sin(t), Math.cos(t)]; };
		const qN = qmul(quatY(church.yaw), roll(-34)).map(r3), qS = qmul(quatY(church.yaw + 180), roll(-34)).map(r3);
		for (let row = 0; row < 3; row++) for (let k = 0; k < 4; k++) {
			const x = -0.3 + row * 2.75 * cos, y = 8.25 - Math.max(0, x) * tan - (x < 0 ? 0 : 0) + 0.12;
			const e = piece("Roof patch", "SM_Bld_Bunker_Ceiling_Corrugated_01", church.L([x, y - row * 0 , -14.4 + k * 2.5]), 0, { scale: [1.1, 1, 1] });
			if (e) e.rotation = qN;
		}
		for (let k = 0; k < 4; k++) {
			const e = piece("Roof patch", "SM_Bld_Bunker_Ceiling_Corrugated_01", church.L([0.3, 8.37, -14.4 + (k + 1) * 2.5]), 0, { scale: [1.1, 1, 1] });
			if (e) e.rotation = qS;
		}
		// the west gable's broken north half: walls along church +x just outside the end wall (z -12.95)
		const gable = (m, x0, y, len, sy) => piece("Boarded gable", m, church.L([x0, y, -12.95]), church.yaw, { scale: [r3(len / (m.includes("Half_02") ? 1.25 : 2.5)), sy, 1] });
		gable("SM_Bld_Base_Wall_01", 0, 0.3, 2.4, 1); gable("SM_Bld_Base_Wall_01", 2.4, 0.3, 2.4, 1);
		gable("SM_Bld_Base_Wall_01", 0, 3.3, 2.4, 1); gable("SM_Bld_Base_Wall_01", 2.4, 3.3, 2.4, 0.4);
		gable("SM_Bld_Base_Wall_Half_02", 0, 6.3, 1.4, 0.6);
		gable("SM_Bld_Base_Wall_Half_02", -1.6, 6.3, 1.6, 0.62); gable("SM_Bld_Base_Wall_01", -1.6, 3.3, 1.6, 1);
		const q = qN;
		void q;   // (a tarp hung inside the nave: left out, the iron alone reads as the repair)
		// the nave lined from the inside with the PolygonGeneric kit, so it reads intact from the pews: a pitched plaster
		// ceiling 0.6 m under the roof on both slopes over the whole nave, and a full back wall behind the altar (a window in
		// the middle, stepped up under the ceiling so nothing pokes out through the roof). Church FBX frame: nave
		// x -4.6 .. 4.6, z -12.6 .. -0.2, floor 0.3; roof outer surface y = 8.1 - 0.675 |x|.
		const liner = x => 8.1 - 0.675 * Math.abs(x) - 0.6;
		const tileX = 4.65 / cos / 3 / 2.5;                     // three tiles down each slope, scaled to reach the wall
		for (let k = 0; k < 5; k++) for (let row = 0; row < 3; row++) {
			const d = row * 2.5 * tileX * cos;                  // horizontal distance from the ridge
			const zN = -12.65 + k * 2.5;
			const n = piece("Nave ceiling", "SM_Bld_Base_Ceiling_01", church.L([d, liner(d), zN]), 0, { scale: [r3(tileX), 1, 1] });
			if (n) n.rotation = qN;
			const sth = piece("Nave ceiling", "SM_Bld_Base_Ceiling_01", church.L([-d, liner(d), zN + 2.5]), 0, { scale: [r3(tileX), 1, 1] });
			if (sth) sth.rotation = qS;
		}
		const back = (m, x0, w, y, h) => piece("Nave back wall", m, church.L([x0, y, -12.55]), church.yaw, { scale: [r3(w / 2.5), r3(h / 3.01), 1] });
		back("SM_Bld_Base_Wall_01", -4.6, 3.35, 0.3, 3.0); back("SM_Bld_Base_Wall_Window_01", -1.25, 2.5, 0.3, 3.0); back("SM_Bld_Base_Wall_01", 1.25, 3.35, 0.3, 3.0);
		for (let i = 0; i < 6; i++) {
			const a = i * 0.8, b = Math.min(4.6, a + 0.8), top = 8.1 - 0.675 * b - 0.03;
			if (top <= 3.3) continue;
			back("SM_Bld_Base_Wall_01", a, b - a, 3.3, top - 3.3);
			back("SM_Bld_Base_Wall_01", -b, b - a, 3.3, top - 3.3);
		}
		// the altar: a table with two lamps and the cross on the wall, warm light on it and through the side windows
		furnish("Altar", "SM_Prop_Table_01", church.L([0, 0.3, -11.7]), church.yaw, "wood", P.church);
		for (const x of [-0.4, 0.4]) piece("Altar lamp", "SM_Prop_Lamp_01", church.L([x, 1.03, -11.75]), church.yaw);
		light(church.L([0, 1.9, -11.3]), [1, 0.72, 0.42], 1.8, 7);
		for (const z of [-9, -4.5]) for (const x of [-4.2, 4.2]) light(church.L([x, 2.4, z]), [0.82, 0.9, 1], 0.45, 5);   // daylight through the windows: cool
	}
	const organAt = F(church, 0, -11.8, 3.5), bellAt = F(church, 0, -0.5, 14.5);
	for (const z of [-10, -6, -2]) light(F(church, 0, z, 6.5), WARM, 0.7, 12);   // graphics: softer, the gable read washed out
	// the house: the couch, the chair, the clock and the kettle (the stove is a cabinet), a rug
	furnish("Couch", "SM_Prop_Couch_01", F(house, -2.2, -1.6, 0.7), yawB(house, 0), "fabric", P.parlour);
	piece("Chair", "SM_Prop_Chair_Soft_01", F(house, 1.2, -1.4, 0.7), yawB(house, 20));
	piece("Rug", "SM_Prop_Rug_01", F(house, -0.6, -0.3, 0.71), yawB(house, 0));
	piece("Cabinet", "SM_Prop_KitchenCabinet_01", F(house, 3.3, -1.8, 0.7), yawB(house, -90));
	piece("Fridge", "SM_Prop_Kitchen_Fridge_01", F(house, 3.3, -0.6, 0.7), yawB(house, -90));
	const clockAt = F(house, -1, -2.4, 2.4), kettleAt = F(house, 3.3, -1.8, 1.65);
	piece("Clock", "SM_Gen_Prop_Clock_01", F(house, -1, -2.45, 2.1), yawB(house, 0));
	light(F(house, 0, 0, 3.2), WARM, 0.9, 7);
	// the greenhouse: tables of pots (crates)
	for (const [x, z] of [[21, 6], [21, 10.5], [25.5, 6], [25.5, 10.5]]) piece("Planting table", "SM_Prop_Table_01", [x, 0, z], 0);
	light([23.25, 2.6, 8.25], COOL, 0.5, 8);
	// the workshop: the generator, workbenches, the anvil (toolbox on a crate), barrels, tyres
	const genAt = [24, 0, -20];
	piece("Generator", "SM_Prop_Generator_01", genAt, 30, { scale: 1.6 });
	piece("Workbench", "SM_Prop_Workbench_01", [25, 0, -8.6], 180);
	piece("Workbench", "SM_Prop_Workbench_01", [12, 0, -24], 0);
	piece("Anvil block", "SM_Prop_Crate_02", [12.5, 0, -12], 0);
	piece("Toolbox", "SM_Prop_ToolBox_01", [12.5, 0.9, -12], 0);
	for (const [x, z] of [[28.5, -24], [27.6, -23.6], [28.6, -22.8]]) piece("Barrel", "SM_Prop_Barrel_01", [x, 0, z], 0);
	piece("Tyres", "SM_Prop_Tire_Pile_01", [28, 0, -12], 0);
	// a working workshop: benches with tool boards along the north wall, shelving on the east, a stripped car on blocks in
	// the middle, the welding corner by the door with the anvil and the vice, oil drums, pallets of parts, lamps hung low
	for (const x of [13, 15.4, 17.8, 20.2]) piece("Workbench", "SM_Prop_Workbench_01", [x, 0, -24.4], 0);
	piece("Vice", "SM_Prop_Vice_01", [13.4, 0.92, -24.3], 20); piece("Drill", "SM_Prop_Drill_01", [15.6, 0.92, -24.2], 70); piece("Toolbox", "SM_Prop_ToolBox_01", [18.1, 0.92, -24.3], 0);
	for (const z of [-22.6, -21.4, -20.2, -19.0, -17.8]) piece("Shelving", "SM_Prop_Shelf_01_Combined", [29.45, 0, z], -90);
	for (let i = 0; i < 4; i++) piece("Blocks", "SM_Prop_Pallet_01", [17 + (i % 2) * 1.6 - 0.8, 0, -15 + Math.floor(i / 2) * 2.4 - 1.2], 0, { scale: [0.5, 1, 0.5] });
	piece("Car on blocks", "SM_Prop_Car_Wrecked_Rusted_01", [17, 0.42, -15], 90);
	piece("Tyres", "SM_Prop_Tire_Pile_01", [20.3, 0, -13.2], 40);
	piece("Anvil", "SM_Prop_Anvil_01", [12.5, 0.92, -12], 15);
	piece("Vice", "SM_Prop_Vice_01", [25.4, 0.92, -8.7], 180);
	piece("Welding bench", "SM_Prop_Workbench_01", [27.5, 0, -8.6], 180);
	for (const [x, z] of [[11, -9.2], [11.7, -9.0], [11.3, -8.4], [28.8, -14.5], [28.9, -13.7]]) piece("Oil drum", "SM_Prop_Barrel_01", [x, 0, z], x * 30);
	for (const [x, z, m, y] of [[11.4, -19.5, "SM_Prop_Pallet_01", 0], [11.4, -19.5, "SM_Prop_Crate_01", 0.15], [11.5, -19.4, "SM_Prop_Crate_02", 1.15], [11.4, -17.2, "SM_Prop_Pallet_01", 0], [11.4, -17.2, "SM_Prop_Crate_02", 0.15]])
		piece("Parts", m, [x, y, z], x * 7);
	for (const [x, z] of [[14.2, -22.6], [19, -22.6], [17, -15], [26, -10.5]]) { piece("Hanging lamp", "SM_Prop_Light_Industrial_Ceiling_01", [x, 3.9, z], 0); light([x, 3.4, z], WARM, 1.2, 7); }
	const wsLights = [[15, -12], [25, -12], [15, -21], [25, -21]].map(([x, z]) => { piece("Lamp", "SM_Prop_Light_Industrial_Ceiling_01", [x, 5.9, z], 0); return light([x, 5.2, z], COOL, 1.0, 12); });
	// the garage: workbench, tyres, the radio on the back bench, the compressor
	piece("Workbench", "SM_Prop_Workbench_01", F(garage, -2, -3.1, 0.2), yawB(garage, 0));
	piece("Tyres", "SM_Prop_Tire_Pile_01", F(garage, -7, -2.5, 0.2), 0);
	piece("Car on the lift", "SM_Veh_Muscle_01", F(garage, -4.7, 1, 0.2), yawB(garage, 0));
	const gRadio = F(garage, -2.6, -3.2, 1.15), gComp = F(garage, 3.8, -2.8, 0.2);
	piece("Radio", "SM_Prop_Radio_01", gRadio, yawB(garage, 0));
	piece("Compressor", "SM_Prop_Generator_01", gComp, yawB(garage, 0), { scale: 1.3 });
	light(F(garage, -4.7, 1, 4.6), COOL, 0.9, 12); light(F(garage, 1.5, 1, 4.6), COOL, 0.9, 12);
	piece("Repairs sign", "SM_Prop_Sign_Repairs_01", [6.4, 0, 34], -90);
	light([5.6, 2.6, 34], [1, 0.55, 0.15], 1.8, 7);
	// the bunker: bunks, the radio shelf, the vent, tube lights
	for (const x of [-1.2, 1.4]) furnish("Bunk", "SM_Prop_Bed_Bunk_01", [x, BY, -15.8], 0, "fabric", P.bunker);
	furnish("Table", "SM_Prop_Table_01", [5, BY, -12.5], 0, "wood", P.bunker);
	piece("Lamp", "SM_Prop_Lamp_01", [5.1, BY + 0.73, -12.4], 30);
	for (const [x, z, yaw] of [[4.2, -12.5, 90], [5.8, -12.5, -90], [5, -11.7, 180]]) piece("Chair", "SM_Prop_Chair_Metal_01", [x, BY + 0.57, z], yaw);
	furnish("Rug", "SM_Prop_Rug_01", [5, BY + 0.01, -12.5], 0, "carpet", P.bunker);
	furnish("Rug", "SM_Prop_Rug_03", [0.2, BY + 0.01, -13.6], 90, "carpet", P.bunker);
	for (const [x, z, yaw] of [[9.35, -9.0, -90], [9.35, -10.4, -90], [9.35, -14.0, -90]]) furnish("Shelves", "SM_Prop_Shelf_01_Combined", [x, BY, z], yaw, "wood", P.bunker);
	furnish("Desk", "SM_Prop_Desk_01", [-0.8, BY, -9.0], 180, "wood", P.bunker);
	for (const [x, z, m] of [[-1.9, -11.6, "SM_Prop_Crate_01"], [-1.9, -12.7, "SM_Prop_Crate_02"], [-1.85, -12.1, "SM_Prop_Crate_01"], [8.6, -17.0, "SM_Prop_Barrel_01"], [7.8, -17.0, "SM_Prop_Barrel_01"]])
		piece("Supplies", m, [x, BY + (m === "SM_Prop_Crate_01" && z === -12.1 ? 1.0 : 0), z], x * 13);
	for (const [x, z, m, yaw] of [[-2.38, -10.6, "SM_Prop_Sign_MissingPapers_01", 90], [-2.38, -14.5, "SM_Prop_Sign_MissingPapers_02", 90], [9.88, -12.2, "SM_Prop_Sign_Radioactive_01", -90], [3.0, -17.25, "SM_Prop_Sign_Danger_01", 0]])
		piece("Poster", m, [x, BY + 1.5, z], yaw);
	for (const [x, z, yaw] of [[-2.38, -12.5, 90], [9.88, -15.5, -90]]) piece("Work lamp", "SM_Prop_Light_Industrial_Wall_01", [x, BY + 2.2, z], yaw);
	const bRadio = [8.9, BY + 1.2, -16.5];
	piece("Radio", "SM_Prop_Radio_01", bRadio, -90);
	piece("Shelf", "SM_Prop_Crate_01", [8.9, BY, -16.5], 0);
	piece("Vent", "SM_Prop_Vents_Straight_01", [6.25, BY + 2.7, 10], 90);
	// the common room is dark until the generator runs (its switch drives the main light); one failing tube flickers
	piece("Tube", "SM_Prop_Light_Flurecent_01", [4, BY + 2.9, -12.5], 0);
	const bunkerLight = light([4, BY + 2.6, -12.5], WARM, 0.8, 10);
	const tubeAt = [0.5, BY + 2.9, -15.5];
	piece("Tube", "SM_Prop_Light_Flurecent_01", tubeAt, 90);
	const failingTube = light([0.5, BY + 2.6, -15.5], TUBE, 0.35, 6);
	for (const z of [24, 14, 4, -4]) { piece("Tube", "SM_Prop_Light_Flurecent_01", [6.25, BY + 2.95, z], 90); light([6.25, BY + 2.6, z], TUBE, 0.6, 6.5); }
	for (const x of [12, 20]) { piece("Tube", "SM_Prop_Light_Flurecent_01", [x, BY + 2.95, 26.25], 0); light([x, BY + 2.6, 26.25], TUBE, 0.6, 6.5); }
	for (const y of [2.5, -2, -6.5]) light([30, y, 25], TUBE, 0.9, 10);
	for (const y of [2.6, -6.4]) piece("Lamp", "SM_Prop_Bunker_Light_01", [30, y + 0.8, 27.3], 0);
	// the bunker's corridor and shaft are lived in: pipes and vents along the ceiling, supplies stacked against the walls,
	// warning signs, work lamps on the walls
	for (let z = 24; z > -6; z -= 5) piece("Duct", "SM_Prop_Vents_Straight_01", [5.45, BY + 2.65, z], 90);
	for (let x = 9; x < 24; x += 5) piece("Duct", "SM_Prop_Vents_Straight_01", [x, BY + 2.65, 25.45], 0);
	for (let z = 25; z > -7; z -= 2) piece("Pipe", "SM_Gen_Bld_Pipe_Straight_01", [7.3, BY + 2.3, z], 0, { scale: 0.6 });
	for (const [x, z, m, yaw] of [[5.3, 20, "SM_Prop_Crate_01", 0], [5.3, 18.8, "SM_Prop_Crate_02", 10], [7.0, 8, "SM_Prop_Barrel_01", 0], [7.0, 7.2, "SM_Prop_Barrel_01", 0],
		[5.3, -2, "SM_Prop_Pallet_01", 90], [5.3, -2, "SM_Prop_Crate_01", 4], [12, 27, "SM_Prop_Barrel_01", 0], [16, 25.5, "SM_Prop_Crate_01", 0], [27, 27, "SM_Prop_Crate_02", 0]])
		piece("Supplies", m, [x, BY, z], yaw);
	for (const [x, z, m, yaw] of [[7.43, 22, "SM_Prop_Sign_Caution_01", -90], [5.07, 2, "SM_Prop_Sign_Radioactive_01", 90], [6.25, -7.3, "SM_Prop_Sign_Danger_01", 180], [25.1, 25.4, "SM_Prop_Sign_Caution_01", 90]])
		piece("Sign", m, [x, BY + 1.6, z], yaw);
	for (const [x, z, yaw] of [[7.4, 15, -90], [5.1, 4, 90], [14, 25.1, 0], [34.9, 25, -90], [25.1, 23.5, 90]]) piece("Work lamp", "SM_Prop_Light_Industrial_Wall_01", [x, z > 20 && x > 24 ? -2 : BY + 2.2, z], yaw);
	// the tunnel: sodium lights
	for (let z = -92; z > -128; z -= 8) light([0, 2.7, z], [1, 0.7, 0.35], 0.45, 7);
	// the street: power poles, light poles, mailbox, barricades at the gate, a dumpster in the alley, fences
	for (const z of [36, 12, -12, -36]) { piece("Light pole", "SM_Prop_LightPole_01", [5.6, 0.15, z], -90); piece("Power pole", "SM_Prop_Powerpole_01", [-5.6, 0.15, z + 6], 0); }
	piece("Mailbox", "SM_Prop_Mailbox_01", [-6, 0.15, 18], 90);
	piece("Dumpster", "SM_Prop_Dumpster_01", [-11, 0, 18.3], 90);
	for (const [x, m] of [[-9, "SM_Prop_Barricade_01"], [-6.5, "SM_Prop_Barricade_03"], [7, "SM_Prop_Barricade_01"], [9.5, "SM_Prop_Barricade_03"]]) piece("Barricade", m, [x, 0, 41], 0);
	for (let x = -30; x < -10; x += 3) piece("Fence", "SM_Prop_Fence_01", [x, 0, 42], 0);
	for (let x = 12; x < 36; x += 3) piece("Fence", "SM_Prop_Fence_01", [x, 0, 42], 0);
	// the water tower at the square's corner
	const tower = [20, 0, -34];
	piece("Water tower", "SM_Bld_WaterTower_01", tower, 15, { body: { type: "static", shape: "box", size: [5, 12.6, 5], center: [0, 6.3, 0] } });
	proxy("Water tower tank", [tower[0] - 2.6, 7.5, tower[2] - 2.6], [tower[0] + 2.6, 12.4, tower[2] + 2.6], "metal", SQ, { body: false });
	// the meadow: trees, grass, rocks
	const trees = [[-15, 70, "SM_Env_Tree_Large_01"], [20, 85, "SM_Env_Tree_01"], [-28, 55, "SM_Env_Tree_02"], [32, 60, "SM_Env_Tree_04"], [-40, 95, "SM_Env_Tree_03"],
		[45, 110, "SM_Generic_Tree_01"], [-55, 130, "SM_Generic_Tree_02"], [15, 130, "SM_Generic_Tree_03"], [-20, 115, "SM_Env_Tree_Dead_01"], [60, 70, "SM_Env_Tree_02"], [-70, 70, "SM_Env_Tree_04"]];
	for (const [x, z, m] of trees) piece("Tree", m, [x, 0, z], (x * 37) % 360);
	for (let i = 0; i < 60; i++) {
		const x = ((i * 53) % 160) - 80, z = 45 + ((i * 37) % 110);
		if (Math.abs(x) < 7) continue;
		piece("Grass", i % 2 ? "SM_Env_GrassBlob_01" : "SM_Env_GrassBlob_03", [x, 0, z], (i * 71) % 360);
	}
	for (const [x, z, m] of [[-35, -60, "SM_Env_Rock_03"], [10, -70, "SM_Env_Rock_02"], [-20, 80, "SM_Env_Rock_02"], [-42, -50, "SM_Gen_Env_Rock_04"]]) piece("Rock", m, [x, 0, z], x * 13);
	dress();

	// ================================================================== sources (sound's map)
	const dinerMid = F(diner, 0, 1.5, 1.7);
	emitter("Murmur", dinerMid, { Sound: "Murmur", Slot: 1, Volume: 0.4, Range: 1400, Radius: 80, Priority: 120 });
	emitter("Glasses", F(diner, 3, -1.4, 1.6), { Sound: "Glass", Volume: 0.5, Range: 1200, Interval: 3, Jitter: 5 });
	emitter("TV", tv, { Sound: "Tv", Slot: 3, Volume: 0.18, Range: 1500, Radius: 15, Priority: 150 });
	emitter("Dripping tap", [sink[0], sink[1] + 0.9, sink[2]], { Sound: "Drip", Volume: 0.45, Range: 900, Interval: 1.5, Jitter: 1 });
	emitter("Organ", organAt, { Sound: "Organ", Slot: 5, Volume: 0.18, Range: 6000, Radius: 60, Priority: 240 });
	emitter("Church bell", bellAt, { Sound: "BellTolls", Volume: 0.9, Range: 8000, Interval: 60, Delay: 10 });
	// ---- the living town (sound's living-town set): people, things, weather, nobody pressing anything
	emitter("Diner chatter", [-12, 1.2, 24], { Sound: "DinerChatter", Slot: 24, Volume: 0.3, Range: 1200, Radius: 60, Priority: 140 });
	emitter("Diner chatter", [-12, 1.2, 32], { Sound: "DinerChatter", Slot: 25, Volume: 0.25, Pitch: 1.04, Range: 1200, Radius: 60, Priority: 140 });
	emitter("Cutlery", [-12, 1.0, 25], { Sound: "Cutlery", Volume: 0.35, Range: 1000, Interval: 3, Jitter: 5 });
	emitter("Cutlery", [-12, 1.0, 31.5], { Sound: "Cutlery", Volume: 0.35, Range: 1000, Interval: 3.5, Jitter: 5, Delay: 1.7 });
	emitter("Diner fridge", [-15, 1, 33], { Sound: "Fridge", Slot: 26, Volume: 0.3, Range: 600, Priority: 60 });
	emitter("Kitchen fridge", F(bh, 4.4, 6.9, BF + 1), { Sound: "Fridge", Slot: 27, Volume: 0.3, Range: 600, Priority: 60 });
	emitter("Hall clock", F(bh, -1.25, 2.3, BF + 1.9), { Sound: "Clock", Slot: 28, Volume: 0.3, Range: 600, Priority: 60 });
	emitter("Screen door", F(bh, 1.25, 7.6, BF + 1.2), { Sound: "ScreenDoor", Volume: 0.3, Range: 3000, Interval: 8, Jitter: 12 });
	emitter("Wind chimes", F(house, -2.5, 4.2, 2.4), { Sound: "WindChimes", Slot: 29, Volume: 0.45, Range: 2000, Radius: 20, Priority: 90 });
	emitter("Sign creak", F(diner, 4.5, 4.6, 4.6), { Sound: "SignCreak", Volume: 0.5, Range: 2000, Interval: 3, Jitter: 5 });
	emitter("Kid's ball", [-24, 0.3, 4], { Sound: "Dribble", Slot: 30, Volume: 0.5, Range: 2500, Priority: 110 });
	emitter("Kids", [-24, 1.0, 4], { Sound: "Kids", Volume: 0.3, Range: 4000, Interval: 12, Jitter: 15 });
	emitter("Dog by the square", [11, 0.5, -30], { Sound: "Dog", Volume: 0.35, Range: 3000, Interval: 9, Jitter: 9 });
	emitter("Yard dog", [-24, 0.5, 30], { Sound: "Dog", Volume: 0.35, Range: 6000, Interval: 15, Jitter: 20 });
	emitter("Crows", F(church, 0, -6, 9), { Sound: "Crow", Volume: 0.4, Range: 6000, Interval: 8, Jitter: 12 });
	emitter("Flag", [7.5, 6, -37.5], { Sound: "Flag", Slot: 31, Volume: 0.5, Range: 2500, Radius: 30, Priority: 80 });
	emitter("Workshop radio", [26, 1.2, -9], { Sound: "Radio", Slot: 32, Volume: 0.15, Range: 1500, Radius: 8, Priority: 150 });
	emitter("Rain on the awning", F(garage, -1.6, 6.6, 4.5), { Sound: "RainTin", Slot: 33, Volume: 0.2, Range: 1800, Radius: 80, Priority: 100 });
	emitter("Pipe drip", [6.25, BY + 2.5, 12], { Sound: "CaveDrip", Volume: 0.4, Range: 900, Interval: 2, Jitter: 2 });
	emitter("Machinery", [-3, BY + 1.5, -13], { Sound: "Rumble", Slot: 34, Volume: 0.35, Range: 2500, Radius: 150, Priority: 120 });
	emitter("Anvil", [12.5, 1.2, -12], { Sound: "Hammer", Volume: 0.6, Range: 2400, Interval: 7, Jitter: 5 });
	emitter("Welder", [25, 1.1, -8.8], { Sound: "Weld", Volume: 0.5, Range: 1600, Interval: 8, Jitter: 6 });
	emitter("Clock", clockAt, { Sound: "Clock", Slot: 7, Volume: 0.4, Range: 700, Priority: 60 });
	emitter("Sprinkler on the glass", [23.25, 3.1, 8.25], { Sound: "Rain", Slot: 9, Volume: 0.3, Range: 2200, Radius: 150, Priority: 150 });
	emitter("Air tools", F(garage, 0, 0, 1.0), { Sound: "AirTool", Volume: 0.5, Range: 2400, Interval: 6, Jitter: 6 });
	emitter("Vent", [6.25, BY + 2.6, 10], { Sound: "Vent", Slot: 13, Volume: 0.15, Range: 900, Radius: 20, Priority: 100 });
	emitter("Wind", [-20, 3, 90], { Sound: "CanyonWind", Slot: 15, Volume: 0.5, Range: 4000, Radius: 200, Priority: 70 });
	emitter("Wind over the cliff", [-44, 14, -62], { Sound: "CanyonWind", Slot: 16, Volume: 0.5, Range: 4000, Radius: 200, Priority: 70 });
	emitter("Birds", [-15, 5, 70], { Sound: "Birds", Slot: 17, Volume: 0.55, Range: 3600, Radius: 40, Priority: 90 });
	emitter("Birds", [20, 5, 85], { Sound: "Birds", Slot: 18, Volume: 0.55, Range: 3600, Radius: 40, Priority: 90, Pitch: 1.08 });
	emitter("Water tower", [tower[0], 10, tower[2]], { Sound: "WaterTower", Slot: 19, Volume: 0.5, Range: 3000, Radius: 60, Priority: 80 });
	emitter("Drips in the tunnel", [-1.5, 2.7, -100], { Sound: "CaveDrip", Volume: 0.5, Range: 1200, Interval: 2, Jitter: 3 });
	emitter("Drips in the tunnel", [1.8, 2.7, -115], { Sound: "CaveDrip", Volume: 0.5, Range: 1200, Interval: 2.5, Jitter: 3 });
	emitter("Dog", [-60, 0.5, 160], { Sound: "Dog", Volume: 0.8, Range: 12000, Interval: 15, Jitter: 15 });
	emitter("Thunder", [250, 300, -150], { Sound: "Thunder", Volume: 1.0, Range: 60000, Interval: 40, Jitter: 30, Delay: 25 });
	// the car: up the road from the meadow into the tunnel and back
	// the cars: one-way loops on the right of the road, each facing its travel (Emitter Loop: drive Origin -> Origin +
	// Travel, then start again from Origin after Pause). Northbound in the east lane up into the tunnel; southbound in
	// the west lane from the square down through the town and out across the meadow.
	// (play's hook: it passes the walker on the shoulder at z 66 two seconds in: from z 102 at 18 m/s)
	piece("Car", "SM_Veh_Car_Medium_01", [2.5, 0, 102], 180, { acoustic: "none", components: [{ type: "Emitter", Slot: 20, Clip: snd("CarHero").index >= 0 ? snd("CarHero").index : snd("Car").index, Volume: 0.9, Range: 8000, Radius: 40, Priority: 250,
		Travel: sb([0, 0, -228]).map(r3), Speed: r3(18 * IN), Delay: 0, Loop: 1, Pause: 70 }] });
	piece("Pickup", "SM_Veh_Ute_01", [-2.5, 0, -78], 0, { acoustic: "none", components: [{ type: "Emitter", Slot: 35, Clip: snd("Truck").index, Volume: 0.5, Range: 8000, Radius: 40, Priority: 210,
		Travel: sb([0, 0, 240]).map(r3), Speed: 12 * IN, Delay: 14, Loop: 1, Pause: 40 }] });

	// switches: what E does to things
	const lite = (i, at) => ({ LightIndex: i, LightAt: sb(at).map(r3) });
	switcher("Piano keys", [piano[0], 1.0, piano[2]], "the piano", { Kind: 0, Sound: "Piano", Slot: 0, On: 1, Volume: 0.2, Range: 3000, Radius: 20, Directivity: 0.3, Priority: 250 });
	switcher("Ceiling fan", F(diner, 0, -1, 3.2), "the ceiling fan", { Kind: 2, Sound: "CeilingFan", Slot: 2, On: 1, Volume: 0.35, Range: 600, Radius: 20, Priority: 60, Reach: 150 });
	switcher("Bathroom fan", F(bh, -6, 1.6, 3.2), "the extractor fan", { Kind: 2, Sound: "Fan", Slot: 4, On: 1, Volume: 0.25, Range: 900, Priority: 80, Reach: 150 });
	switcher("Generator", [genAt[0], 0.6, genAt[2]], "the generator", { Kind: 2, Sound: "Machine", Slot: 6, On: 1, Volume: 0.8, Range: 3000, Radius: 40, Priority: 200, ...lite(wsLights[0], [20, 5.2, -16]) });
	switcher("Kettle", kettleAt, "the kettle", { Kind: 0, Sound: "Kettle", Slot: 8, On: 0, Volume: 0.4, Range: 900, Priority: 90 });
	switcher("Compressor", [gComp[0], 0.6, gComp[2]], "the compressor", { Kind: 2, Sound: "Compressor", Slot: 10, On: 1, Volume: 0.25, Range: 2400, Radius: 20, Priority: 150 });
	switcher("Garage radio", gRadio, "the radio", { Kind: 0, Sound: "Music", Slot: 11, On: 1, Volume: 0.25, Range: 1600, Radius: 8, Priority: 180 });
	const genSwitch = switches.length;
	piece("Bunker generator", "SM_Prop_Generator_01", [3, BY, -15.6], 0, { scale: 1.3 });
	switcher("Bunker generator", [3, BY + 0.6, -15.6], "the generator", { Kind: 2, Sound: "Machine", Slot: 36, On: 0, Volume: 0.7, Range: 2500, Radius: 30, Priority: 230,
		LightIndex: bunkerLight, LightAt: sb([4, BY + 2.6, -12.5]).map(r3), LightRange: r3(10 * IN), StartClip: snd("GeneratorCrank").index, StartDelay: 4.5 });
	switcher("Bunker radio", bRadio, "the radio", { Kind: 0, Sound: "Radio", Slot: 12, On: 0, Volume: 0.12, Range: 2500, Radius: 8, Directivity: 0.3, Priority: 230 }, { rotation: quatY(-90) });
	emitter("Failing tube buzz", tubeAt, { Sound: "LightBuzz", Slot: 14, Volume: 0.2, Range: 500, Priority: 60 });
	switcher("Bell rope", F(church, 0.6, -0.8, 1.2), "the bell rope", { Kind: 3, Sound: "Bell", Volume: 0.9, Range: 8000, LightAt: sb(bellAt).map(r3) });
	void dinerLight;

	// ---- things that move by themselves or when brushed (play's Prop / Sway / Flicker / Drift; Prop's impact sounds by
	// material). Dynamic bodies sized from the model's bounds; `roll`: lying on its side (a capsule along x, rolls).
	const prop = (name, m, at, yaw, o = {}) => {
		const md = MODELS[m]; if (!md) { piece(name, m, at, yaw); return null; }
		const b = bounds(md), sc = o.scale || 1, size = [0, 1, 2].map(i => r3((b.hi[i] - b.lo[i]) * sc)), c = [0, 1, 2].map(i => r3((b.hi[i] + b.lo[i]) / 2 * sc));
		const body = o.roll ? { type: "dynamic", shape: "capsule", radius: r3(Math.min(size[0], size[2]) / 2), start: [0, r3(b.lo[1] * sc + Math.min(size[0], size[2]) / 2), 0], end: [0, r3(b.hi[1] * sc - Math.min(size[0], size[2]) / 2), 0] }
			: o.sphere ? { type: "dynamic", shape: "sphere", radius: r3(Math.max(...size) / 2), center: c } : { type: "dynamic", shape: "box", size, center: c };
		Object.assign(body, { mass: o.mass ?? 2, friction: o.friction ?? 0.6, restitution: o.bounce ?? 0.2, linear_damping: 0.05, angular_damping: o.roll ? 0.05 : 0.3 });
		const comp = { type: "Prop", Acoustic: A[o.acoustic ?? "metal"], Kick: o.kick ?? 1, Delay: o.delay ?? 0, ShakeOnSwitch: o.shake ?? -1, Loudness: o.loud ?? 1 };
		if (o.push) comp.Push = sb(o.push).map(r3);
		const e = piece(name, m, at, yaw, { scale: o.scale, body, components: [comp], acoustic: "none" });
		if (e && o.rot) e.rotation = o.rot;
		return e;
	};
	// the diner porch: cans and a bottle by the batwings
	// (play's beats: cans A and B on the path to the batwings, the bucket on the way out, the can that falls off the counter)
	const kick = (e, extra) => { if (e) Object.assign(e.components.find(c => c.type === "Prop"), extra); return e; };
	kick(prop("Can", "SM_Item_Can_01", [-6.4, 0.17, 28.7], 20, { mass: 0.2, acoustic: "metal", bounce: 0.3 }), { KickReach: 24 });
	kick(prop("Can", "SM_Item_Can_02", [-7.5, 0.17, 28.8], 80, { mass: 0.2, acoustic: "metal", bounce: 0.3 }), { KickReach: 24 });
	prop("Bucket", "SM_Prop_Tool_Bucket_01", [-6.0, 0.17, 23.4], 30, { mass: 1, acoustic: "metal", loud: 1.3 });
	kick(prop("Counter can", "SM_Item_Can_03", F(diner, 0.5, -1.6, 1.52), 0, { mass: 0.2, acoustic: "metal", kick: 0 }), { PushWhenNear: 220, Delay: 0.6, Push: sb([1.5, 0, 0]).map(r3) });
	prop("Bottle", "SM_Item_Alcohol_01", [-7.4, 0.17, 30.3], 0, { mass: 0.5, acoustic: "glass" });
	prop("Bottle", "SM_Gen_Prop_Bottle_01", [-6.4, 0.17, 25.6], 0, { mass: 0.5, acoustic: "glass" });
	// the alley between the diner and the boarding house: a bucket, a tyre, boxes, a trash can
	prop("Bucket", "SM_Prop_Tool_Bucket_01", [-9.4, 0, 16.2], 30, { mass: 1, acoustic: "metal" });
	prop("Tyre", "SM_Prop_Tire_01", [-10.4, 0, 17.6], 0, { mass: 8, acoustic: "fabric", bounce: 0.5 });
	prop("Box", "SM_Prop_CardboardBox_02", [-11.3, 0, 15.0], 10, { mass: 1.5, acoustic: "fabric" });
	prop("Box", "SM_Prop_CardboardBox_03", [-11.3, 0.62, 15.1], 40, { mass: 1, acoustic: "fabric" });
	prop("Trash can", "SM_Prop_TrashCan_01", [-8.8, 0, 14.5], 0, { mass: 4, acoustic: "metal" });
	prop("Cone", "SM_Prop_Cone_01", [-6.4, 0.15, 12.6], 0, { mass: 1, acoustic: "fabric" });
	// the yard behind the boarding house: the kids' football, the tyre swing
	const fb = ent({ name: "Football", mesh: "ball", material: "finish_carpet", position: [-22.5, 0.25, 3.5], scale: [2, 2, 2], acoustic: "none",
		body: { type: "dynamic", shape: "sphere", radius: 0.22, mass: 0.45, restitution: 0.7, friction: 0.5, linear_damping: 0.1, angular_damping: 0.3 },
		components: [{ type: "Prop", Acoustic: A.generic, Kick: 1, Delay: 0, ShakeOnSwitch: -1, Loudness: 1 }] });
	void fb;
	piece("Tyre swing", "SM_Prop_Playground_Swing_01", [-26, 0, 8], 90, { components: [{ type: "Sway", Axis: 0, Degrees: 12, Period: 3, Phase: 0 }] });
	// the garage forecourt: a stack of crates and barrels that topples when bumped
	// the forecourt stack on play's path (x 8.6 past z 23): it topples into the forecourt as the walker brushes it
	const stack = [[9.6, 0, 22.6, "SM_Prop_Crate_01", 0], [9.7, 0, 23.8, "SM_Prop_Crate_01", 6], [9.65, 1.05, 23.2, "SM_Prop_Crate_02", -8]];
	stack.forEach(([x, y, z, m, yaw], i) => { const e = prop("Crate", m, [x, y, z], yaw, { mass: 6, acoustic: "wood", kick: 0 }); if (i === 0) kick(e, { PushWhenNear: 50, Delay: 0.9, Push: sb([1.4, 0, 1.0]).map(r3) }); });
	prop("Barrel", "SM_Gen_Prop_Barrel_Wood_01", [10.3, 0, 24.4], 0, { mass: 10, acoustic: "wood", kick: 1 });
	emitter("Hanging sign creak", [8.2, 3.6, 22.5], { Sound: "SignCreak", Volume: 0.4, Range: 1500, Interval: 2.5, Jitter: 3 });
	prop("Barrel", "SM_Prop_Barrel_02", [9.4, 0, 34], 0, { mass: 12, acoustic: "metal" });
	prop("Barrel", "SM_Prop_Barrel_Old_01", [10.3, 0, 34.6], 40, { mass: 12, acoustic: "metal" });
	prop("Gas can", "SM_Prop_GasCan_01", [10.6, 0, 33.2], 70, { mass: 2, acoustic: "metal" });
	// the diner: chairs by the counter the walker nudges
	for (const [x, z, yaw] of [[-1.0, -0.3, 30], [1.4, 0.1, -20], [5.6, 0.0, 10]]) prop("Chair", "SM_Prop_Chair_Plastic_01", F(diner, x, z, 0.5), yawB(diner, yaw), { mass: 3, acoustic: "generic" });
	// the church: a ball rolls down the aisle from the altar now and then (Push after Delay)
	kick(prop("Can", "SM_Item_Can_01", F(church, 0.3, -11.6, 0.35), 0, { mass: 0.2, acoustic: "metal", kick: 0, roll: true }), { PushWhenNear: 500, Delay: 1.5, Push: sb([1.6, 0, 0]).map(r3) });
	// the quarry: an oil drum rolling across the floor after a while
	piece("Rock ledge", "SM_Gen_Env_Rock_06", [-40, 0, -55], 75, { scale: 1.5 });
	proxy("Rock ledge", [-41.6, 0, -57.4], [-38.4, 3.2, -52.6], "stone", P.square);
	kick(prop("Barrel on the ledge", "SM_Prop_Barrel_01", [-39.6, 3.25, -55], 0, { mass: 20, acoustic: "metal", kick: 0, loud: 1.5 }), { PushWhenNear: 900, Delay: 0.2, Push: sb([2.6, 0.8, 0.2]).map(r3) });
	// the bunker: bricks and rubble on the table rattle when the generator kicks in (switch 3)
	for (const [x, z, m] of [[4.6, -12.3, "SM_Prop_Brick_01"], [5.2, -12.7, "SM_Prop_Brick_01"], [5.5, -12.2, "SM_Prop_Rubble_Concrete_01"]])
		prop("Rubble", m, [x, BY + 0.85, z], x * 40, { mass: 1.5, acoustic: "concrete", shake: genSwitch });
	prop("Rubble", "SM_Prop_Rubble_Concrete_02", [9.2, BY, -10], 0, { mass: 4, acoustic: "concrete", shake: genSwitch });
	// papers drifting along the street
	for (const [x, z] of [[2.2, 21], [-3.5, 4], [3.8, -14], [-2.0, -33]]) piece("Papers", "SM_Gen_Prop_Papers_01", [x, 0.03, z], x * 50, { components: [{ type: "Drift", Radius: 4, Speed: 0.6, Tumble: 0 }] });
	// flags: one on a pole by the water tower, bunting over the street
	piece("Flag", "SM_Prop_Flag_Straight_01", [7.5, 0, -37.5], 200, { components: [{ type: "Sway", Axis: 2, Degrees: 8, Period: 2.2, Phase: 0.3 }] });
	piece("Bunting", "SM_Prop_FlagLine_01", [0, 5.2, 14], 0, { scale: [0.6, 1, 1] });
	piece("Bunting", "SM_Prop_FlagLine_02", [0, 5.4, -8], 0, { scale: [0.6, 1, 1] });
	// a hanging sign over the garage forecourt that swings in the gusts
	piece("Hanging sign", "SM_Prop_Sign_01", [8.2, 3.6, 22.5], -90, { components: [{ type: "Sway", Axis: 1, Degrees: 10, Period: 2.6, Phase: 0.7 }] });
	// lights that flicker: the bunker's failing tube, the diner's neon
	ent({ name: "Failing tube", position: tubeAt, components: [{ type: "Flicker", LightIndex: failingTube, Min: 0.1, Max: 1, Rate: 6, Style: 0 }] });
	ent({ name: "Diner neon", position: F(diner, 0, 0, 3.0), components: [{ type: "Flicker", LightIndex: dinerLight[0], Min: 0.7, Max: 1, Rate: 3, Style: 1 }] });

	// ---- people (play's Person: Mood 0 talking, 1 drinking, 2 leaning, 3 working, 4 kneeling, 5 bored), where the tour looks
	const face = (dx, dz) => Math.atan2(dx, dz) * 180 / Math.PI;     // model +z faces (dx, dz)
	const person = (m, at, dir, mood, seed) => piece("Person", m, at, face(dir[0], dir[1]), { acoustic: "none", components: [{ type: "Person", Mood: mood, Seed: seed }] });
	person("SM_Chr_Waitress_Female_01", [-15.8, 0.5, 30.6], [1, 0], 2, 1);
	person("SM_Chr_Biker_Male_01", [-14.0, 0.5, 31.4], [-1, 0.2], 1, 2);
	person("SM_Gen_Chr_Street_Male_01", [-11.7, 0.5, 32.2], [0, 1], 0, 3);
	person("SM_Gen_Chr_Street_Female_01", [-11.7, 0.5, 33.3], [0, -1], 0, 4);
	person("SM_Chr_Cool_Male_01", [-11.7, 0.5, 24.4], [0, 1], 0, 5);
	person("SM_Gen_Chr_Street_Female_02", [-11.7, 0.5, 25.5], [0, -1], 1, 6);
	person("SM_Chr_Homeless_Male_01", F(house, -2.6, 4.3, 0.7), [-1, 0], 5, 7);
	person("SM_Chr_Mechanic_Female_01", [17.2, 0.2, 29.0], [0, -1], 3, 8);
	person("SM_Chr_Hunter_Male_01", [22.2, 0, -21.0], [1, 0.3], 3, 9);
	person("SM_Chr_Nun_Female_01", [-20.2, -0.3, -21.2], [-1, 0], 4, 10);   // the kneeling clip keeps the hips at standing height: 0.6 m lower
	person("SM_Gen_Chr_Business_Female_01", F(bh, 2.6, 2.3, BF), yawFromBh(bh, [0, -1]), 5, 11);

	// balls: by the start, on a crate at the roadside
	piece("Ball crate", "SM_Prop_Crate_01", [4.2, 0, 61], 0);
	for (let i = 0; i < 6; i++)
		ent({ name: "Ball", mesh: "ball", material: "finish_carpet", position: [3.9 + (i % 3) * 0.25, 0.85 + Math.floor(i / 3) * 0.23, 61], acoustic: "none",
			body: { type: "dynamic", shape: "sphere", radius: 0.11, mass: 0.4, restitution: 0.72, friction: 0.5, linear_damping: 0.05, angular_damping: 0.3 },
			components: [{ type: "Ball", Index: i }] });

	// the player
	const start = { at: [1.5, 0, 62], look: [0, -1] };
	ent({ name: "Player", position: start.at, components: [{ type: "Town", StartYaw: r3(yawOf(start.look[0], start.look[1])), Balls: 6 }],
		body: { type: "dynamic", shape: "capsule", radius: 0.3, start: [0, 0.7, 0], end: [0, 1.0, 0], mass: 80, friction: 0, restitution: 0, gravity_scale: 0, lock_rotation: true } });

	// ================================================================== spots, signs, sizes, the route
	const mid = p => [(p.lo[0] + p.hi[0]) / 2, p.lo[1], (p.lo[2] + p.hi[2]) / 2];
	for (const p of places) {
		if (!p.size && p.lo) p.size = `${(p.hi[0] - p.lo[0]).toFixed(1)} x ${(p.hi[2] - p.lo[2]).toFixed(1)} x ${(p.hi[1] - p.lo[1]).toFixed(1)} m`;
		if (!p.spot && !p.outdoor) p.spot = [mid(p).map(r3), [0, -1]];
	}
	P.meadow.spot = [start.at, start.look];
	P.street.spot = [[0, 0, 30], [0, -1]];
	P.square.spot = [[-24, 0, -55], [-1, 0]];
	P.tunnel.spot = [[-1, 0, -95], [0, -1]];
	P.diner.spot = [F(diner, 0, 1.5, 0.5), [1, 0]];
	P.bathroom.spot = [F(bh, -5.2, 1.1, BF), [-1, 0]];
	P.corridor.spot = [[24, BY, 26.25], [-1, 0]];
	P.shaft.spot = [[25.8, 0, 23.5], [1, 0]];
	P.bunker.spot = [[6.25, BY, -9], [0, -1]];
	// a sign over each doorway, readable from outside (play draws them; hasSign 0 for the open places)
	const signs = { diner: [F(diner, 0, 4.3, 2.8), [-1, 0]], hall: [F(bh, -1.25, -2.7, 3.0), [-1, 0]], bedroom: [F(bh, PX - 0.15, -1.25, 2.9), [1, 0]], office: [F(bh, OX + 0.15, 1.25, 2.9), [-1, 0]],
		church: [F(church, 0, 0.2, 3.0), [-1, 0]], parlour: [F(house, 0, 2.9, 2.8), [1, 0]], greenhouse: [[19.3, 2.6, 8.25], [1, 0]], workshop: [[9.8, 2.8, -15], [1, 0]],
		garage: [F(garage, -1.6, 6.0, 4.0), [1, 0]], shaft: [[26, 2.6, 22.3], [0, 1]], corridor: [[23.5, BY + 2.6, 26.25], [1, 0]], bunker: [[6.25, BY + 2.6, -7.2], [0, 1]],
		tunnel: [[0, 3.3, -87.7], [0, 1]], square: [[-12, 2.4, -42], [0, 1]], bathroom: [F(bh, -6.25, PZ - 0.15, 2.9), [0, 1]], closet: [F(bh, -3.75, PZ - 0.15, 2.9), [0, 1]] };
	for (const [k, s] of Object.entries(signs)) P[k].sign = [s[0].map(r3), s[1]];

	route.push([1.5, 0, 62], [1.5, 0, 42], [0, 0, 30], F(diner, 0, 6, 0.5), F(diner, 0, 2, 0.5), F(diner, -3, 0.5, 0.5), F(diner, 0, 6, 0.5),
		F(bh, -1.25, -4.5, 0), F(bh, -1.25, -1.25, BF), F(bh, -0.6, -1.25, BF), F(bh, -1.25, 1.25, BF), F(bh, 1.5, 1.25, BF), F(bh, -1.25, 1.25, BF), F(bh, -1.25, -1.25, BF),
		F(bh, -4.5, -1.25, BF), F(bh, -6.25, -0.2, BF), F(bh, -6.25, 1.6, BF), F(bh, -6.25, -0.2, BF), F(bh, -3.75, -0.2, BF), F(bh, -3.75, 1.4, BF), F(bh, -4.5, -1.25, BF),
		F(bh, -1.25, -1.25, BF), F(bh, -1.25, -4.5, 0),
		F(church, 0, 3, 0), F(church, 0, -6, 0.3), F(church, 0, 3, 0), [-10, 0, -45], [-24, 0, -55], [0, 0, -80], [0, 0, -110], [0, 0, -80],
		[8, 0, -15], [20, 0, -16], [8, 0, -15], F(house, 0, 4, 0), F(house, 0, 0, 0.7), F(house, 0, 4, 0), [18, 0, 14], [18.5, 0, 8.25], [23.25, 0, 8.25], [18, 0, 14],
		F(garage, -1.6, 8, 0), F(garage, -1.6, 1, 0.2), F(garage, -6.5, -2.5, 0.2), F(garage, -6.5, -5.5, 0), [26, 0, 21], [26, 0, 23.8], [33.5, -5.5, 23.8], [34.7, -6, 26],
		[29, -9, 26.2], [25.8, -9, 26.2], [6.25, -9, 26.25], [6.25, -9, -6], [6.25, -9, -12.5]);

	return { start, switches, route: route.map(p => p.map(r3)) };
}
