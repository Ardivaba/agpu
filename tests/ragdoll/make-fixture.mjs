#!/usr/bin/env node
// make-fixture.mjs — writes tests/ragdoll/fixture/humanoid.glb: a self-made 1.8 m humanoid (no licensed content) for the
// ragdoll tests. A T-pose skeleton with the UE / Synty Sidekick bone names (+Y up, +Z forward, the character's left at
// +X), clavicles, a three-joint spine, fingers (so the hands are found by structure), toes, two twist bones and an IK
// helper (which the generators must skip), and a rigid skinned mesh: a box per bone, sized like a person.
//
//   node tests/ragdoll/make-fixture.mjs [out.glb]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_OUT = path.join(HERE, "fixture", "humanoid.glb");

// name, parent, model-space joint position
const J = [];
const add = (name, parent, pos) => { J.push({ name, parent: parent === null ? -1 : J.findIndex(j => j.name === parent), pos }); };
add("root", null, [0, 0, 0]);
add("pelvis", "root", [0, 1.0, 0]);
add("spine_01", "pelvis", [0, 1.1, -0.01]);
add("spine_02", "spine_01", [0, 1.22, -0.015]);
add("spine_03", "spine_02", [0, 1.34, -0.01]);
add("neck_01", "spine_03", [0, 1.53, -0.01]);
add("head", "neck_01", [0, 1.62, 0.01]);
for (const [s, x] of [["l", 1], ["r", -1]]) {
	add(`clavicle_${s}`, "spine_03", [0.03 * x, 1.47, 0.01]);
	add(`upperarm_${s}`, `clavicle_${s}`, [0.18 * x, 1.45, -0.01]);
	add(`upperarm_twist_01_${s}`, `upperarm_${s}`, [0.3 * x, 1.45, -0.01]);
	add(`lowerarm_${s}`, `upperarm_${s}`, [0.46 * x, 1.45, -0.02]);
	add(`lowerarm_twist_01_${s}`, `lowerarm_${s}`, [0.6 * x, 1.45, -0.02]);
	add(`hand_${s}`, `lowerarm_${s}`, [0.72 * x, 1.45, -0.02]);
	add(`thumb_01_${s}`, `hand_${s}`, [0.76 * x, 1.44, 0.03]);
	add(`thumb_02_${s}`, `thumb_01_${s}`, [0.8 * x, 1.44, 0.05]);
	add(`index_01_${s}`, `hand_${s}`, [0.81 * x, 1.45, 0.01]);
	add(`index_02_${s}`, `index_01_${s}`, [0.86 * x, 1.45, 0.01]);
	add(`middle_01_${s}`, `hand_${s}`, [0.82 * x, 1.45, -0.02]);
	add(`middle_02_${s}`, `middle_01_${s}`, [0.87 * x, 1.45, -0.02]);
	add(`pinky_01_${s}`, `hand_${s}`, [0.8 * x, 1.45, -0.05]);
	add(`thigh_${s}`, "pelvis", [0.1 * x, 0.95, 0]);
	add(`calf_${s}`, `thigh_${s}`, [0.1 * x, 0.52, 0.01]);
	add(`foot_${s}`, `calf_${s}`, [0.1 * x, 0.09, -0.02]);
	add(`ball_${s}`, `foot_${s}`, [0.1 * x, 0.025, 0.12]);
	add(`ik_foot_${s}`, "root", [0.1 * x, 0.09, -0.02]);
}
const idx = n => J.findIndex(j => j.name === n);

// boxes: bone, centre, half extents (model axes)
const B = [];
const box = (bone, c, h) => B.push({ j: idx(bone), c, h });
box("pelvis", [0, 0.98, 0], [0.16, 0.1, 0.11]);
box("spine_01", [0, 1.16, -0.01], [0.15, 0.07, 0.1]);
box("spine_02", [0, 1.28, -0.01], [0.16, 0.07, 0.11]);
box("spine_03", [0, 1.42, -0.01], [0.18, 0.09, 0.12]);
box("neck_01", [0, 1.57, 0], [0.05, 0.05, 0.05]);
box("head", [0, 1.71, 0.02], [0.08, 0.1, 0.1]);
for (const [s, x] of [["l", 1], ["r", -1]]) {
	box(`clavicle_${s}`, [0.1 * x, 1.46, 0], [0.07, 0.05, 0.06]);
	box(`upperarm_${s}`, [0.32 * x, 1.45, -0.01], [0.14, 0.05, 0.05]);
	box(`lowerarm_${s}`, [0.59 * x, 1.45, -0.02], [0.13, 0.04, 0.04]);
	box(`hand_${s}`, [0.79 * x, 1.45, -0.01], [0.08, 0.02, 0.05]);
	box(`thigh_${s}`, [0.1 * x, 0.74, 0], [0.075, 0.21, 0.075]);
	box(`calf_${s}`, [0.1 * x, 0.31, 0], [0.055, 0.21, 0.055]);
	box(`foot_${s}`, [0.1 * x, 0.045, 0.04], [0.045, 0.045, 0.12]);
}

export function makeFixture(out = FIXTURE_OUT) {
	// mesh: per box 24 vertices (4 per face, flat normals), weight 1 to its bone
	const P = [], N = [], UV = [], JN = [], W = [], I = [];
	for (const b of B) {
		for (let f = 0; f < 6; f++) {
			const ax = f >> 1, sg = f & 1 ? -1 : 1, u = (ax + 1) % 3, v = (ax + 2) % 3, base = P.length / 3;
			for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
				const p = [0, 0, 0], n = [0, 0, 0];
				p[ax] = sg; p[u] = a; p[v] = c * sg; n[ax] = sg;
				P.push(...p.map((q, k) => b.c[k] + q * b.h[k])); N.push(...n); UV.push((a + 1) / 2, (c + 1) / 2); JN.push(b.j, 0, 0, 0); W.push(1, 0, 0, 0);
			}
			I.push(base, base + 1, base + 2, base, base + 2, base + 3);
		}
	}
	const nodes = J.map((j, k) => {
		const pp = j.parent >= 0 ? J[j.parent].pos : [0, 0, 0];
		const kids = J.map((c, i) => (c.parent === k ? i : -1)).filter(i => i >= 0);
		return { name: j.name, translation: j.pos.map((v, i) => +(v - pp[i]).toFixed(6)), ...(kids.length ? { children: kids } : {}) };
	});
	const meshNode = nodes.length;
	nodes.push({ name: "humanoid", mesh: 0, skin: 0 });
	const ibm = J.flatMap(j => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -j.pos[0], -j.pos[1], -j.pos[2], 1]);
	// binary: positions, normals, uv, joints (u16), weights, indices (u32), inverse binds
	const chunks = [];
	let off = 0;
	const views = [], accessors = [];
	const push = (arr, Type, comp, type, count, target, minmax) => {
		const buf = Buffer.from(new Type(arr).buffer);
		const pad = (4 - (buf.length % 4)) % 4;
		chunks.push(buf, Buffer.alloc(pad));
		views.push({ buffer: 0, byteOffset: off, byteLength: buf.length, ...(target ? { target } : {}) });
		accessors.push({ bufferView: views.length - 1, componentType: comp, count, type, ...(minmax ?? {}) });
		off += buf.length + pad;
		return accessors.length - 1;
	};
	const lo = [0, 1, 2].map(k => Math.min(...P.filter((_, i) => i % 3 === k))), hi = [0, 1, 2].map(k => Math.max(...P.filter((_, i) => i % 3 === k)));
	const nv = P.length / 3;
	const aP = push(P, Float32Array, 5126, "VEC3", nv, 34962, { min: lo, max: hi });
	const aN = push(N, Float32Array, 5126, "VEC3", nv, 34962);
	const aUV = push(UV, Float32Array, 5126, "VEC2", nv, 34962);
	const aJ = push(JN, Uint16Array, 5123, "VEC4", nv, 34962);
	const aW = push(W, Float32Array, 5126, "VEC4", nv, 34962);
	const aI = push(I, Uint32Array, 5125, "SCALAR", I.length, 34963);
	const aB = push(ibm, Float32Array, 5126, "MAT4", J.length);
	const bin = Buffer.concat(chunks);
	const gltf = {
		asset: { version: "2.0", generator: "tests/ragdoll/make-fixture.mjs" },
		scene: 0, scenes: [{ nodes: [0, meshNode] }], nodes,
		meshes: [{ name: "humanoid", primitives: [{ attributes: { POSITION: aP, NORMAL: aN, TEXCOORD_0: aUV, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aI, material: 0 }] }],
		materials: [{ name: "skin", pbrMetallicRoughness: { baseColorFactor: [0.75, 0.62, 0.52, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
		skins: [{ joints: J.map((_, k) => k), inverseBindMatrices: aB, skeleton: 0 }],
		buffers: [{ byteLength: bin.length }], bufferViews: views, accessors,
	};
	let json = Buffer.from(JSON.stringify(gltf));
	json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
	const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
	head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
	jh.writeUInt32LE(json.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
	bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
	fs.mkdirSync(path.dirname(out), { recursive: true });
	fs.writeFileSync(out, Buffer.concat([head, jh, json, bh, bin]));
	return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(`wrote ${makeFixture(process.argv[2] ?? FIXTURE_OUT)}`);
