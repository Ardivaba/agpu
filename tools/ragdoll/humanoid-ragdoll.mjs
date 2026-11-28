#!/usr/bin/env node
// humanoid-ragdoll.mjs — writes an authored ragdoll description (the scene-JSON format in the header of
// src/physics/physics_ragdoll.c) for a humanoid rig, from the tables of docs/ragdolls.md and the character's own
// skinned mesh.
//
//   node tools/ragdoll/humanoid-ragdoll.mjs <character.glb> [more.glb ...] --out <file.json>
//        [--mass 80] [--percentile 0.75] [--pad 0.01] [--legacy] [--scale 1] [--print]
//   Several characters on one rig: each is fitted on its own and the median of every size is written.
//
// What comes from where:
//   - which bones are parts, the joint types, limits, friction torques: the tables below (docs/ragdolls.md, "Reference
//     table"). Bones are found by name through ALIASES (UE mannequin / Synty Sidekick, Mixamo, Unity humanoid names).
//   - joint positions and bone directions: the skin's bind pose in the .glb (node world transforms).
//   - shape sizes: the vertices of each given .glb whose strongest weight is a bone of the part; a capsule's radius is
//     the --percentile of their distance to the bone line (armour spikes and shoulder pads fall outside it).
//   - masses: Dempster's segment fractions (via Winter) of --mass, no part below MIN_FRACTION of the total.
// The output holds bone names and numbers only: nothing of the model is copied into it.
//
// Conventions of the format: a part's frame is given in model space (here: at the bone's joint, model axes, so every
// joint frame below is simply a model-space orientation); a joint's limit angles are the rotation of frame2 (in the
// child) relative to frame1 (in the parent): cone = twist about the frame's X, swingY / swingZ are the half angles of
// the swing ellipse about the frame's Y and Z; hinge = rotation about the frame's Z, "min".."max". The neutral pose
// (all angles 0) is where the two frames coincide, which is NOT the bind pose: frame1 points at the middle of the
// anatomical range (a hip's cone is centred 40 degrees forward of the standing leg), frame2 along the bone as bound.
import fs from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------- tables
// role -> bone-name candidates (lower case; matched exactly, then as a suffix after ':' or '_')
const ALIASES = {
	pelvis: ["pelvis", "hips", "hip", "mixamorig:hips"], spine: ["spine_01", "spine", "spine1", "spine_1"], chest: ["spine_03", "chest", "spine2", "upperchest", "spine_02", "spine_2"],
	neck: ["neck_01", "neck"], head: ["head"],
	upperarm_l: ["upperarm_l", "leftarm", "leftupperarm", "upper_arm_l", "arm_l"], lowerarm_l: ["lowerarm_l", "leftforearm", "leftlowerarm", "lower_arm_l", "forearm_l"], hand_l: ["hand_l", "lefthand"],
	upperarm_r: ["upperarm_r", "rightarm", "rightupperarm", "upper_arm_r", "arm_r"], lowerarm_r: ["lowerarm_r", "rightforearm", "rightlowerarm", "lower_arm_r", "forearm_r"], hand_r: ["hand_r", "righthand"],
	thigh_l: ["thigh_l", "leftupleg", "leftupperleg", "upper_leg_l", "upleg_l"], calf_l: ["calf_l", "leftleg", "leftlowerleg", "lower_leg_l", "shin_l", "leg_l"], foot_l: ["foot_l", "leftfoot"],
	thigh_r: ["thigh_r", "rightupleg", "rightupperleg", "upper_leg_r", "upleg_r"], calf_r: ["calf_r", "rightleg", "rightlowerleg", "lower_leg_r", "shin_r", "leg_r"], foot_r: ["foot_r", "rightfoot"],
	ball_l: ["ball_l", "lefttoebase", "lefttoes", "toe_l", "toes_l"], ball_r: ["ball_r", "righttoebase", "righttoes", "toe_r", "toes_r"],
	middle_l: ["middle_01_l", "lefthandmiddle1", "middle_l"], middle_r: ["middle_01_r", "righthandmiddle1", "middle_r"],
};
// parts, root first, parents before children. fraction: Dempster (1955) as tabulated by Winter, Biomechanics and Motor
// Control of Human Movement, table 4.1: head + neck 0.081, thorax 0.216, abdomen 0.139, pelvis 0.142, upper arm 0.028,
// forearm 0.016, hand 0.006, thigh 0.100, shank 0.0465, foot 0.0145 (sum 1).
const PARTS = [
	{ role: "pelvis", parent: null, fraction: 0.142, shape: "across" },
	{ role: "spine", parent: "pelvis", fraction: 0.139, shape: "across" },
	{ role: "chest", parent: "spine", fraction: 0.216, shape: "across" },
	{ role: "neck", parent: "chest", fraction: 0.081, shape: "head" },   // neck + head, one part pivoting at the neck's base
	{ role: "upperarm_l", parent: "chest", fraction: 0.028, shape: "limb", to: "lowerarm_l" },
	{ role: "lowerarm_l", parent: "upperarm_l", fraction: 0.016, shape: "limb", to: "hand_l" },
	{ role: "hand_l", parent: "lowerarm_l", fraction: 0.006, shape: "hand", to: "middle_l" },
	{ role: "upperarm_r", parent: "chest", fraction: 0.028, shape: "limb", to: "lowerarm_r" },
	{ role: "lowerarm_r", parent: "upperarm_r", fraction: 0.016, shape: "limb", to: "hand_r" },
	{ role: "hand_r", parent: "lowerarm_r", fraction: 0.006, shape: "hand", to: "middle_r" },
	{ role: "thigh_l", parent: "pelvis", fraction: 0.100, shape: "limb", to: "calf_l" },
	{ role: "calf_l", parent: "thigh_l", fraction: 0.0465, shape: "limb", to: "foot_l" },
	{ role: "foot_l", parent: "calf_l", fraction: 0.02, shape: "foot", to: "ball_l" },   // raised from 0.0145: feet carry the body at a feet-first landing
	{ role: "thigh_r", parent: "pelvis", fraction: 0.100, shape: "limb", to: "calf_r" },
	{ role: "calf_r", parent: "thigh_r", fraction: 0.0465, shape: "limb", to: "foot_r" },
	{ role: "foot_r", parent: "calf_r", fraction: 0.02, shape: "foot", to: "ball_r" },   // raised from 0.0145: feet carry the body at a feet-first landing
];
const MIN_FRACTION = 0.0125;   // hands and feet are made heavier than anatomy (1 kg of 80): light end links make an iterative solver stretch
// Joint table (docs/ragdolls.md). Model axes: +Y up, +Z forward, the character's left at +X ("out" = away from the
// body's midline on that side, "fwd" = +Z, "up" = +Y, "bone" = the child bone's bind direction).
//   cone: centre = where frame1's X points, as [out, up, fwd] (normalised here), or "bone"; flex = the model axis the
//         frame's Z lies along (swingZ is the half angle of the rotation about it, swingY about the third axis)
//   hinge: the axis of the LEFT side's joint in model axes, with the sign that makes flexion positive (the elbow's is
//          measured from the rig's own run clip: near vertical in the T-pose, tipped 13 degrees); zero = the straight limb
const JOINTS = {
	spine:    { type: "cone", centre: [0, 1, 0.09], flex: [1, 0, 0], swingZ: 20, swingY: 12, twist: [-10, 10], friction: 12 },   // lumbar: flexion 25 / extension 15, side bend 12
	chest:    { type: "cone", centre: [0, 1, 0.12], flex: [1, 0, 0], swingZ: 22, swingY: 15, twist: [-18, 18], friction: 12 },   // thoracic: flexion 29 / extension 15
	neck:     { type: "cone", centre: [0, 1, 0.09], flex: [1, 0, 0], swingZ: 35, swingY: 30, twist: [-50, 50], friction: 4 },    // neck + head: flexion 40 / extension 30, side 30, turn 50
	upperarm: { type: "cone", centre: [0.87, 0, 0.5], flex: [0, 1, 0], swingZ: 75, swingY: 85, twist: [-60, 60], friction: 4 }, // centred 30 forward of straight out: 105 across the chest, 45 behind, 85 up / down
	lowerarm: { type: "hinge", axis: [0.15, -0.96, -0.22], min: 0, max: 135, friction: 3 },                                                // elbow: no hyperextension
	hand:     { type: "cone", centre: "bone", flex: [0, 0, 1], swingZ: 55, swingY: 20, twist: [-40, 40], friction: 0.8 },         // wrist flexion / extension 55, deviation 20, twist stands in for forearm pronation
	thigh:    { type: "cone", centre: [0.09, -0.77, 0.64], flex: [1, 0, 0], swingZ: 60, swingY: 35, twist: [-25, 25], friction: 9 }, // hip: centred 40 forward, 5 out: flexion 100 / extension 20, abduction 40 / adduction 30
	calf:     { type: "hinge", axis: [1, 0, 0], min: 0, max: 120, friction: 6 },                                  // knee: no hyperextension
	foot:     { type: "hinge", axis: [1, 0, 0], min: -20, max: 40, friction: 2, zeroAtBind: true },                // ankle: dorsiflexion 20, plantar flexion 40
};
const PART_DEFAULTS = { linearDamping: 0.05, angularDamping: 0.5, friction: 0.8 };

// ---------------------------------------------------------------- math
const v = {
	sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
	dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
	len: a => Math.hypot(a[0], a[1], a[2]), norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
/** quaternion (xyzw) of the frame whose X is x and whose Z is as close to zHint as a right angle to x allows */
function frame(x, zHint) {
	x = v.norm(x);
	let z = v.sub(zHint, v.mul(x, v.dot(zHint, x)));
	if (v.len(z) < 1e-4) z = v.cross(x, Math.abs(x[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
	z = v.norm(z);
	const y = v.cross(z, x);
	const m = [x, y, z];   // columns
	const tr = m[0][0] + m[1][1] + m[2][2];
	let q;
	if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m[1][2] - m[2][1]) / s, (m[2][0] - m[0][2]) / s, (m[0][1] - m[1][0]) / s, s / 4]; }
	else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; q = [s / 4, (m[1][0] + m[0][1]) / s, (m[2][0] + m[0][2]) / s, (m[1][2] - m[2][1]) / s]; }
	else if (m[1][1] > m[2][2]) { const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; q = [(m[1][0] + m[0][1]) / s, s / 4, (m[2][1] + m[1][2]) / s, (m[2][0] - m[0][2]) / s]; }
	else { const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; q = [(m[2][0] + m[0][2]) / s, (m[2][1] + m[1][2]) / s, s / 4, (m[0][1] - m[1][0]) / s]; }
	const l = Math.hypot(...q);
	return q.map(c => c / l);
}
const m4mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
function trs(t = [0, 0, 0], r = [0, 0, 0, 1], s = [1, 1, 1]) {
	const [x, y, z, w] = r;
	return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
		2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1];
}
const percentile = (a, p) => { if (!a.length) return 0; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r4 = x => +x.toFixed(4);

// ---------------------------------------------------------------- glb
function readGlb(file) {
	const buf = fs.readFileSync(file);
	if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a .glb`);
	const jsonLen = buf.readUInt32LE(12), json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
	const bin = buf.length > 28 + jsonLen ? buf.subarray(28 + jsonLen, 28 + jsonLen + buf.readUInt32LE(20 + jsonLen)) : null;
	return { json, bin };
}
function accessor(glb, index) {
	const a = glb.json.accessors[index], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type], size = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType];
	const out = new Float64Array(a.count * n);
	if (a.bufferView === undefined) return out;
	const bv = glb.json.bufferViews[a.bufferView], base = (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || size * n;
	const dv = new DataView(glb.bin.buffer, glb.bin.byteOffset, glb.bin.byteLength);
	const get = { 5120: o => dv.getInt8(o), 5121: o => dv.getUint8(o), 5122: o => dv.getInt16(o, true), 5123: o => dv.getUint16(o, true), 5125: o => dv.getUint32(o, true), 5126: o => dv.getFloat32(o, true) }[a.componentType];
	for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) out[i * n + c] = get(base + i * stride + c * size);
	return out;
}
/** the first skin: joint names, parents (joint indices), bind positions in model space; the skinned vertices with their strongest joint */
function readCharacter(file) {
	const glb = readGlb(file), J = glb.json, skin = J.skins?.[0];
	if (!skin) throw new Error(`${file}: no skin`);
	const parentNode = new Map();
	J.nodes.forEach((n, i) => (n.children || []).forEach(c => parentNode.set(c, i)));
	const worlds = new Array(J.nodes.length);
	const world = i => worlds[i] ??= (parentNode.has(i) ? m4mul(world(parentNode.get(i)), local(J.nodes[i])) : local(J.nodes[i]));
	const local = n => n.matrix ? n.matrix.slice() : trs(n.translation, n.rotation, n.scale);
	const jointOf = new Map(skin.joints.map((n, k) => [n, k]));
	const names = skin.joints.map(n => J.nodes[n].name || ""), parent = skin.joints.map(n => { let p = parentNode.get(n); while (p !== undefined && !jointOf.has(p)) p = parentNode.get(p); return p === undefined ? -1 : jointOf.get(p); });
	const pos = skin.joints.map(n => { const w = world(n); return [w[12], w[13], w[14]]; });
	// bind rotation of every joint in model space (the frame's axes as given, X and Z squared up)
	const rot = skin.joints.map(n => { const w = world(n); return frame([w[0], w[1], w[2]], [w[8], w[9], w[10]]); });
	const verts = [];   // [x, y, z, joint]
	J.nodes.forEach((n, ni) => {
		if (n.mesh === undefined || n.skin === undefined) return;
		const sk = J.skins[n.skin].joints;
		for (const prim of J.meshes[n.mesh].primitives) {
			const a = prim.attributes;
			if (a.JOINTS_0 === undefined) continue;
			const p = accessor(glb, a.POSITION), jo = accessor(glb, a.JOINTS_0), we = accessor(glb, a.WEIGHTS_0);
			for (let i = 0; i < p.length / 3; i++) { let b = 0; for (let c = 1; c < 4; c++) if (we[i * 4 + c] > we[i * 4 + b]) b = c; const k = jointOf.get(sk[jo[i * 4 + b]]); if (k !== undefined) verts.push([p[i * 3], p[i * 3 + 1], p[i * 3 + 2], k]); }
		}
	});
	return { names, parent, pos, rot, verts };
}
function findBone(names, role) {
	const lower = names.map(n => n.toLowerCase());
	for (const c of ALIASES[role] || [role]) { let i = lower.indexOf(c); if (i >= 0) return i; i = lower.findIndex(n => n.endsWith(":" + c) || n.endsWith("_" + c)); if (i >= 0) return i; }
	return -1;
}

// ---------------------------------------------------------------- build
function build(files, opt) {
	const chars = files.map(readCharacter), rig = chars[0], S = opt.scale;
	const bone = Object.fromEntries(Object.keys(ALIASES).map(r => [r, findBone(rig.names, r)]));
	const missing = PARTS.filter(p => bone[p.role] < 0).map(p => p.role);
	if (missing.length) throw new Error(`no bone found for: ${missing.join(", ")} (rig has: ${rig.names.slice(0, 40).join(" ")} ...)`);
	const P = r => v.mul(rig.pos[bone[r]], S);
	const partIndex = Object.fromEntries(PARTS.map((p, i) => [p.role, i]));
	// vertices per part: a joint belongs to the nearest part bone at or above it
	const partBones = PARTS.map(p => bone[p.role]);
	const clouds = PARTS.map(() => []);
	for (const ch of chars) {
		const own = ch === rig ? partBones : PARTS.map(p => findBone(ch.names, p.role));
		const of = ch.names.map((_, k) => { let j = k; while (j >= 0 && !own.includes(j)) j = ch.parent[j]; return j < 0 ? -1 : own.indexOf(j); });
		for (const [x, y, z, k] of ch.verts) if (of[k] >= 0) clouds[of[k]].push([x * S, y * S, z * S]);
	}
	let top = -1e9, bottom = 0;
	for (const c of clouds) for (const q of c) { if (q[1] > top) top = q[1]; if (q[1] < bottom) bottom = q[1]; }
	for (const q of rig.pos) top = Math.max(top, q[1] * S);
	const height = top - bottom;
	const pc = opt.percentile;
	const parts = PARTS.map((p, i) => {
		const o = P(p.role), cloud = clouds[i].map(q => v.sub(q, o));   // part frame: at the joint, model axes
		const side = /_r$/.test(p.role) ? -1 : 1;
		let shapes;
		if (p.shape === "limb") {
			// capsule along the bone, its line moved to the middle of the flesh, radius = percentile of the distance to it
			const end = v.sub(P(p.to), o), L = v.len(end), d = v.norm(end);
			const mid = cloud.filter(q => { const t = v.dot(q, d) / L; return t > 0.15 && t < 0.85; });
			const use = mid.length > 8 ? mid : cloud;
			let off = [0, 0, 0];
			for (const q of use) off = v.add(off, v.sub(q, v.mul(d, v.dot(q, d))));
			off = use.length ? v.mul(off, 1 / use.length) : off;
			const radius = Math.max(percentile(use.map(q => v.len(v.sub(v.sub(q, v.mul(d, v.dot(q, d))), off))), pc) || 0.06 * L, 0.12 * L);
			let r = Math.min(radius + opt.pad, 0.45 * L); const inset = r * 0.75;   // ends pulled in: neighbours overlap a little at the joint, not a lot
			r += 0; shapes = [{ shape: "capsule", radius: r4(r), start: v.add(off, v.mul(d, inset)).map(r4), end: v.add(off, v.mul(d, L - inset)).map(r4) }];
		} else if (p.shape === "across") {
			// torso segment: a capsule lying across the body (left to right), which gives the flat-ish front and back a
			// lying body rests on; the vertical extent of the segment is the capsule's diameter
			const next = PARTS.find(c => c.parent === p.role && !/arm|thigh/.test(c.role));
			const top = next ? v.sub(P(next.role), o)[1] : 0.25 * height, lo = p.role === "pelvis" ? percentile(cloud.map(q => q[1]), 0.1) : 0;
			const span = top - lo, cy = lo + span / 2;
			const band = cloud.filter(q => q[1] > lo && q[1] < top);
			const cz = band.length ? band.reduce((s, q) => s + q[2], 0) / band.length : 0;
			const depth = band.length ? percentile(band.map(q => Math.abs(q[2] - cz)), pc) : 0.1 * height;
			const r = Math.min(Math.max(span * 0.5, depth + opt.pad), span * 0.56) * 0.98, halfW = Math.max(percentile(band.map(q => Math.abs(q[0])), 0.95) || 0.1 * height, r + 0.01);
			const limit = p.role === "chest" ? Math.abs(P("upperarm_l")[0] - o[0]) * 0.95 : halfW;   // shoulder pads are not torso
			const w = Math.max(Math.min(halfW, limit) - r, 0.01);
			shapes = [{ shape: "capsule", radius: r4(r), start: [r4(-w), r4(cy), r4(cz)], end: [r4(w), r4(cy), r4(cz)] }];
		} else if (p.shape === "head") {
			const h = v.sub(P("head"), o), skull = cloud.filter(q => q[1] > h[1]);
			const topY = skull.length ? percentile(skull.map(q => q[1]), 0.9) : h[1] + 0.13 * height;
			const cz = skull.length ? skull.reduce((s, q) => s + q[2], 0) / skull.length : h[2];
			const r = Math.min(skull.length ? percentile(skull.map(q => Math.hypot(q[0], q[2] - cz)), pc) : 1, (topY - h[1]) * 0.55, 0.07 * height);
			shapes = [{ shape: "sphere", radius: r4(r), center: [0, r4(topY - r), r4(cz)] },
				{ shape: "capsule", radius: r4(r * 0.55), start: [0, r4(r * 0.3), r4(h[2] * 0.3)], end: [0, r4(Math.max(h[1], r * 0.4)), r4(h[2])] }];
		} else if (p.shape === "hand") {
			const d = v.norm(v.sub(P(p.to), o)), far = percentile(cloud.map(q => v.dot(q, d)), 0.9) || 0.1 * height * 0.5;
			const r = Math.max(Math.min(far * 0.3, 0.05), 0.025);
			shapes = [{ shape: "capsule", radius: r4(r), start: v.mul(d, r * 0.6).map(r4), end: v.mul(d, Math.max(far - r, r)).map(r4) }];
		} else {   // foot: a box from the heel to the toes, its bottom on the sole
			const xs = cloud.map(q => q[0]), ys = cloud.map(q => q[1]), zs = cloud.map(q => q[2]);
			const lo = cloud.length ? [percentile(xs, 0.05), percentile(ys, 0.02), percentile(zs, 0.03)] : [-0.05, -o[1], -0.07];
			const hi = cloud.length ? [percentile(xs, 0.95), Math.min(percentile(ys, 0.9), 0.02), percentile(zs, 0.97)] : [0.05, 0, 0.18];
			shapes = [{ shape: "box", size: v.sub(hi, lo).map(r4), center: v.mul(v.add(lo, hi), 0.5).map(r4), rotation: [0, 0, 0, 1] }];
		}
		return { bone: rig.names[bone[p.role]], position: o.map(r4), rotation: [0, 0, 0, 1], mass: 0, ...PART_DEFAULTS, shapes, _side: side };
	});
	// masses
	const fr = PARTS.map(p => Math.max(p.fraction, MIN_FRACTION)), sum = fr.reduce((a, b) => a + b, 0);
	parts.forEach((p, i) => { p.mass = +(opt.mass * fr[i] / sum).toFixed(2); });
	// joints
	const joints = [];
	PARTS.forEach((p, i) => {
		if (!p.parent) return;
		const key = p.role.replace(/_[lr]$/, ""), T = JOINTS[key === "neck" ? "neck" : key], side = parts[i]._side;
		const ax = a => [a[0] * side, a[1], a[2]];   // [out, up, fwd] -> model axes
		const at = P(p.role), parentAt = P(p.parent);
		const childDir = p.to ? v.norm(v.sub(P(p.to), at)) : key === "neck" ? v.norm(v.sub(P("head"), at)) : [0, 1, 0];
		const parentDir = v.norm(v.sub(at, parentAt));
		const j = { type: T.type, parent: partIndex[p.parent], child: i, name: p.role };
		let f1, f2;
		if (T.type === "hinge") {
			// Z = the hinge axis (flexion positive), given for the left side in model axes; a rotation axis mirrors to the
			// right side as (x, -y, -z): the knees share +X, the elbows' near-vertical axes are opposite
			const axis = v.norm([T.axis[0], T.axis[1] * side, T.axis[2] * side]);
			const fq = (x) => frame(v.cross(v.cross(axis, x), axis), axis);   // X = the bone, squared to the axis
			f2 = fq(childDir);
			f1 = T.zeroAtBind ? f2 : fq(parentDir);
			Object.assign(j, { min: T.min, max: T.max });
		} else {
			const flex = T.flex, centre = T.centre === "bone" ? childDir : v.norm(ax(T.centre));
			f1 = frame(centre, flex);
			f2 = frame(childDir, flex);
			Object.assign(j, { swingY: T.swingY, swingZ: T.swingZ, twistMin: T.twist[0], twistMax: T.twist[1] });
		}
		j.frame1 = { position: v.sub(at, parentAt).map(r4), rotation: f1.map(r4) };
		j.frame2 = { position: [0, 0, 0], rotation: f2.map(r4) };
		j.friction = T.friction;
		// a drive toward the animated pose: off until animation as code turns it on (pose.Ragdoll(mask, weight, drive))
		Object.assign(j, { driveFrequency: 8, driveDamping: 1, driveMaxTorque: 12 * T.friction });
		if (opt.legacy) {   // the format before hinges with their own range and elliptical cones
			if (T.type === "hinge") { j.twistMin = T.min; j.twistMax = T.max; delete j.min; delete j.max; }
			else { j.type = "ball"; j.swing = Math.max(T.swingY, T.swingZ); delete j.swingY; delete j.swingZ; }
			delete j.friction; delete j.driveFrequency; delete j.driveDamping; delete j.driveMaxTorque;
		}
		joints.push(j);
	});
	parts.forEach(p => delete p._side);
	return { desc: { space: "sgpu", selfCollision: true, mass: opt.mass, parts, joints }, height, rig, bone };
}

// ---------------------------------------------------------------- main
export { ALIASES, PARTS, JOINTS, v, frame, readCharacter, findBone, build };
import { pathToFileURL } from "node:url";
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
const args = process.argv.slice(2), files = [], opt = { pad: 0.01, mass: 80, percentile: 0.75, legacy: false, scale: 1, out: null, print: false };
for (let i = 0; i < args.length; i++) {
	const a = args[i];
	if (a === "--out") opt.out = args[++i]; else if (a === "--mass") opt.mass = +args[++i]; else if (a === "--percentile") opt.percentile = +args[++i];
	else if (a === "--pad") opt.pad = +args[++i]; else if (a === "--scale") opt.scale = +args[++i]; else if (a === "--legacy") opt.legacy = true; else if (a === "--print") opt.print = true; else files.push(a);
}
if (!files.length) { console.error("usage: humanoid-ragdoll.mjs <character.glb> [more.glb ...] --out <file.json> [--mass 80] [--percentile 0.75] [--legacy] [--scale 1] [--print]"); process.exit(1); }
// one fit per character, then the median of every number: one bulky body or one suit of armour does not set the size
const fits = files.map(f => build([f], opt)), { desc, height } = fits[0];
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
if (fits.length > 1) desc.parts.forEach((p, i) => p.shapes.forEach((sh, k) => { for (const key of Object.keys(sh)) {
	const vals = fits.map(f => f.desc.parts[i].shapes[k][key]);
	if (typeof sh[key] === "number") sh[key] = r4(median(vals)); else if (Array.isArray(sh[key]) && key !== "rotation") sh[key] = sh[key].map((_, c) => r4(median(vals.map(x => x[c]))));
} }));
if (opt.print || !opt.out) {
	console.log(`height ${height.toFixed(3)} m, ${desc.parts.length} parts, ${desc.joints.length} joints, ${desc.parts.reduce((s, p) => s + p.mass, 0).toFixed(1)} kg`);
	for (const p of desc.parts) console.log(`  ${p.bone.padEnd(14)} ${String(p.mass).padStart(6)} kg  ` + p.shapes.map(s => s.shape === "capsule" ? `capsule r ${s.radius} len ${v.len(v.sub(s.end, s.start)).toFixed(3)}` : s.shape === "sphere" ? `sphere r ${s.radius}` : `box ${s.size.join(" x ")}`).join(" + "));
	for (const j of desc.joints) console.log(`  ${j.name.padEnd(14)} ${j.type.padEnd(5)} ` + (j.min !== undefined ? `${j.min}..${j.max}` : j.swingY !== undefined ? `swingY ${j.swingY} swingZ ${j.swingZ} twist ${j.twistMin}..${j.twistMax}` : `swing ${j.swing} twist ${j.twistMin}..${j.twistMax}`));
}
if (opt.out) {
	const text = "{\n" + `\t"space": "sgpu", "selfCollision": true, "mass": ${desc.mass},\n\t"parts": [\n` + desc.parts.map(p => "\t\t" + JSON.stringify(p)).join(",\n") + "\n\t],\n\t\"joints\": [\n" + desc.joints.map(j => "\t\t" + JSON.stringify(j)).join(",\n") + "\n\t]\n}\n";
	fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
	fs.writeFileSync(opt.out, text);
	console.log(`wrote ${opt.out}`);
}
}
