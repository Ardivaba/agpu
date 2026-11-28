// scenarios.mjs — the fixed scenario set every ragdoll is measured on (docs/ragdolls.md, "Acceptance" and "Measuring").
// A scenario is a plain object for lib.mjs' runScenario. Units: metres, kg m/s (N s), 60 ticks a second, +Y up, the
// character faces +Z.
//
//   scenarios({ model: "soldier" | "fixture" | <path>, ragdoll: <description> | undefined (the engine's generator),
//               clips: true (the model has the locomotion pack), handPart, substeps })  ->  [scenario, ...]
export const BONES = ["pelvis", "spine_01", "spine_03", "neck_01", "head", "upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r",
	"thigh_l", "calf_l", "foot_l", "thigh_r", "calf_r", "foot_r"];
const START = 20;   // the tick the character goes limp in every scenario
const quat = (axis, deg) => { const a = deg * Math.PI / 360, s = Math.sin(a); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(a)]; };

/** shots: a three-quarter view over the fall, then a side-on strip (one tick later each, the driver takes one shot a tick) */
function shots(ticks, start = START) {
	const at = [0, 4, 9, 16, 26, 40, 60, 90, 140, 200, 280, 400].map(d => start + d).filter(t => t < ticks - 2);
	const side = [2, 12, 30, 60, 120, 260].map(d => start + d + 1).filter(t => t < ticks - 2 && !at.includes(t));
	return [...at.map(tick => ({ tick, camera: "threeq" })), ...side.map(tick => ({ tick, camera: "side" }))].sort((a, b) => a.tick - b.tick);
}

export function scenarios({ model = "soldier", ragdoll, clips = true, handPart = 9, substeps } = {}) {
	const physics = substeps ? { substeps } : undefined;
	const idle = clips ? { animation: { clip: "BL_Idle_Standing", loop: true } } : {};
	const run = clips ? { animation: { clip: "BL_Run_F", loop: true } } : {};
	const ent = extra => ({ ...(ragdoll !== undefined ? { ragdoll } : {}), ...extra });
	const base = (name, ticks, o) => ({ name, model, clips: clips ? ["locomotion"] : [], ticks, bones: BONES, ...(physics ? { physics } : {}), shots: shots(ticks), ...o });
	const list = [];
	// 1. drops from 2 m
	list.push(base("drop-tpose", 320, { entity: ent({ position: [0, 2, 0] }), actions: [{ tick: START, op: "start" }] }));
	list.push(base("drop-run", 320, { entity: ent({ position: [0, 2, 0], ...run }), actions: [{ tick: START, op: "start" }] }));
	list.push(base("drop-upside", 320, { entity: ent({ position: [0, 3.9, 0], rotation: quat([1, 0, 0], 180), ...idle }), actions: [{ tick: START, op: "start" }] }));
	// 2. pushes at chest height: from the front (the impulse points backwards), from behind, from the side
	for (const [dir, v] of [["front", [0, 0.15, -1]], ["back", [0, 0.15, 1]], ["side", [1, 0.15, 0]]])
		for (const strength of [40, 120, 300])
			list.push(base(`push-${dir}-${strength}`, 320, { entity: ent(idle), actions: [{ tick: START, op: "start", impulse: v.map(c => c * strength), pointLocal: [0, 1.3, 0] }] }));
	// 3. a 20 kg crate at 12 m/s into the head, the chest and the shin of a character that goes limp as it arrives
	for (const [where, h] of [["head", 1.62], ["chest", 1.28], ["leg", 0.4]])
		list.push(base(`crate-${where}`, 320, { entity: ent(idle), props: [{ id: 100, position: [3, 0.21, 3], size: [0.42, 0.42, 0.42], mass: 20 }],
			actions: [{ tick: START - 12, op: "throw", prop: 100, position: [0, h - 0.2, 3], velocity: [0, 1.25, -12], spin: [1, 2, 0.5] }, { tick: START, op: "start" }] }));
	// 4. down eight steps (0.2 m high, 0.3 m deep) from a push at the top
	const steps = Array.from({ length: 8 }, (_, k) => ({ position: [0, (1.6 - 0.2 * (k + 1)) / 2, 0.15 + 0.3 * k], size: [2.4, Math.max(1.6 - 0.2 * (k + 1), 0.02), 0.3] })).filter(s => s.size[1] > 0.05);
	list.push(base("stairs", 480, { entity: ent({ position: [0, 1.6, -0.35], ...idle }), statics: [{ position: [0, 0.8, -1.2], size: [2.4, 1.6, 2.4] }, ...steps],
		actions: [{ tick: START, op: "start", impulse: [0, 10, 150], pointLocal: [0, 1.4, 0] }], shots: shots(480).map(s => ({ ...s, distance: 5.5 })) }));
	// 5. hanging by one hand (the generator's ragdoll has no hands: handPart is then whatever part stands in)
	list.push(base("hang", 420, { entity: ent({ position: [0, 0.6, 0], ...idle }), actions: [{ tick: START, op: "start" }, { tick: START + 2, op: "pin", part: handPart, local: [0, 0, 0] }] }));
	// 6. a pile: ten bodies dropped onto one spot, tilted every way
	const pile = Array.from({ length: 10 }, (_, k) => ent({ position: [0.35 * Math.cos(k * 2.4), 1.2 + 0.75 * k, 0.35 * Math.sin(k * 2.4)], rotation: quat([Math.cos(k * 1.7), 0, Math.sin(k * 1.7)], 35 + 25 * (k % 4)), ...idle }));
	list.push(base("pile", 600, { entities: pile, physics: { ...(physics ?? {}), maxBodies: 1024, maxJoints: 64, maxRagdolls: 12 },
		actions: pile.map((_, k) => ({ tick: START, op: "start", entity: k })), shots: shots(600).map(s => ({ ...s, distance: 6 })) }));
	return list;
}
export { START };
