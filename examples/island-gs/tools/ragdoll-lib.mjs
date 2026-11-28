// ragdoll-lib.mjs — the GPU ragdoll character pipeline as a library: Delirium's 21-part body on a humanoid skeleton
// (PARTS / TWIST / HELPER / FACE by bone name), the engine's clip list (CLIPS), glb reading and writing, png io, the
// skeleton of a skinned glb in the engine's internal joint order, the parts from a bind pose (buildParts) and the three
// files the ragdoll components read: the build file (writeBuild), the skin map (writeSkin) and the Delirium joint model
// (writeJoints). ragdoll-build.mjs is the citizen's CLI over it; examples/synty/tools/synty-character.mjs builds
// the Synty characters with it. Every writer takes out = { dir, prefix }: <dir>/<prefix>-build.bin and so on.
// Pure Node, no dependencies.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// ---------------------------------------------------------------- the body: Delirium's 21 parts, our bones
// part index (the solver's table), name, the bone at its parent joint, where its capsule ends, parent part, mass
// fraction of the body, capsule radius (m at 1.8 m), joint to the parent: type + limits (degrees) + hinge flexion.
// Capsule axis: from the part's start point to its end point (+Y of the part frame).
const PARTS = [
	{ i: 0, name: "pelvis", bone: "pelvis", start: ["pelvis", [0, -0.11, 0]], end: ["spine_0"], parent: -1, mass: 0.14, radius: 0.13 },
	{ i: 1, name: "thigh_L", bone: "leg_upper_L", start: ["leg_upper_L"], end: ["leg_lower_L"], parent: 0, mass: 0.10, radius: 0.075, joint: { type: "ball", cone: 60, twist: 30 } },
	{ i: 2, name: "shin_L", bone: "leg_lower_L", start: ["leg_lower_L"], end: ["ankle_L"], parent: 1, mass: 0.045, radius: 0.055, joint: { type: "hinge", min: 0, max: 140, flex: "back" } },
	{ i: 3, name: "foot_L", bone: "ankle_L", start: ["ankle_L"], end: ["ball_L", null, 1.5], parent: 2, mass: 0.015, radius: 0.035, sole: true, joint: { type: "ball", cone: 30, twist: 15 } },
	{ i: 4, name: "thigh_R", bone: "leg_upper_R", start: ["leg_upper_R"], end: ["leg_lower_R"], parent: 0, mass: 0.10, radius: 0.075, joint: { type: "ball", cone: 60, twist: 30 } },
	{ i: 5, name: "shin_R", bone: "leg_lower_R", start: ["leg_lower_R"], end: ["ankle_R"], parent: 4, mass: 0.045, radius: 0.055, joint: { type: "hinge", min: 0, max: 140, flex: "back" } },
	{ i: 6, name: "foot_R", bone: "ankle_R", start: ["ankle_R"], end: ["ball_R", null, 1.5], parent: 5, mass: 0.015, radius: 0.035, sole: true, joint: { type: "ball", cone: 30, twist: 15 } },
	{ i: 7, name: "spine0", bone: "spine_0", start: ["spine_0"], end: ["spine_1"], parent: 0, mass: 0.0625, radius: 0.12, joint: { type: "ball", cone: 20, twist: 15 } },
	{ i: 8, name: "spine1", bone: "spine_1", start: ["spine_1"], end: ["spine_2"], parent: 7, mass: 0.0625, radius: 0.125, joint: { type: "ball", cone: 20, twist: 15 } },
	{ i: 9, name: "spine2", bone: "spine_2", start: ["spine_2"], end: ["spine_2", "neck_0", 0.5], parent: 8, mass: 0.0625, radius: 0.13, joint: { type: "ball", cone: 20, twist: 15 } },
	{ i: 10, name: "chest", bone: "spine_2", start: ["spine_2", "neck_0", 0.5], end: ["neck_0"], parent: 9, mass: 0.0625, radius: 0.14, joint: { type: "ball", cone: 20, twist: 15 } },
	{ i: 11, name: "neck", bone: "neck_0", start: ["neck_0"], end: ["head"], parent: 10, mass: 0.015, radius: 0.055, joint: { type: "ball", cone: 40, twist: 50 } },
	{ i: 12, name: "head", bone: "head", start: ["head"], end: ["head", "top"], parent: 11, mass: 0.07, radius: 0.10, joint: { type: "ball", cone: 40, twist: 50 } },
	{ i: 13, name: "clavicle_L", bone: "clavicle_L", start: ["clavicle_L"], end: ["arm_upper_L"], parent: 10, mass: 0.01, radius: 0.045, joint: { type: "ball", cone: 15, twist: 10 } },
	{ i: 14, name: "arm_upper_L", bone: "arm_upper_L", start: ["arm_upper_L"], end: ["arm_lower_L"], parent: 13, mass: 0.03, radius: 0.05, joint: { type: "ball", cone: 90, twist: 60 } },
	{ i: 15, name: "arm_lower_L", bone: "arm_lower_L", start: ["arm_lower_L"], end: ["hand_L"], parent: 14, mass: 0.02, radius: 0.04, joint: { type: "hinge", min: 0, max: 140, flex: "bind" } },
	{ i: 16, name: "hand_L", bone: "hand_L", start: ["hand_L"], end: ["finger_middle_1_L"], parent: 15, mass: 0.006, radius: 0.035, joint: { type: "ball", cone: 30, twist: 20 } },
	{ i: 17, name: "clavicle_R", bone: "clavicle_R", start: ["clavicle_R"], end: ["arm_upper_R"], parent: 10, mass: 0.01, radius: 0.045, joint: { type: "ball", cone: 15, twist: 10 } },
	{ i: 18, name: "arm_upper_R", bone: "arm_upper_R", start: ["arm_upper_R"], end: ["arm_lower_R"], parent: 17, mass: 0.03, radius: 0.05, joint: { type: "ball", cone: 90, twist: 60 } },
	{ i: 19, name: "arm_lower_R", bone: "arm_lower_R", start: ["arm_lower_R"], end: ["hand_R"], parent: 18, mass: 0.02, radius: 0.04, joint: { type: "hinge", min: 0, max: 140, flex: "bind" } },
	{ i: 20, name: "hand_R", bone: "hand_R", start: ["hand_R"], end: ["finger_middle_1_R"], parent: 19, mass: 0.006, radius: 0.035, joint: { type: "ball", cone: 30, twist: 20 } },
];
const TOTAL_MASS = 75;
// Bones without a part of their own. twist: a fraction f of the twist between its parent bone and a source bone
// (mode "child": the source is a child of the parent bone, the twist bone takes f of the source's twist about the
// bone axis; mode "parent": the source is the parent bone's own parent, the twist bone keeps 1-f of the bone's twist
// away). helper: half-way between two bones (knee, elbow, glute helpers). Every other boneless joint is free: it
// follows its parent with its rest (or the clip's) local transform.
const TWIST = {
	arm_upper_L_twist0: { source: "clavicle_L", mode: "parent" }, arm_upper_L_twist1: { source: "clavicle_L", mode: "parent" },
	arm_upper_R_twist0: { source: "clavicle_R", mode: "parent" }, arm_upper_R_twist1: { source: "clavicle_R", mode: "parent" },
	arm_lower_L_twist0: { source: "hand_L", mode: "child" }, arm_lower_L_twist1: { source: "hand_L", mode: "child" },
	arm_lower_R_twist0: { source: "hand_R", mode: "child" }, arm_lower_R_twist1: { source: "hand_R", mode: "child" },
	leg_upper_L_twist0: { source: "pelvis", mode: "parent" }, leg_upper_L_twist1: { source: "pelvis", mode: "parent" },
	leg_upper_R_twist0: { source: "pelvis", mode: "parent" }, leg_upper_R_twist1: { source: "pelvis", mode: "parent" },
	leg_lower_L_twist0: { source: "ankle_L", mode: "child" }, leg_lower_L_twist1: { source: "ankle_L", mode: "child" },
	leg_lower_R_twist0: { source: "ankle_R", mode: "child" }, leg_lower_R_twist1: { source: "ankle_R", mode: "child" },
};
const HELPER = {
	leg_knee_helper_L: ["leg_lower_L", "leg_upper_L"], leg_knee_helper_R: ["leg_lower_R", "leg_upper_R"],
	arm_elbow_helper_L: ["arm_lower_L", "arm_upper_L"], arm_elbow_helper_R: ["arm_lower_R", "arm_upper_R"],
	leg_glute_helper_L: ["leg_upper_L", "pelvis"], leg_glute_helper_R: ["leg_upper_R", "pelvis"],
};
// face bones the component drives (eyes look, lids blink); the header of the skin file carries their indices
const FACE = ["eye_L", "eye_R", "face_lid_upper_L", "face_lid_upper_R", "face_lid_lower_L", "face_lid_lower_R", "head", "neck_0"];

// ---------------------------------------------------------------- the clips merged into citizen.glb (engine clip names)
// The brain's blends: idle poses, the ground poses (get-up references: lying and sitting on the ground), rolls,
// crouches, the falls and landings, and the locomotion set the citizen example uses.
const CLIPS = {
	idle: "IdlePose_Default", idle_01_l: "IdlePose_01_L", idle_01_r: "IdlePose_01_R", idle_02: "IdlePose_02", idle_03: "IdlePose_03",
	idle_05: "IdlePose_05", idle_06: "IdlePose_06", idle_breathe: "IdleLayer_Breathe",
	crouch_idle: "CrouchIdlePose_Default", crouch_low: "CrouchIdlePose_Low", crouch_ducking: "CrouchIdlePose_Ducking",
	sit_ground: "SitGroundPose_Default", sit_ground_01: "SitGroundPose_01", sit_ground_02: "SitGroundPose_02", sit_ground_03: "SitGroundPose_03",
	sit: "SitPose_Default", sit_01: "SitPose_01",
	roll_n: "Roll_N", roll_exit_grounded: "Roll_Exit_Grounded", roll_exit_airborne: "Roll_Exit_Airborne",
	fall: "Falling", jump_loop: "Airborne_C", jump_start: "Jump_Standing", jump_land: "Land_Standing", land_crouching: "Land_Crouching",
	flail_neutral: "Airborne_Flail_Neutral", flail_up: "Airborne_Flail_Up", flail_down: "Airborne_Flail_Down", flail_movement: "Airborne_Flail_Movement",
	skid_n: "Skid_N", skid_c: "Skid_C", slide_enter: "Slide_Enter", slide_land: "Slide_Land", swim_idle: "Swim_Idle",
	walk_n: "Walk_N", walk_ne: "Walk_NE", walk_e: "Walk_E", walk_se: "Walk_SE", walk_s: "Walk_S", walk_sw: "Walk_SW", walk_w: "Walk_W", walk_nw: "Walk_NW",
	run_n: "Run_N", run_ne: "Run_NE", run_e: "Run_E", run_se: "Run_SE", run_s: "Run_S", run_sw: "Run_SW", run_w: "Run_W", run_nw: "Run_NW",
	sprint_n: "Sprint_N",
	crouch_walk_n: "CrouchWalk_N", crouch_walk_ne: "CrouchWalk_NE", crouch_walk_e: "CrouchWalk_E", crouch_walk_se: "CrouchWalk_SE",
	crouch_walk_s: "CrouchWalk_S", crouch_walk_sw: "CrouchWalk_SW", crouch_walk_w: "CrouchWalk_W", crouch_walk_nw: "CrouchWalk_NW",
	dab: "Dab", noclip_idle: "Noclip_Idle",
};

// ---------------------------------------------------------------- small vector / quaternion / matrix helpers (column major mat4)
const v3 = { add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
	dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
	len: a => Math.hypot(a[0], a[1], a[2]), norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] };
const q = {
	mul: (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]],
	conj: a => [-a[0], -a[1], -a[2], a[3]],
	norm: a => { const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1; return [a[0] / l, a[1] / l, a[2] / l, a[3] / l]; },
	rotate: (r, v) => { const u = [r[0], r[1], r[2]], s = r[3]; const uv = v3.cross(u, v), uuv = v3.cross(u, uv); return v3.add(v, v3.scale(v3.add(v3.scale(uv, s), uuv), 2)); },
	// quaternion of an orthonormal basis (columns x, y, z)
	fromBasis: (x, y, z) => {
		const m00 = x[0], m01 = y[0], m02 = z[0], m10 = x[1], m11 = y[1], m12 = z[1], m20 = x[2], m21 = y[2], m22 = z[2];
		const tr = m00 + m11 + m22; let o;
		if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; o = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]; }
		else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; o = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
		else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; o = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; }
		else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; o = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; }
		return q.norm(o);
	},
	fromMat: m => q.fromBasis(v3.norm([m[0], m[1], m[2]]), v3.norm([m[4], m[5], m[6]]), v3.norm([m[8], m[9], m[10]])),
	canon: a => a[3] < 0 ? [-a[0], -a[1], -a[2], -a[3]] : a,
};
const m4 = {
	identity: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
	mul: (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; },
	trs: (t, r, s) => { const [x, y, z, w] = r; const m = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, t[0], t[1], t[2], 1]; for (let c = 0; c < 3; c++) for (let rr = 0; rr < 3; rr++) m[c * 4 + rr] *= s[c]; return m; },
	point: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]],
	dir: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]],
	invert: m => { // general 4x4 inverse
		const inv = new Array(16), a = m;
		inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
		inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
		inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
		inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
		inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
		inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
		inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
		inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
		inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
		inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
		inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
		inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
		inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
		inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
		inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
		inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
		const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
		return inv.map(v => v / det);
	},
};

// ---------------------------------------------------------------- glb reading
function readGlb(file) {
	const buf = fs.readFileSync(file);
	if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a glb`);
	const jsonLen = buf.readUInt32LE(12);
	const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
	let bin = null;
	if (buf.length > 20 + jsonLen + 8) { const binLen = buf.readUInt32LE(20 + jsonLen); bin = buf.subarray(28 + jsonLen, 28 + jsonLen + binLen); }
	return { json, bin, file };
}
const CT = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
// accessor -> a tight typed array (the element stride removed)
function readAccessor(glb, index) {
	const a = glb.json.accessors[index], [T, size] = CT[a.componentType], n = NC[a.type];
	const out = new T(a.count * n);
	if (a.bufferView === undefined) return { array: out, accessor: a, ncomp: n };
	const bv = glb.json.bufferViews[a.bufferView];
	const base = (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || size * n;
	const dv = new DataView(glb.bin.buffer, glb.bin.byteOffset, glb.bin.byteLength);
	const get = { 5120: o => dv.getInt8(o), 5121: o => dv.getUint8(o), 5122: o => dv.getInt16(o, true), 5123: o => dv.getUint16(o, true), 5125: o => dv.getUint32(o, true), 5126: o => dv.getFloat32(o, true) }[a.componentType];
	for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) out[i * n + c] = get(base + i * stride + c * size);
	return { array: out, accessor: a, ncomp: n };
}
function nodeParents(json) { const p = new Map(); json.nodes.forEach((n, i) => (n.children || []).forEach(c => p.set(c, i))); return p; }
function nodeLocal(n) { return n.matrix ? n.matrix.slice() : m4.trs(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]); }
function nodeWorlds(json) {
	const parents = nodeParents(json), worlds = new Array(json.nodes.length);
	const world = i => { if (worlds[i]) return worlds[i]; const p = parents.get(i); return worlds[i] = p === undefined ? nodeLocal(json.nodes[i]) : m4.mul(world(p), nodeLocal(json.nodes[i])); };
	json.nodes.forEach((_, i) => world(i));
	return { worlds, parents };
}

// ---------------------------------------------------------------- glb writing
class GlbWriter {
	constructor() { this.json = { asset: { version: "2.0", generator: "ragdoll-build.mjs" }, buffers: [{ byteLength: 0 }], bufferViews: [], accessors: [] }; this.chunks = []; this.bytes = 0; }
	view(typed, target) {
		const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
		const pad = (4 - (bytes.length % 4)) % 4;
		const bv = { buffer: 0, byteOffset: this.bytes, byteLength: bytes.length };
		if (target) bv.target = target;
		this.chunks.push(bytes); if (pad) this.chunks.push(Buffer.alloc(pad));
		this.bytes += bytes.length + pad;
		this.json.bufferViews.push(bv);
		return this.json.bufferViews.length - 1;
	}
	accessor(typed, type, componentType, { normalized, target, minmax } = {}) {
		const n = NC[type], count = typed.length / n;
		const a = { bufferView: this.view(typed, target), componentType, count, type };
		if (normalized) a.normalized = true;
		if (minmax) { a.min = new Array(n).fill(Infinity); a.max = new Array(n).fill(-Infinity); for (let i = 0; i < count; i++) for (let c = 0; c < n; c++) { const v = typed[i * n + c]; if (v < a.min[c]) a.min[c] = v; if (v > a.max[c]) a.max[c] = v; } }
		this.json.accessors.push(a);
		return this.json.accessors.length - 1;
	}
	copyAccessor(glb, index, extra = {}) { const r = readAccessor(glb, index); return this.accessor(r.array, r.accessor.type, r.accessor.componentType, { normalized: r.accessor.normalized, minmax: r.accessor.min !== undefined, ...extra }); }
	write(file) {
		this.json.buffers[0].byteLength = this.bytes;
		let jsonBuf = Buffer.from(JSON.stringify(this.json), "utf8");
		const jpad = (4 - (jsonBuf.length % 4)) % 4; if (jpad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jpad, 0x20)]);
		const bin = Buffer.concat(this.chunks);
		const header = Buffer.alloc(12); header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + jsonBuf.length + bin.length, 8);
		const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBuf.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
		const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
		fs.writeFileSync(file, Buffer.concat([header, jh, jsonBuf, bh, bin]));
	}
}

// ---------------------------------------------------------------- PNG (8/16-bit grey, RGB, RGBA, palette; no interlace) -> RGBA8 and back
function pngDecode(buf) {
	if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a png");
	let pos = 8, w = 0, h = 0, depth = 0, ctype = 0, plte = null; const idat = [];
	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos), type = buf.toString("ascii", pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
		if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; if (data[12]) throw new Error("interlaced png"); }
		else if (type === "PLTE") plte = data; else if (type === "IDAT") idat.push(data);
		pos += 12 + len;
	}
	const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype], bps = depth / 8, bpp = Math.max(1, channels * bps), rowBytes = Math.ceil(w * channels * depth / 8);
	const raw = zlib.inflateSync(Buffer.concat(idat)), out = Buffer.alloc(w * h * 4);
	let prev = Buffer.alloc(rowBytes), cur = Buffer.alloc(rowBytes);
	for (let y = 0; y < h; y++) {
		const f = raw[y * (rowBytes + 1)], src = raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
		for (let i = 0; i < rowBytes; i++) {
			const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = src[i];
			if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1; else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
			cur[i] = v & 255;
		}
		for (let x = 0; x < w; x++) {
			const o = (y * w + x) * 4;
			if (ctype === 3) { const p = cur[x] * 3; out[o] = plte[p]; out[o + 1] = plte[p + 1]; out[o + 2] = plte[p + 2]; out[o + 3] = 255; }
			else {
				const get = c => cur[(x * channels + c) * bps];   // the high byte of 16-bit samples
				if (channels === 1) { out[o] = out[o + 1] = out[o + 2] = get(0); out[o + 3] = 255; }
				else if (channels === 2) { out[o] = out[o + 1] = out[o + 2] = get(0); out[o + 3] = get(1); }
				else { out[o] = get(0); out[o + 1] = get(1); out[o + 2] = get(2); out[o + 3] = channels === 4 ? get(3) : 255; }
			}
		}
		[prev, cur] = [cur, prev];
	}
	return { w, h, rgba: out };
}
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function pngEncode(w, h, rgba, channels = 3) {
	const rowBytes = w * channels, raw = Buffer.alloc((rowBytes + 1) * h);
	let prev = Buffer.alloc(rowBytes);
	for (let y = 0; y < h; y++) {
		const cur = Buffer.alloc(rowBytes);
		for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) cur[x * channels + c] = rgba[(y * w + x) * 4 + c];
		raw[y * (rowBytes + 1)] = 4;   // Paeth
		for (let i = 0; i < rowBytes; i++) { const a = i >= channels ? cur[i - channels] : 0, b = prev[i], cc = i >= channels ? prev[i - channels] : 0, p = a + b - cc, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - cc); raw[y * (rowBytes + 1) + 1 + i] = (cur[i] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : cc)) & 255; }
		prev = cur;
	}
	const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "ascii"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
	const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
function halve(img) { // 2x2 box filter
	const w = img.w >> 1, h = img.h >> 1, out = Buffer.alloc(w * h * 4);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
		const i = (2 * y * img.w + 2 * x) * 4 + c, j = i + 4, k = i + img.w * 4, l = k + 4;
		out[(y * w + x) * 4 + c] = (img.rgba[i] + img.rgba[j] + img.rgba[k] + img.rgba[l] + 2) >> 2;
	}
	return { w, h, rgba: out };
}
function fitTexture(img, size) { let o = img; while (o.w > size && o.h > size) o = halve(o); return o; }

// ---------------------------------------------------------------- the skeleton of the source glb
function skeletonOf(src) {
	const json = src.json, skin = json.skins[0];
	const { worlds, parents } = nodeWorlds(json);
	const joints = skin.joints.map((node, j) => ({ j, node, name: json.nodes[node].name, world: worlds[node], local: nodeLocal(json.nodes[node]) }));
	const byName = new Map(joints.map(jt => [jt.name, jt]));
	const nodeToJoint = new Map(joints.map(jt => [jt.node, jt.j]));
	for (const jt of joints) { let p = parents.get(jt.node), pj = -1; for (; p !== undefined; p = parents.get(p)) if (nodeToJoint.has(p)) { pj = nodeToJoint.get(p); break; } jt.parent = pj; }
	// the engine's internal order: stable by depth (scene_skeleton_build)
	const depth = joints.map(jt => { let d = 0; for (let p = jt.parent; p >= 0; p = joints[p].parent) d++; return d; });
	const toInternal = new Array(joints.length), toCaller = [];
	for (let d = 0, k = 0; k < joints.length; d++) for (let j = 0; j < joints.length; j++) if (depth[j] === d) { toInternal[j] = k; toCaller[k] = j; k++; }
	// inverse bind matrices as the file has them (checked against the node transforms)
	const ibm = readAccessor(src, skin.inverseBindMatrices).array;
	let worst = 0;
	for (const jt of joints) { const inv = m4.invert(jt.world); for (let i = 0; i < 16; i++) worst = Math.max(worst, Math.abs(inv[i] - ibm[jt.j * 16 + i])); }
	console.log(`skeleton: ${joints.length} joints, root ${joints.find(j => j.parent < 0)?.name}; inverse bind vs node bind pose: max difference ${worst.toExponential(2)}`);
	return { joints, byName, toInternal, toCaller, ibm, parents, worlds };
}

function lodOf(name) { const m = /_LOD(\d)/.exec(name); return m ? +m[1] : 0; }

// ---------------------------------------------------------------- 3 + 4. the parts from the bind pose, the skin map and the build file
function resolvePoint(skel, spec, heightTop) {
	const [a, b, k] = spec;
	const A = skel.byName.get(a); if (!A) return null;
	const pa = m4.point(A.world, [0, 0, 0]);
	if (b === undefined) return pa;
	if (Array.isArray(b)) return v3.add(pa, b);                       // an offset in metres
	if (b === "top") return v3.add(pa, [0, heightTop - pa[1], 0]);     // straight up to the head's top (the capsule's radius comes off below)
	const B = skel.byName.get(b); if (!B) return null;
	const pb = m4.point(B.world, [0, 0, 0]);
	if (b === a) return pa;
	return k === undefined ? pb : v3.lerp(pa, pb, k);                  // k: a fraction past/along the segment
}
// overrides: per part name, joint fields to replace (a T-posed rig gives its elbows flex "forward": the bind pose's own
// tiny bend is no direction to hinge on)
function buildParts(skel, height, headTop, overrides = {}) {
	const forward = [0, 0, 1], up = [0, 1, 0];   // the glb's frame: Y up, the character faces +Z, its left hand at +X
	const parts = [];
	for (const base of PARTS) {
		const def = overrides[base.name] ? { ...base, ...overrides[base.name], joint: { ...base.joint, ...overrides[base.name].joint } } : base;
		const radius = def.radius * (height / 1.8);
		let A = resolvePoint(skel, def.start, headTop), B = def.end[1] === null ? v3.add(A, v3.scale(v3.sub(resolvePoint(skel, [def.end[0]], headTop), A), def.end[2])) : resolvePoint(skel, def.end, headTop);
		if (!A || !B) { console.log(`part ${def.name}: cannot map bones ${def.start[0]} / ${def.end[0]}`); continue; }
		if (def.end[1] === "top") B = v3.sub(B, v3.scale(v3.norm(v3.sub(B, A)), radius));   // the capsule's cap reaches the skull's top
		// A foot is a sole, not a bone: a level capsule on the ground from the heel to the toe tip, so the body stands on a
		// support area (heel to toe) instead of the point the ankle-to-ball bone would put on the ground (46 degrees down
		// in the citizen's bind pose: it stood on its toe spheres with no heel and fell backward). The joint stays at the
		// ankle bone (jointAt), above and behind the capsule's centre.
		let jointAt = A;
		if (def.sole) {
			const s = height / 1.8, ball = resolvePoint(skel, [def.end[0]], headTop);
			const ahead = v3.norm([ball[0] - A[0], 0, ball[2] - A[2]]);
			const heel = [A[0] - ahead[0] * 0.045 * s, 0, A[2] - ahead[2] * 0.045 * s];
			const tip = [ball[0] + ahead[0] * 0.055 * s, 0, ball[2] + ahead[2] * 0.055 * s];
			jointAt = A;
			A = v3.add(heel, [ahead[0] * radius, radius, ahead[2] * radius]);
			B = v3.add(tip, [-ahead[0] * radius, radius, -ahead[2] * radius]);
		}
		const axis = v3.norm(v3.sub(B, A)), halfLength = v3.len(v3.sub(B, A)) / 2;
		// part frame: +Y along the capsule, +Z the character's forward (or up, for a capsule that runs forward: the feet)
		let ref = Math.abs(v3.dot(axis, forward)) < 0.9 ? forward : up;
		const z = v3.norm(v3.sub(ref, v3.scale(axis, v3.dot(ref, axis)))), x = v3.norm(v3.cross(axis, z));
		const rot = q.fromBasis(x, axis, z), centre = v3.lerp(A, B, 0.5);
		parts.push({ ...def, A, B, jointAt, centre, rot, halfLength, radius, massKg: def.mass * TOTAL_MASS });
	}
	// joints: pivot at the child's start point, in both frames; limits; hinge axes; rest rotation
	for (const p of parts) {
		if (p.parent < 0) continue;
		const par = parts.find(x => x.i === p.parent);
		const pivot = p.jointAt;
		p.pivotParent = q.rotate(q.conj(par.rot), v3.sub(pivot, par.centre));
		p.pivotSelf = q.rotate(q.conj(p.rot), v3.sub(pivot, p.centre));
		p.rest = q.canon(q.norm(q.mul(q.conj(par.rot), p.rot)));
		const j = p.joint;
		if (j.type === "hinge") {
			const parentDir = v3.norm(v3.sub(par.B, par.A));
			// the flexion direction: the shin bends backward; the forearm bends the way the bind pose already bends ("bind")
			// or forward ("forward")
			let flex = j.flex === "back" ? v3.scale(forward, -1) : j.flex === "forward" ? forward : v3.norm(v3.sub(p.B, p.A));
			let axisW = v3.cross(parentDir, flex);
			if (v3.len(axisW) < 1e-3) axisW = v3.cross(parentDir, j.flex === "back" ? forward : up);
			axisW = v3.norm(axisW);
			p.hingeAxis = q.rotate(q.conj(par.rot), axisW);
			// the bind angle (the elbow's 17 degrees): the limit window stays 0..max from straight
			p.bindAngle = Math.acos(Math.max(-1, Math.min(1, v3.dot(parentDir, v3.norm(v3.sub(p.B, p.A)))))) * 180 / Math.PI;
		}
	}
	return parts;
}
const outFile = (out, suffix) => path.join(out.dir, `${out.prefix}-${suffix}`), outName = (out, suffix) => `${path.basename(out.dir)}/${out.prefix}-${suffix}`;
function writeBuild(parts, height, out) {
	// float32 little-endian: header 8 floats [7331, 1, 21, 20, height m, mass kg, 0, 0]; 21 records of 24 floats:
	// [0..3] radius, halfLength (capsule along local +Y, from the parent joint toward the child joint), mass, parentPart (-1 root)
	// [4..7] joint pivot in the parent part's local frame xyz, 0;  [8..11] pivot in this part's local frame xyz, 0
	// [12..15] type (0 ball, 1 hinge), limitA, limitB, limitC (ball: cone rad, twist min, twist max; hinge: min, max, 0)
	// [16..19] hinge axis in the parent frame xyz, 0;  [20..23] rest rotation of this part relative to its parent (quaternion xyzw)
	const f = new Float32Array(8 + 21 * 24);
	f.set([7331, 1, 21, 20, height, TOTAL_MASS, 0, 0]);
	const rad = d => d * Math.PI / 180;
	const json = { format: "sgpu-ragdoll-build-1", height, mass: TOTAL_MASS, frame: "metres, Y up, the character faces +Z; part frames: origin at the capsule centre, +Y along the capsule from the parent joint to the child joint, +Z the character's forward", parts: [] };
	for (const p of parts) {
		const o = 8 + p.i * 24, j = p.joint;
		f.set([p.radius, p.halfLength, p.massKg, p.parent], o);
		if (p.parent >= 0) {
			f.set([...p.pivotParent, 0], o + 4); f.set([...p.pivotSelf, 0], o + 8);
			if (j.type === "hinge") { f.set([1, rad(j.min), rad(j.max), 0], o + 12); f.set([...p.hingeAxis, 0], o + 16); }
			else f.set([0, rad(j.cone), -rad(j.twist), rad(j.twist)], o + 12);
			f.set(p.rest, o + 20);
		} else f.set([0, 0, 0, 1], o + 20);
		json.parts.push({ index: p.i, name: p.name, bone: p.bone, parent: p.parent, radius: +p.radius.toFixed(4), halfLength: +p.halfLength.toFixed(4), mass: +p.massKg.toFixed(3),
			bindCentre: p.centre.map(v => +v.toFixed(4)), bindRotation: p.rot.map(v => +v.toFixed(5)),
			...(p.parent >= 0 ? { pivotInParent: p.pivotParent.map(v => +v.toFixed(4)), pivotInSelf: p.pivotSelf.map(v => +v.toFixed(4)), joint: j.type === "hinge" ? { type: "hinge", min: j.min, max: j.max, axisInParent: p.hingeAxis.map(v => +v.toFixed(4)), bindAngle: +p.bindAngle.toFixed(1) } : { type: "ball", cone: j.cone, twist: j.twist }, restRotation: p.rest.map(v => +v.toFixed(5)) } : {}) });
	}
	fs.mkdirSync(out.dir, { recursive: true });
	// a data texture: int32 width and height, then RGBA float texels (8 + 21 x 24 floats = 128 texels, one row)
	const texHeader = Buffer.alloc(8); texHeader.writeInt32LE(f.length / 4, 0); texHeader.writeInt32LE(1, 4);
	fs.writeFileSync(outFile(out, "build.bin"), Buffer.concat([texHeader, Buffer.from(f.buffer)]));
	fs.writeFileSync(outFile(out, "build.json"), JSON.stringify(json, null, 1));
	console.log(`wrote ${outName(out, "build.bin")} (${f.length} floats) + .json: height ${height.toFixed(3)} m, mass ${TOTAL_MASS} kg`);
	for (const p of parts) console.log(`  ${String(p.i).padStart(2)} ${p.name.padEnd(12)} r ${p.radius.toFixed(3)} half ${p.halfLength.toFixed(3)} m ${p.massKg.toFixed(2)} kg${p.parent >= 0 ? ` ${p.joint.type}${p.joint.type === "hinge" ? ` ${p.joint.min}..${p.joint.max} (bind ${p.bindAngle.toFixed(0)}°) axis ${p.hingeAxis.map(v => v.toFixed(2))}` : ` cone ${p.joint.cone} twist ${p.joint.twist}`}` : " root"}`);
}
// How each joint hangs on the parts. DataTexture: int32 width, int32 height, RGBA32F texels, one row:
//   texel 0: [7332, joints, parts, 0]
//   texel 1: [eye_L, eye_R, lid_upper_L, lid_upper_R]  texel 2: [lid_lower_L, lid_lower_R, head, neck] (internal joint indices)
//   texel 3: eye forward axis in the eye bone's frame xyz, 0   texel 4: lid blink axis in the lid bone's frame xyz, blink angle (rad)
//   texels 5..10: each part's bone (internal joint index, 4 per texel, -1 none)   texels 11..16: each part's parent part
//   joints (internal order) from texel 17, 6 texels each:
//     A: [part (-1 none), kind (0 rigid, 1 twist, 2 helper, 3 free), source (internal joint, -1), fraction / twist mode flag]
//     B: offset position in the part frame xyz (kind 0) | rest local translation xyz (kinds 1-3), w = parent (internal, -1)
//     C: offset rotation in the part frame xyzw (kind 0) | rest local rotation (kinds 1-3)
//     D: [bone axis in the bone's frame xyz (the direction toward its child), twist mode (1 child, -1 parent)] for kind 1; the helper's rest rotation relative to the half-way blend (kind 2)
//     E: rest local translation xyz, 0   F: rest local rotation xyzw (parent space, every kind)
//   parts, 2 texels each: bind centre xyz, 0; bind rotation xyzw
function writeSkin(skel, parts, out) {
	const n = skel.joints.length, per = 6, JOINT0 = 17, texels = JOINT0 + n * per + parts.length * 2;
	const f = new Float32Array(texels * 4);
	const idx = name => { const j = skel.byName.get(name); return j ? skel.toInternal[j.j] : -1; };
	f.set([7332, n, parts.length, 0], 0);
	f.set([idx("eye_L"), idx("eye_R"), idx("face_lid_upper_L"), idx("face_lid_upper_R")], 4);
	f.set([idx("face_lid_lower_L"), idx("face_lid_lower_R"), idx("head"), idx("neck_0")], 8);
	// the eye bone's forward axis: the bone axis that points the character's way (+Z) at bind
	const eye = skel.byName.get("eye_L");
	if (eye) { const inv = m4.invert(eye.world); const a = v3.norm(m4.dir(inv, [0, 0, 1])); f.set([...a, 0], 12); }
	const lid = skel.byName.get("face_lid_upper_L");
	if (lid) { const inv = m4.invert(lid.world); const a = v3.norm(m4.dir(inv, [1, 0, 0])); f.set([...a, 0.45], 16); }   // blink turns the lid about the character's lateral axis
	const partOfBone = new Map(); for (const p of parts) if (!partOfBone.has(p.bone)) partOfBone.set(p.bone, p);
	for (const p of parts) { f[20 + p.i] = idx(p.bone); f[44 + p.i] = p.parent; }
	// a part's own bone: the part that starts at the bone (spine_2 starts spine2, not the chest)
	const json = { format: "sgpu-ragdoll-skin-1", joints: [] };
	const kinds = { rigid: 0, twist: 1, helper: 2, free: 3 };
	let counts = { rigid: 0, twist: 0, helper: 0, free: 0 };
	for (let k = 0; k < n; k++) {
		const jt = skel.joints[skel.toCaller[k]];
		const o = (JOINT0 + k * per) * 4;
		const parentInternal = jt.parent >= 0 ? skel.toInternal[jt.parent] : -1;
		const restT = m4.point(jt.local, [0, 0, 0]), restR = q.fromMat(jt.local);
		let rec;
		if (partOfBone.has(jt.name)) {
			const p = partOfBone.get(jt.name);
			const offPos = q.rotate(q.conj(p.rot), v3.sub(m4.point(jt.world, [0, 0, 0]), p.centre)), offRot = q.norm(q.mul(q.conj(p.rot), q.fromMat(jt.world)));
			f.set([p.i, 0, -1, 0], o); f.set([...offPos, parentInternal], o + 4); f.set(offRot, o + 8); f.set([0, 0, 0, 0], o + 12);
			rec = { kind: "rigid", part: p.name }; counts.rigid++;
		} else if (TWIST[jt.name]) {
			const t = TWIST[jt.name], src = skel.byName.get(t.source);
			const parent = skel.joints[jt.parent];
			// the bone axis of the parent bone, in the parent's frame: toward the parent's main child (the next part bone)
			const childBone = parts.find(p => p.bone === parent.name) ? skel.byName.get(parts.find(p => p.bone === parent.name).end[0]) : null;
			const axisW = childBone ? v3.norm(v3.sub(m4.point(childBone.world, [0, 0, 0]), m4.point(parent.world, [0, 0, 0]))) : [1, 0, 0];
			const axisL = v3.norm(m4.dir(m4.invert(parent.world), axisW));
			const along = v3.dot(v3.sub(m4.point(jt.world, [0, 0, 0]), m4.point(parent.world, [0, 0, 0])), axisW);
			const boneLen = childBone ? v3.len(v3.sub(m4.point(childBone.world, [0, 0, 0]), m4.point(parent.world, [0, 0, 0]))) : 1;
			const fraction = Math.max(0, Math.min(1, along / boneLen));
			f.set([-1, 1, src ? skel.toInternal[src.j] : -1, fraction], o); f.set([...restT, parentInternal], o + 4); f.set(restR, o + 8); f.set([...axisL, t.mode === "child" ? 1 : -1], o + 12);
			rec = { kind: "twist", source: t.source, mode: t.mode, fraction: +fraction.toFixed(3) }; counts.twist++;
		} else if (HELPER[jt.name]) {
			const [a, b] = HELPER[jt.name], A = skel.byName.get(a), B = skel.byName.get(b);
			const qa = q.fromMat(A.world), qb = q.fromMat(B.world);
			const half = q.norm([qa[0] + qb[0], qa[1] + qb[1], qa[2] + qb[2], qa[3] + qb[3]]);   // the half-way blend at bind (nlerp, as the GPU does)
			const offRot = q.norm(q.mul(q.conj(half), q.fromMat(jt.world)));
			f.set([-1, 2, skel.toInternal[B.j], 0], o); f.set([...restT, parentInternal], o + 4); f.set(restR, o + 8); f.set(offRot, o + 12);
			rec = { kind: "helper", between: [a, b] }; counts.helper++;
		} else {
			f.set([-1, 3, -1, 0], o); f.set([...restT, parentInternal], o + 4); f.set(restR, o + 8); f.set([0, 0, 0, 0], o + 12);
			rec = { kind: "free" }; counts.free++;
		}
		f.set([...restT, 0], o + 16); f.set(restR, o + 20);
		json.joints.push({ index: k, name: jt.name, parent: parentInternal, ...rec });
	}
	for (const p of parts) { const o = (JOINT0 + n * per + p.i * 2) * 4; f.set([...p.centre, 0], o); f.set(p.rot, o + 4); }
	const header = Buffer.alloc(8); header.writeInt32LE(texels, 0); header.writeInt32LE(1, 4);
	fs.mkdirSync(out.dir, { recursive: true });
	fs.writeFileSync(outFile(out, "skin.bin"), Buffer.concat([header, Buffer.from(f.buffer)]));
	fs.writeFileSync(outFile(out, "skin.json"), JSON.stringify(json, null, 1));
	console.log(`wrote ${outName(out, "skin.bin")} (${texels} texels): ${counts.rigid} rigid, ${counts.twist} twist, ${counts.helper} helper, ${counts.free} free joints`);
}

// a primitive's positions in bind space: skinned, so what the joints say (the mesh may sit in its FBX node frame)
function bindSpacePositions(src, skel, m, p) {
	const pos = readAccessor(src, p.attributes.POSITION).array, J = readAccessor(src, p.attributes.JOINTS_0), W = readAccessor(src, p.attributes.WEIGHTS_0);
	const wmax = W.accessor.normalized ? (W.accessor.componentType === 5121 ? 255 : 65535) : 1;
	const rots = [[0, 0, 0, 1], [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], [Math.SQRT1_2, 0, 0, Math.SQRT1_2], [0, 1, 0, 0]];
	let best = null;
	for (const rot of rots) {
		let err = 0, n = 0;
		for (let v = 0; v < pos.length / 3; v++) {
			let blend = [0, 0, 0], wsum = 0;
			for (let c = 0; c < 4; c++) { const w = W.array[v * 4 + c] / wmax; if (w <= 0) continue; blend = v3.add(blend, v3.scale(m4.point(skel.joints[J.array[v * 4 + c]].world, [0, 0, 0]), w)); wsum += w; }
			if (wsum <= 0) continue;
			err += v3.len(v3.sub(q.rotate(rot, [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]), v3.scale(blend, 1 / wsum))); n++;
		}
		if (!best || err / Math.max(n, 1) < best.err) best = { rot, err: err / Math.max(n, 1) };
	}
	const out = new Float32Array(pos.length);
	for (let i = 0; i < pos.length; i += 3) { const v = q.rotate(best.rot, [pos[i], pos[i + 1], pos[i + 2]]); out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]; }
	return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// ragdoll/citizen-joints.bin: the joint model Delirium Physics reads from the game's character asset (nmrs.rs JointDef:
// rage_parent / rage_child frames, per-axis limits, flips, default effector strength / damping / muscle stiffness, max
// torques), built for the citizen. GPL-3.0 (derived from Delirium Physics; see docs/ragdoll-port.md).
//
// Delirium's joint conventions (nmrs::angles / rotation, nmdbm leg_ik / predict_knee / balance_solve):
//   a ball joint's frame has Z along the child bone (the twist axis), Y lateral, X = Y x Z; lean1 turns about Y (the
//   sagittal swing: hip flexion, spine flexion, ankle pitch), lean2 about -X (hip ab/adduction, spine side bend, the
//   ankle's yaw: the balancer writes pv.yaw * 0.5 there), twist about Z;
//   a hinge's frame has Z along the hinge axis and its single angle turns about Z; the knee flexes negative (leg_ik's
//   bend -1), the elbow positive (bodyBalance's elbow 0.9);
//   left and right frames share orientation and the right side flips lean2 and twist (targets(): flip[k]), which is what
//   the reference's `side` multipliers (+1 left, -1 right) undo.
// The frames are aligned in the bind pose (every joint's angles are zero there); the limits below are anatomical ranges
// relative to that pose, in degrees, given for the LEFT side; the right side's lean2 and twist ranges are mirrored.
const JOINT_DEFS = {
	thigh: { type: "ball", lean1: [-20, 120], lean2: [-45, 25], twist: [-35, 35], s: 12, max: [800, 300] },
	shin: { type: "hinge", range: [-140, 0], s: 12, max: [800, 0] },
	foot: { type: "ball", lean1: [-45, 25], lean2: [-20, 20], twist: [-25, 25], s: 12, max: [400, 150] },
	spine0: { type: "ball", lean1: [-25, 15], lean2: [-15, 15], twist: [-15, 15], s: 10, max: [700, 300] },
	spine1: { type: "ball", lean1: [-25, 15], lean2: [-15, 15], twist: [-15, 15], s: 10, max: [600, 250] },
	spine2: { type: "ball", lean1: [-25, 15], lean2: [-15, 15], twist: [-15, 15], s: 10, max: [500, 220] },
	chest: { type: "ball", lean1: [-25, 15], lean2: [-15, 15], twist: [-15, 15], s: 10, max: [450, 200] },
	neck: { type: "ball", lean1: [-35, 35], lean2: [-30, 30], twist: [-45, 45], s: 10, max: [150, 70] },
	head: { type: "ball", lean1: [-30, 30], lean2: [-25, 25], twist: [-30, 30], s: 10, max: [100, 50] },
	clavicle: { type: "ball", lean1: [-15, 15], lean2: [-15, 25], twist: [-10, 10], s: 10, max: [300, 120] },
	arm_upper: { type: "ball", lean1: [-90, 120], lean2: [-80, 90], twist: [-80, 80], s: 9, max: [300, 150] },
	arm_lower: { type: "hinge", range: [0, 140], s: 9, max: [250, 0] },
	hand: { type: "ball", lean1: [-60, 60], lean2: [-25, 25], twist: [-40, 40], s: 7, max: [80, 40] },
};
const jointKind = name => name.replace(/_[LR]$/, "").replace(/[0-9]$/, m => name.startsWith("spine") ? m : "");
// nmrs::rotation([twist, lean1, lean2]): swing (lean1 about Y, lean2 about -X) times twist about Z, in quarter-angle
// tangents (kv17 = 0.25)
function mrpRotation([tw, l1, l2]) {
	if (Math.hypot(tw, l1, l2) <= 0) return [0, 0, 0, 1];
	const sw = Math.hypot(l1, l2), f = 1 / (sw + 1e-10) * Math.tan(sw * 0.25);
	const a = f * l2, b = f * l1, tq = Math.tan(tw * 0.25);
	const c = 2 / (tq * tq + 1), e = 2 / (b * b + a * a + 1), c1 = c - 1, e1 = e - 1;
	return [(c * b * tq - c1 * a) * e, (c * a * tq + c1 * b) * e, e1 * c * tq, e1 * c1];
}

function writeJoints(parts, out) {
	const right = [-1, 0, 0], forward = [0, 0, 1];   // the bind pose: the citizen faces +Z, its left hand at +X
	const perp = (v, n) => v3.norm(v3.sub(v, v3.scale(n, v3.dot(v, n))));
	const rad = d => d * Math.PI / 180;
	const texels = [[7332, 2, 20, 8]];   // version 2: the part section follows the joints (texel 161 + part * 2)
	const json = { format: "sgpu-ragdoll-joints-1", conventions: "Delirium: ball Z along the child bone, Y lateral (right), lean1 about Y, lean2 about -X, twist about Z; hinge about Z; right side flips lean2 and twist", joints: [] };
	for (let j = 0; j < 20; j++) {
		const p = parts.find(x => x.i === j + 1), par = parts.find(x => x.i === p.parent);
		const key = p.name.replace(/_[LR]$/, "");
		const def = JOINT_DEFS[key] || JOINT_DEFS[jointKind(p.name)];
		if (!def) throw new Error("no joint definition for " + p.name);
		const isRight = /_R$/.test(p.name);
		const pivot = p.jointAt;
		let Fw, FwParent = null, bindAngle = 0;   // the joint frame in the world, bind pose (child side; the parent's when it differs)
		if (def.type === "hinge") {
			const upper = v3.norm(v3.sub(par.B, par.A)), lower = v3.norm(v3.sub(p.B, p.A));
			let z = v3.norm(q.rotate(par.rot, p.hingeAxis || [1, 0, 0]));
			if (key === "shin") { if (v3.dot(z, right) < 0) z = v3.scale(z, -1); }   // knee flexion turns negative about Z: Z points right
			else {   // elbow flexion turns positive: Z along upper x lower (the bind pose's own bend), else keep the build's axis
				const bend = v3.cross(upper, lower);
				if (v3.len(bend) > 1e-3 && v3.dot(bend, z) < 0) z = v3.scale(z, -1);
			}
			const x = perp(lower, z), y = v3.cross(z, x);
			Fw = q.fromBasis(x, y, z);
			// rigid::hinge_about measures the angle from the parent frame's X to the child's about Z: the parent's X runs
			// along the upper bone, so zero is the straight limb and the bind pose reads its own bend
			const xp = perp(upper, z);
			FwParent = q.fromBasis(xp, v3.cross(z, xp), z);
			bindAngle = Math.atan2(v3.dot(v3.cross(z, xp), x), v3.dot(xp, x));
		} else {
			const z = v3.norm(v3.sub(p.B, p.jointAt).map((v, k) => key === "foot" ? p.B[k] - p.A[k] : v));
			let lateral = Math.abs(v3.dot(right, z)) < 0.9 ? right : forward;
			const y = perp(lateral, z), x = v3.cross(y, z);
			Fw = q.fromBasis(x, y, z);
		}
		const mirror = r => [-r[1], -r[0]];
		let l1, l2, tw, flags;
		if (def.type === "hinge") { l1 = def.range.map(rad); l2 = [0, 0]; tw = [0, 0]; flags = 1; }
		else {
			l1 = def.lean1.map(rad); l2 = def.lean2.map(rad); tw = def.twist.map(rad);
			if (isRight) { l2 = mirror(l2); tw = mirror(tw); }
			flags = isRight ? (2 | 4) << 1 : 0;   // bit2 flip lean2, bit3 flip twist (bit1 flip lean1 never)
		}
		let rageParent = q.norm(q.mul(q.conj(par.rot), FwParent || Fw)), rageChild = q.norm(q.mul(q.conj(p.rot), Fw));
		if (def.type !== "hinge") {
			// nmrs::rage_frames: the parent frame turns by the leans' mid and the child's by the twist's, so the solver's
			// angles are relative to the limits' centre and the bind pose reads effector angle 0 (raw = -mid)
			const mid = r => (r[0] + r[1]) * 0.5;
			rageParent = q.norm(q.mul(rageParent, mrpRotation([0, mid(l1), mid(l2)])));
			rageChild = q.norm(q.mul(rageChild, mrpRotation([-mid(tw), 0, 0])));
		}
		const s = def.s, strength = s * s, damping = 2 * s, muscle = 1;
		const pp = q.rotate(q.conj(par.rot), v3.sub(pivot, par.centre)), pc = q.rotate(q.conj(p.rot), v3.sub(pivot, p.centre));
		texels.push(rageParent, rageChild, [l1[0], l1[1], l2[0], l2[1]], [tw[0], tw[1], flags, def.max[0]], [def.max[1], strength, damping, muscle], [...pp, 0], [...pc, 0], [0, 0, 0, 0]);
		json.joints.push({ joint: j, child: p.name, parent: par.name, type: def.type, bindDeg: +(bindAngle * 180 / Math.PI).toFixed(2), rageParent: rageParent.map(v => +v.toFixed(5)), rageChild: rageChild.map(v => +v.toFixed(5)),
			lean1: l1.map(v => +v.toFixed(4)), lean2: l2.map(v => +v.toFixed(4)), twist: tw.map(v => +v.toFixed(4)), flipLean2Twist: isRight && def.type !== "hinge",
			strength, damping, muscleStiffness: muscle, maxTorque: def.max });
	}
	// the parts at the zero pose (Delirium's zero_pose / zero_places and part masses): bind world rotation, centre, mass
	for (let k = 0; k < 21; k++) { const q0 = parts.find(x => x.i === k); texels.push([...q0.rot], [...q0.centre, q0.massKg]); }
	const f = new Float32Array(texels.length * 4);
	texels.forEach((t, k) => f.set(t, k * 4));
	const head = Buffer.alloc(8); head.writeInt32LE(texels.length, 0); head.writeInt32LE(1, 4);
	fs.mkdirSync(out.dir, { recursive: true });
	fs.writeFileSync(outFile(out, "joints.bin"), Buffer.concat([head, Buffer.from(f.buffer)]));
	fs.writeFileSync(outFile(out, "joints.json"), JSON.stringify(json, null, 1));
	console.log(`wrote ${outName(out, "joints.bin")} (${texels.length} texels): 20 joints, frames by Delirium's conventions`);
}

export { PARTS, TWIST, HELPER, FACE, CLIPS, TOTAL_MASS, JOINT_DEFS, v3, q, m4, readGlb, readAccessor, nodeParents, nodeLocal, nodeWorlds, GlbWriter, NC, CT,
	pngDecode, pngEncode, halve, fitTexture, skeletonOf, lodOf, resolvePoint, buildParts, writeBuild, writeSkin, writeJoints, bindSpacePositions, mrpRotation };
