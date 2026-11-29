// The guided tour of audio-town (T in the game), read by tools/make-play.mjs: stops in walking order.
//   at: where to stand (feet, scene metres), look: [dx, dy, dz], speed: m/s walking there, stay: seconds there,
//   events: [t, kind, ...] t seconds after arriving (negative: while walking up):
//     "open" / "close" D(name) | "switch" S(name) | "ball" | "say" title line seconds (shown only with the labels on)
//     (and "clap", "shout", "whistle", "cycle", "off", "on", "quality" q for other tours)
// The walk is the demonstration: each place's own sounds, the doors opened in front of you and shut behind you,
// footsteps changing with the floor. Every door is passed the same way (through()): stop in front of it, open it,
// walk through its middle, and shut it behind you once clear of its swing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IN = 1 / 0.0254;
const scene = JSON.parse(fs.readFileSync(path.join(HERE, "..", "scenes", "town.json"), "utf8"));
const fromSb = ([x, y, z]) => [-y / IN, z / IN, -x / IN];   // s&box inches -> scene metres

export default ({ D, S, P }) => {
	// the bunker's power: level's "Bunker generator" switch when it exists, else the light
	const POWER = P.switches.some(s => s.name === "Bunker generator") ? "Bunker generator" : "Bunker light";
	const WALK = 1.7, BRISK = 2.2, STEP = 1.1;
	// each door: its doorway centre and the wall's normal (perpendicular to the leaf, from the Door's hinge)
	const door = {};
	for (const d of P.doors) door[d.name] = { index: d.index, middle: d.middle };
	for (const e of scene.entities) for (const c of e.components || []) {
		if (c.type !== "Door" || !c.Hinge || !c.Middle) continue;
		const name = P.doors.find(d => d.index === c.Index)?.name;
		if (!name || door[name].normal) continue;
		const h = fromSb(c.Hinge), m = fromSb(c.Middle);
		let lx = m[0] - h[0], lz = m[2] - h[2];
		if (Math.hypot(lx, lz) < 0.05) continue;
		const l = Math.hypot(lx, lz);
		door[name].normal = [-lz / l, lx / l];
	}
	const flat = (a, b) => { const x = b[0] - a[0], z = b[2] - a[2], l = Math.hypot(x, z) || 1; return [x / l, 0, z / l]; };

	// through a door from `from` to `to`: stop 1.2 m in front (clear of a leaf swinging towards us), open it, walk through, shut it 1.4 m beyond
	function through(name, from, to, { close = true, wait = STEP } = {}) {
		const d = door[name];
		if (!d) throw new Error(`no door ${name}`);
		const m = d.middle;
		let n = d.normal;
		if (!n) { const f = flat(m, from); n = Math.abs(f[0]) > Math.abs(f[2]) ? [Math.sign(f[0]), 0] : [0, Math.sign(f[2])]; }
		const side = Math.sign((from[0] - m[0]) * n[0] + (from[2] - m[2]) * n[1]) || 1;
		const out = [n[0] * side, n[1] * side];      // towards `from`
		const before = [m[0] + out[0] * 1.2, from[1], m[2] + out[1] * 1.2];
		const after = [m[0] - out[0] * 1.4, to[1], m[2] - out[1] * 1.4];
		const ahead = [-out[0], 0, -out[1]];
		return [
			{ at: before, look: ahead, speed: WALK, stay: wait, events: [[0.05, "open", d.index]] },
			{ at: [m[0], Math.max(from[1], to[1], m[1]), m[2]], look: ahead, speed: 1.2, stay: 0 },
			{ at: after, look: flat(after, to), speed: 1.2, stay: 0, events: close ? [[0.25, "close", d.index]] : [] },
		];
	}
	const at = (p, look, speed = WALK, stay = 0, events = []) => ({ at: p, look, speed, stay, events });

	// ---------------------------------------------------------------- the walk
	const street = [-5.6, 0, 28.5], diner = [-12.2, 0.5, 29.2];
	const bhFront = [-6.6, 0, 5.15], hall = [-10.6, 0.5, 5.15], bedroom = [-10.5, 0.5, 1.9];
	const bedSide = [-11.0, 0.5, 0.15], bath = [-13.2, 0.5, 0.3], closetSide = [-11.0, 0.5, 2.65], closet = [-13.2, 0.5, 2.8];
	const churchFront = [-6.0, 0, -21.05], church = [-15.6, 0.3, -21.05];
	const wsFront = [6.0, 0, -15], workshop = [13.5, 0, -19.3];
	const houseFront = [8.8, 0, 8.15], parlour = [14.0, 0.7, 8.6];
	const ghFront = [17.6, 0, 8.25], greenhouse = [23.2, 0, 8.25];
	const garage = [15.2, 0.2, 26.4], garageBack = [22.2, 0, 21.49];
	return [
		// HOOK: on the road shoulder, a car roars past at arm's length; the camera follows it into town
		at([5.2, 0, 66], [-0.25, 0, 1], WALK, 1.7),
		at([5.2, 0, 66], [-0.35, 0.02, -1], WALK, 1.6),
		at([1.8, 0, 44], [0, 0, -1], BRISK),
		at([0.4, 0, 31], [-0.8, 0, -0.3], BRISK, 0.6),
		// the diner porch: can, can ... (the bucket comes on the way out); through the batwings
		at(street, [-1, 0, 0], WALK),
		...through("Diner batwing", street, diner, { close: false, wait: 0.7 }),
		// inside: the piano, the fan, people talking; a can rolls off the counter as we come in (camera turns to it)
		at(diner, [-0.55, 0, 0.85], 1.3, 2.2),
		at(diner, [-0.9, -0.1, 0.1], 1.3, 1.6),
		at(diner, [-0.5, 0, 0.9], 1.3, 2.4),
		at([-10.6, 0.5, 28.7], [1, 0, 0], 1.3),
		...through("Diner batwing", [-10.6, 0.5, 28.7], street, { close: false, wait: 0.6 }),
		// ... and the third: the bucket that clangs and rolls
		at([-5.6, 0, 22], [0.1, -0.1, -1], BRISK, 0.8),
		// the boarding house: door one, door two, and the third sticks
		at(bhFront, [-1, 0, 0], BRISK),
		...through("Boarding house door", bhFront, hall, { wait: 0.9 }),
		at(hall, [-0.3, 0, 1], 1.2, 2.2),
		at(hall, [0, 0, 1], 1.2, 2.0, [[0.1, "open", D("Office hatch")], [1.9, "close", D("Office hatch")]]),
		...through("Bedroom door", hall, bedroom, { wait: 0.9, close: false }),
		at(bedroom, [-0.4, -0.05, -1], 1.2, 1.2),
		at(bedSide, [-1, 0, 0], 1.2),
		...through("Bathroom door", bedSide, bath, { wait: 2.2 }),
		at(bath, [-0.4, -0.1, -1], 1.0, 2.2),
		at([-13.1, 0.5, 0.15], [1, 0, 0], 1.0),
		...through("Bathroom door", [-13.1, 0.5, 0.15], bedSide, { wait: 0.8 }),
		at(closetSide, [-1, 0, 0], 1.2),
		...through("Closet door", closetSide, closet, { wait: 0.8, close: false }),
		at(closet, [-1, 0, 0.3], 1.0, 1.6),
		// out quick: the closet and bedroom doors stand open behind us
		at([-12.2, 0.5, 2.65], [1, 0, 0], 1.6),
		at([-10.3, 0.5, 2.6], [0, 0, 1], 1.6),
		at([-10.3, 0.5, 5.15], [1, 0, 0], 1.6),
		...through("Boarding house door", [-10.3, 0.5, 5.15], bhFront, { wait: 0.6 }),
		// tiny closet, then the huge church: the bell in the closed nave
		at([-5.4, 0, -10], [0, 0, -1], BRISK),
		at(churchFront, [-1, 0.05, 0], BRISK),
		...through("Church door", churchFront, church, { wait: 1.0 }),
		at(church, [-1, 0.15, 0], 1.3, 6.5, [[0.8, "switch", S("Bell rope")]]),
		at([-11.5, 0.3, -21.05], [1, 0, 0], WALK),
		...through("Church door", [-11.5, 0.3, -21.05], churchFront, { wait: 0.8 }),
		// the quarry: a barrel comes off the ledge as we arrive and booms down, the cliff answers
		at([-10, 0, -45], [-0.6, 0, -1], BRISK),
		at([-22, 0, -55], [-1, 0.15, -0.1], BRISK, 4.5),
		// past the water tower: the flag snapping, a dog in a yard
		at([4, 0, -34], [1, 0.1, 0.1], BRISK),
		at([8, 0, -27], [0.3, 0, 1], BRISK),
		// the container workshop: steel, the generator, the welder
		at(wsFront, [1, 0, 0], BRISK),
		...through("Workshop door", wsFront, workshop, { wait: 0.8 }),
		at(workshop, [1, -0.05, 0.2], WALK, 3.2, [[1.2, "ball"]]),
		at([12, 0, -15], [-1, 0, 0], WALK),
		...through("Workshop door", [12, 0, -15], wsFront, { wait: 0.7 }),
		// the garage: the mechanic, the radio; the crate stack gives way just behind us (a double take)
		at([6.5, 0, 0], [0, 0, 1], BRISK),
		// up the forecourt under the swinging sign, brushing the crate stack: it gives way just behind us
		at([8.6, 0, 14], [0, 0.1, 1], BRISK),
		at([8.6, 0, 26.4], [0.2, 0, 1], WALK),
		at([9.4, 0, 26.6], [-0.2, -0.1, -1], WALK, 1.4),
		at(garage, [0.6, 0.05, 0.8], WALK, 1.8),
		at([19.4, 0.2, 23.6], [0, 0, -1], WALK, 0.2),
		...through("Garage back door", [19.4, 0.2, 23.6], garageBack, { wait: 0.8 }),
		// down into the dark: the steel hatch, the shaft, the corridor and the radio round its corner
		at([26, 0, 20.6], [0, 0, 1], WALK),
		...through("Bunker hatch door", [26, 0, 20.6], [26, 0, 24], { wait: 0.8 }),
		// the stairs: the long flight down along the south wall, the landing, the short flight back under it
		at([26.6, 0, 23.95], [1, -0.45, 0], 1.2, 0.6),
		at([33.4, -5.45, 23.95], [1, -0.3, 0.2], 1.4),
		at([34.45, -6, 24.6], [0.2, -0.2, 1], 1.0),
		at([34.2, -6, 26.2], [-1, -0.35, 0], 1.0),
		at([29.6, -9, 26.2], [-1, 0, 0], 1.3),
		...through("Shaft door", [29.5, -9, 26.2], [20, -9, 26.25], { wait: 0.8 }),
		at([6.6, -9, 26.25], [0, 0, -1], BRISK),
		at([6.25, -9, -4.8], [0, 0, -1], BRISK),
		...through("Common room door", [6.25, -9, -4.8], [6, -9, -12], { wait: 0.8 }),
		// PEAK: the dark common room; the lever; the generator roars up, the shelves rattle, the lights come on, the
		// radio starts. END: its music in the room we brought to life.
		at([5.4, -9, -12.2], [-0.5, -0.1, -1], 1.2, 2.0),
		at([5.4, -9, -12.2], [-0.5, -0.1, -1], 1.2, 9, [[0.2, "switch", S(POWER)], [3.2, "switch", S("Bunker radio")]]),
		at([5.4, -9, -12.2], [0.4, 0.05, -1], 1.2, 4),
	];
};

