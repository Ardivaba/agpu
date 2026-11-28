// mixamo-clips.mjs — Mixamo's animations on the Sidekick characters, with a side-by-side preview to tune them by.
//
//   node examples/synty/tools/mixamo-clips.mjs --preview <source.glb | folder of .fbx / .glb> [--out <dir>] [--body moderncivilian_04] [--clip name]
//
// A Mixamo clip moves Mixamo's skeleton (mixamorig:Hips, Spine, Spine1, Spine2, Neck, Head, Left/Right Shoulder, Arm,
// ForeArm, Hand, UpLeg, Leg, Foot, ToeBase, three joints a finger), which is not the Sidekick characters': other bone
// lengths, other rest directions, other axes inside every bone. So nothing is copied bone to bone. Per frame and per
// mapped bone, the turn the Mixamo bone has made away from its own rest, in the world, is given to the character's
// bone on top of a rest alignment (the least turn that points the character's bone the way Mixamo's points at rest:
// both stand in a T, a few degrees apart). The hips move as Mixamo's do, scaled by the two hip heights. Then the legs
// are put right: the character's shins and thighs are not Mixamo's lengths, so each ankle is brought back to where
// Mixamo's is (scaled the same way) by turning the thigh and the shin about the knee's own plane, the foot keeping its
// turn. That is what keeps feet from sliding and from sinking. The skin is not touched: the character's own weights
// deform it, as with every other clip.
//
// --preview renders both at once, frame for frame: Mixamo's own mesh where the source has one (a stick figure of its
// bones where it does not: clips downloaded "without skin"), and the character. Per clip it writes <out>/<clip>.mp4
// and <out>/<clip>.png, a strip of eight frames, source over character.
// FBXs are turned into glbs by Blender first (tools/blender-clip.py).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { v3, q, m4, readGlb, readAccessor, pngDecode, pngEncode } from "../../island-gs/tools/ragdoll-lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..");
const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const BLENDER = option("--blender", process.env.BLENDER || "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe");
const FFMPEG = path.join(root, "..", "..", ".toolchain", "ffmpeg", "bin", "ffmpeg.exe");

// the character's bone (as tools/synty-character.mjs names them) -> Mixamo's, and the bone each points at
const side = (ours, theirs) => [["_L", "Left"], ["_R", "Right"]].map(([a, b]) => [ours + a, b + theirs]);
const FINGERS = [["thumb", "Thumb"], ["index", "Index"], ["middle", "Middle"], ["ring", "Ring"], ["pinky", "Pinky"]];
export const BONES = new Map([
	["pelvis", "Hips"], ["spine_0", "Spine"], ["spine_1", "Spine1"], ["spine_2", "Spine2"], ["neck_0", "Neck"], ["head", "Head"],
	...side("clavicle", "Shoulder"), ...side("arm_upper", "Arm"), ...side("arm_lower", "ForeArm"), ...side("hand", "Hand"),
	...side("leg_upper", "UpLeg"), ...side("leg_lower", "Leg"), ...side("ankle", "Foot"), ...side("ball", "ToeBase"),
	...FINGERS.flatMap(([a, b]) => [0, 1, 2].flatMap(k => side(`finger_${a}_${k}`, `Hand${b}${k + 1}`))),
]);
const TOWARD = { pelvis: "spine_0", spine_0: "spine_1", spine_1: "spine_2", spine_2: "neck_0", neck_0: "head" };
for (const s of ["_L", "_R"]) {
	Object.assign(TOWARD, { ["clavicle" + s]: "arm_upper" + s, ["arm_upper" + s]: "arm_lower" + s, ["arm_lower" + s]: "hand" + s, ["hand" + s]: "finger_middle_0" + s,
		["leg_upper" + s]: "leg_lower" + s, ["leg_lower" + s]: "ankle" + s, ["ankle" + s]: "ball" + s });
	for (const [a] of FINGERS) { TOWARD[`finger_${a}_0${s}`] = `finger_${a}_1${s}`; TOWARD[`finger_${a}_1${s}`] = `finger_${a}_2${s}`; }
}

// ---------------------------------------------------------------- a glb's skeleton, posed
function rigOf(glb) {
	const J = glb.json, parent = new Map();
	J.nodes.forEach((n, i) => { for (const c of n.children || []) parent.set(c, i); });
	const short = name => (name || "").replace(/^mixamorig\d*:?/, "");
	const byName = new Map(J.nodes.map((n, i) => [short(n.name), i]));
	return { glb, J, parent, byName, short };
}
function tracksOf(glb, anim) {
	const tracks = new Map();
	let dur = 0;
	for (const ch of anim.channels) {
		if (ch.target.path !== "translation" && ch.target.path !== "rotation") continue;
		const s = anim.samplers[ch.sampler], times = readAccessor(glb, s.input).array, values = readAccessor(glb, s.output).array;
		dur = Math.max(dur, times[times.length - 1]);
		(tracks.get(ch.target.node) ?? tracks.set(ch.target.node, {}).get(ch.target.node))[ch.target.path] = { times, values };
	}
	return { tracks, dur };
}
function sample(track, t, n) {
	const { times, values } = track, k = times.length;
	if (k === 1 || t <= times[0]) return Array.from(values.subarray(0, n));
	if (t >= times[k - 1]) return Array.from(values.subarray((k - 1) * n, k * n));
	let lo = 0, hi = k - 1;
	while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
	const a = values.subarray(lo * n, lo * n + n), b = values.subarray(hi * n, hi * n + n), w = (t - times[lo]) / (times[hi] - times[lo]);
	if (n === 4) { const flip = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return q.norm([0, 1, 2, 3].map(c => a[c] + (flip * b[c] - a[c]) * w)); }
	return [0, 1, 2].map(c => a[c] + (b[c] - a[c]) * w);
}
/** World matrices of a rig's nodes at a time of a clip (tracks null: at rest), found as they are asked for. */
function posed(rig, tracks, t) {
	const W = new Array(rig.J.nodes.length);
	const at = i => {
		if (W[i]) return W[i];
		const n = rig.J.nodes[i], tr = tracks?.get(i);
		const local = n.matrix && !tr ? n.matrix : m4.trs(tr?.translation ? sample(tr.translation, t, 3) : n.translation || [0, 0, 0], tr?.rotation ? sample(tr.rotation, t, 4) : n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]);
		return W[i] = rig.parent.has(i) ? m4.mul(at(rig.parent.get(i)), local) : local;
	};
	return at;
}
const pos = M => [M[12], M[13], M[14]];
function between(a, b) {
	const d = v3.dot(a, b);
	if (d < -0.999999) { let ax = v3.cross([1, 0, 0], a); if (v3.len(ax) < 1e-6) ax = v3.cross([0, 1, 0], a); ax = v3.norm(ax); return [ax[0], ax[1], ax[2], 0]; }
	const c = v3.cross(a, b);
	return q.norm([c[0], c[1], c[2], 1 + d]);
}

// ---------------------------------------------------------------- the retarget
/**
 * A Mixamo clip on the character: per frame at `rate`, the world rotation and position of every joint of ours
 * (worlds[f][joint] = { r, p }), from which the clip's local tracks and the preview's skinning both come.
 */
/** The character's joints as the retarget wants them, from a glb's rig: names, parents, where each rests. */
export function jointsOf(ours) {
	const joints = ours.J.skins[0].joints, jointOf = new Map(joints.map((node, j) => [node, j]));
	const restAt = posed(ours, null, 0);
	return { name: joints.map(node => ours.J.nodes[node].name),
		parentOf: joints.map(node => { for (let p = ours.parent.get(node); p !== undefined; p = ours.parent.get(p)) if (jointOf.has(p)) return jointOf.get(p); return -1; }),
		rest: joints.map(node => { const M = restAt(node); return { r: q.fromMat(M), p: pos(M) }; }) };
}
export function retarget(ours, theirs, anim, rate, { feet = true } = {}) {
	const { tracks, dur } = tracksOf(theirs.glb, anim);
	const { name, parentOf, rest } = ours.name ? ours : jointsOf(ours);
	const joints = name, index = new Map(name.map((n, j) => [n, j]));
	const order = []; { const seen = new Set(); const visit = j => { if (seen.has(j)) return; if (parentOf[j] >= 0) visit(parentOf[j]); seen.add(j); order.push(j); }; joints.forEach((_, j) => visit(j)); }
	const localT = joints.map((_, j) => parentOf[j] < 0 ? rest[j].p : q.rotate(q.conj(rest[parentOf[j]].r), v3.sub(rest[j].p, rest[parentOf[j]].p)));
	const localR = joints.map((_, j) => parentOf[j] < 0 ? rest[j].r : q.norm(q.mul(q.conj(rest[parentOf[j]].r), rest[j].r)));
	const srcRest = posed(theirs, null, 0);
	const srcNode = name.map(n => BONES.has(n) ? theirs.byName.get(BONES.get(n)) : undefined);
	// the rest alignment: our bone pointed the way theirs points at rest
	const dirOurs = j => { const to = index.get(TOWARD[name[j]]); return to === undefined ? null : v3.norm(v3.sub(rest[to].p, rest[j].p)); };
	const dirTheirs = j => { const to = index.get(TOWARD[name[j]]); const a = srcNode[j], b = to === undefined ? undefined : srcNode[to]; return a === undefined || b === undefined ? null : v3.norm(v3.sub(pos(srcRest(b)), pos(srcRest(a)))); };
	const align = name.map((n, j) => { if (srcNode[j] === undefined) return null; const a = dirOurs(j), b = dirTheirs(j); return a && b ? between(a, b) : [0, 0, 0, 1]; });
	const srcRestInv = srcNode.map(node => node === undefined ? null : q.conj(q.fromMat(srcRest(node))));
	const pelvis = index.get("pelvis"), hips = srcNode[pelvis];
	if (hips === undefined) throw new Error("the source has no Hips: not a Mixamo skeleton");
	const ratio = rest[pelvis].p[1] / pos(srcRest(hips))[1];
	const legs = ["_L", "_R"].map(s => ({ hip: index.get("leg_upper" + s), knee: index.get("leg_lower" + s), ankle: index.get("ankle" + s), ball: index.get("ball" + s) }));

	const frames = Math.max(2, Math.ceil(dur * rate - 1e-6) + 1), worlds = [];
	for (let f = 0; f < frames; f++) {
		const t = Math.min(f / rate, dur), at = posed(theirs, tracks, t), W = new Array(joints.length);
		const forward = from => {
			for (const j of order) {
				if (from !== undefined && !from.has(j)) continue;
				const par = parentOf[j];
				let r;
				if (W[j]?.fixed) r = W[j].r;
				else if (align[j]) r = q.norm(q.mul(q.mul(q.fromMat(at(srcNode[j])), srcRestInv[j]), q.mul(align[j], rest[j].r)));
				else r = par < 0 ? rest[j].r : q.norm(q.mul(W[par].r, localR[j]));
				const p = j === pelvis ? v3.scale(pos(at(hips)), ratio) : par < 0 ? rest[j].p : v3.add(W[par].p, q.rotate(W[par].r, localT[j]));
				W[j] = { r, p, fixed: W[j]?.fixed };
			}
		};
		forward();
		if (feet) for (const leg of legs) {
			// the ankle where Mixamo's is; the knee stays in the plane it bends in
			const H = W[leg.hip].p, K = W[leg.knee].p, A = W[leg.ankle].p;
			const target = v3.scale(pos(at(srcNode[leg.ankle])), ratio);
			const l1 = v3.len(v3.sub(K, H)), l2 = v3.len(v3.sub(A, K));
			let to = v3.sub(target, H), d = v3.len(to);
			d = Math.min(Math.max(d, Math.abs(l1 - l2) + 1e-4), l1 + l2 - 1e-4);
			to = v3.scale(v3.norm(to), d);
			const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), out = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
			const axis = v3.norm(to);
			let pole = v3.sub(v3.sub(K, H), v3.scale(axis, v3.dot(v3.sub(K, H), axis)));
			if (v3.len(pole) < 1e-5) pole = [0, 0, 1];
			const knee = v3.add(H, v3.add(v3.scale(axis, along), v3.scale(v3.norm(pole), out)));
			const footTurn = W[leg.ankle].r, toeTurn = leg.ball !== undefined ? W[leg.ball].r : null;
			W[leg.hip] = { r: q.norm(q.mul(between(v3.norm(v3.sub(K, H)), v3.norm(v3.sub(knee, H))), W[leg.hip].r)), p: H, fixed: true };
			W[leg.knee] = { r: q.norm(q.mul(between(v3.norm(v3.sub(A, K)), v3.norm(v3.sub(v3.add(H, to), knee))), W[leg.knee].r)), p: knee, fixed: true };
			W[leg.ankle] = { r: footTurn, p: v3.add(H, to), fixed: true };
			if (toeTurn) W[leg.ball] = { r: toeTurn, p: W[leg.ball].p, fixed: true };
		}
		if (feet) forward();
		worlds.push(W);
	}
	return { name, parentOf, order, rest, worlds, frames, dur, rate, ratio, mapped: align.filter(Boolean).length };
}
/** The clip as tools/synty-character.mjs's records: local rotations per joint, the pelvis's local translation. */
export function clipRecord(rt, clipName) {
	const n = rt.name.length, rots = rt.name.map(() => new Float32Array(rt.frames * 4)), pelvisT = new Float32Array(rt.frames * 3), times = new Float32Array(rt.frames);
	const pelvis = rt.name.indexOf("pelvis");
	for (let f = 0; f < rt.frames; f++) {
		times[f] = Math.min(f / rt.rate, rt.dur);
		const W = rt.worlds[f];
		for (let j = 0; j < n; j++) {
			const par = rt.parentOf[j];
			rots[j].set(q.canon(par < 0 ? W[j].r : q.norm(q.mul(q.conj(W[par].r), W[j].r))), f * 4);
			if (j === pelvis) pelvisT.set(par < 0 ? W[j].p : q.rotate(q.conj(W[par].r), v3.sub(W[j].p, W[par].p)), f * 3);
		}
	}
	for (const r of rots) for (let f = 1; f < rt.frames; f++) { const a = f * 4 - 4, b = f * 4; if (r[a] * r[b] + r[a + 1] * r[b + 1] + r[a + 2] * r[b + 2] + r[a + 3] * r[b + 3] < 0) for (let c = 0; c < 4; c++) r[b + c] = -r[b + c]; }
	return { name: clipName, frames: rt.frames, dur: rt.dur, times, rots, pelvisT, driven: rt.name.map(() => true) };
}

/**
 * Mixamo clips for the game (tools/sidekick-clips.mjs asks for them by file name): each FBX found in one of dirs is
 * turned into a glb once (kept in cache) and retargeted onto joints (jointsOf's shape) at rate. [{ file name: record }]
 */
export function mixamoClips(joints, names, rate, { dirs, cache, blender = BLENDER }) {
	fs.mkdirSync(cache, { recursive: true });
	const out = new Map();
	for (const name of names) {
		const glbFile = path.join(cache, name.replace(/[^\w.-]+/g, "_") + ".glb");
		if (!fs.existsSync(glbFile)) {
			const fbx = dirs.map(d => path.join(d, name + ".fbx")).find(f => fs.existsSync(f));
			if (!fbx) throw new Error(`Mixamo clip missing: "${name}.fbx" is in none of ${dirs.join(", ")}`);
			execFileSync(blender, ["-b", "--python", path.join(here, "blender-clip.py"), "--", cache, fbx], { stdio: "ignore" });
			fs.renameSync(path.join(cache, name + ".glb"), glbFile);
		}
		const theirs = rigOf(readGlb(glbFile));
		out.set(name, clipRecord(retarget(joints, theirs, theirs.J.animations[0], rate), name));
	}
	return out;
}

// ---------------------------------------------------------------- the preview
const VIEW = { w: 420, h: 560, yaw: 0.5, scale: 250 };
function meshesOf(rig) {
	const out = [];
	rig.J.nodes.forEach((n, node) => {
		if (n.mesh === undefined || n.skin === undefined) return;
		const skin = rig.J.skins[n.skin], ibm = readAccessor(rig.glb, skin.inverseBindMatrices).array;
		for (const p of rig.J.meshes[n.mesh].primitives) {
			if (p.attributes.JOINTS_0 === undefined) continue;
			const W = readAccessor(rig.glb, p.attributes.WEIGHTS_0), wmax = W.accessor.normalized ? (W.accessor.componentType === 5121 ? 255 : 65535) : 1;
			out.push({ node, skin, ibm, position: readAccessor(rig.glb, p.attributes.POSITION).array, joints: readAccessor(rig.glb, p.attributes.JOINTS_0).array, weights: W.array, wmax,
				uv: p.attributes.TEXCOORD_0 !== undefined ? readAccessor(rig.glb, p.attributes.TEXCOORD_0).array : null, indices: readAccessor(rig.glb, p.indices).array, material: p.material });
		}
	});
	return out;
}
function draw(image, ox, positions, indices, colour) {
	const { w, h, yaw, scale } = VIEW, c = Math.cos(yaw), s = Math.sin(yaw), n = positions.length / 3, P = new Float32Array(n * 3);
	for (let v = 0; v < n; v++) { const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2]; P[v * 3] = ox + w / 2 - (x * c - z * s) * scale; P[v * 3 + 1] = h - 24 - y * scale; P[v * 3 + 2] = x * s + z * c; }
	for (let t = 0; t < indices.length; t += 3) {
		const a = indices[t] * 3, b = indices[t + 1] * 3, d = indices[t + 2] * 3;
		const area = (P[b] - P[a]) * (P[d + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[d] - P[a]);
		if (Math.abs(area) < 1e-9) continue;
		const e1 = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]], e2 = [positions[d] - positions[a], positions[d + 1] - positions[a + 1], positions[d + 2] - positions[a + 2]];
		const nn = v3.cross(e1, e2), light = 0.4 + 0.6 * Math.abs(v3.dot(v3.norm(nn), v3.norm([-0.35, 0.55, 0.75])));
		const col = colour(t / 3).map(v => v * light);
		const x0 = Math.max(ox, Math.floor(Math.min(P[a], P[b], P[d]))), x1 = Math.min(ox + w - 1, Math.ceil(Math.max(P[a], P[b], P[d])));
		const y0 = Math.max(0, Math.floor(Math.min(P[a + 1], P[b + 1], P[d + 1]))), y1 = Math.min(h - 1, Math.ceil(Math.max(P[a + 1], P[b + 1], P[d + 1])));
		for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
			const w0 = ((P[b] - x) * (P[d + 1] - y) - (P[b + 1] - y) * (P[d] - x)) / area, w1 = ((P[d] - x) * (P[a + 1] - y) - (P[d + 1] - y) * (P[a] - x)) / area, w2 = 1 - w0 - w1;
			if (w0 < 0 || w1 < 0 || w2 < 0) continue;
			const z = w0 * P[a + 2] + w1 * P[b + 2] + w2 * P[d + 2], k = y * image.w + x;
			if (z <= image.depth[k]) continue;
			image.depth[k] = z;
			image.rgba[k * 4] = col[0]; image.rgba[k * 4 + 1] = col[1]; image.rgba[k * 4 + 2] = col[2];
		}
	}
}
function skinned(mesh, jointWorld) {
	const n = mesh.position.length / 3, out = new Float32Array(n * 3), skin = [];
	for (let j = 0; j < mesh.skin.joints.length; j++) skin.push(m4.mul(jointWorld(j), Array.from(mesh.ibm.subarray(j * 16, j * 16 + 16))));
	for (let v = 0; v < n; v++) {
		const p = [mesh.position[v * 3], mesh.position[v * 3 + 1], mesh.position[v * 3 + 2]];
		let x = 0, y = 0, z = 0, sum = 0;
		for (let c = 0; c < 4; c++) { const w = mesh.weights[v * 4 + c] / mesh.wmax; if (w <= 0) continue; const M = skin[mesh.joints[v * 4 + c]]; x += w * (M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12]); y += w * (M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13]); z += w * (M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]); sum += w; }
		out[v * 3] = x / sum; out[v * 3 + 1] = y / sum; out[v * 3 + 2] = z / sum;
	}
	return out;
}
// a bone as a thin box, for a source that came without its skin
function stick(a, b, width) {
	const d = v3.norm(v3.sub(b, a)), u = v3.norm(v3.cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), w = v3.cross(d, u), P = [], I = [];
	for (const end of [a, b]) for (const [su, sw] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) P.push(...v3.add(end, v3.add(v3.scale(u, su * width), v3.scale(w, sw * width))));
	for (let k = 0; k < 4; k++) { const n = (k + 1) % 4; I.push(k, n, 4 + k, n, 4 + n, 4 + k); }
	return { P, I };
}
function ground(image, ox) {
	const y = VIEW.h - 24;
	for (let x = ox + 20; x < ox + VIEW.w - 20; x++) { const k = (y * image.w + x) * 4; image.rgba[k] = image.rgba[k + 1] = image.rgba[k + 2] = 110; }
}

async function preview(source, outDir, bodyName, only) {
	const oursGlb = readGlb(path.join(root, "models/synty-chr/sidekick.glb")), ours = rigOf(oursGlb);
	const bodyNode = ours.J.nodes.findIndex(n => n.name === bodyName + "_mesh");
	if (bodyNode < 0) throw new Error("no body " + bodyName);
	const body = meshesOf(ours).filter(m => m.node === bodyNode);
	const swatch = pngDecode(fs.readFileSync(path.join(root, `models/synty-chr/textures/sidekick_${bodyName}.png`)));
	const bodyColour = mesh => tri => { const i = mesh.indices; const u = (mesh.uv[i[tri * 3] * 2] + mesh.uv[i[tri * 3 + 1] * 2] + mesh.uv[i[tri * 3 + 2] * 2]) / 3, v = (mesh.uv[i[tri * 3] * 2 + 1] + mesh.uv[i[tri * 3 + 1] * 2 + 1] + mesh.uv[i[tri * 3 + 2] * 2 + 1]) / 3; const k = (Math.min(swatch.h - 1, Math.max(0, Math.floor(v * swatch.h))) * swatch.w + Math.min(swatch.w - 1, Math.max(0, Math.floor(u * swatch.w)))) * 4; return [swatch.rgba[k], swatch.rgba[k + 1], swatch.rgba[k + 2]]; };
	const jointIndex = new Map(ours.J.skins[0].joints.map((node, j) => [node, j])), described = jointsOf(ours);

	const files = fs.statSync(source).isDirectory() ? fs.readdirSync(source).filter(f => /\.(fbx|glb)$/i.test(f)).map(f => path.join(source, f)) : [source];
	if (!files.length) { console.log(`no .fbx or .glb files in ${source}: nothing to convert (Mixamo's downloads go where the browser saves them)`); return; }
	fs.mkdirSync(outDir, { recursive: true });
	const cache = path.join(outDir, ".glb");
	for (const file of files) {
		let glbFile = file;
		if (/\.fbx$/i.test(file)) {
			glbFile = path.join(cache, path.basename(file).replace(/\.fbx$/i, ".glb"));
			if (!fs.existsSync(glbFile)) execFileSync(BLENDER, ["-b", "--python", path.join(here, "blender-clip.py"), "--", cache, file], { stdio: "ignore" });
		}
		const theirs = rigOf(readGlb(glbFile)), theirMeshes = meshesOf(theirs);
		for (const anim of theirs.J.animations || []) {
			// a file of one clip is named by the file (Mixamo calls every clip "mixamo.com")
			const clip = (theirs.J.animations.length > 1 && anim.name ? anim.name : path.basename(file).replace(/\.[^.]+$/, "")).replace(/[^\w.-]+/g, "_");
			if (only && clip !== only) continue;
			const rt = retarget(described, theirs, anim, 30), plain = retarget(described, theirs, anim, 30, { feet: false });
			const { tracks } = tracksOf(theirs.glb, anim);
			const tmp = path.join(outDir, ".frames-" + clip);
			fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
			const strip = { w: VIEW.w * 8, h: VIEW.h * 2, rgba: Buffer.alloc(VIEW.w * 8 * VIEW.h * 2 * 4) };
			let slide = 0, sink = 0;
			for (let f = 0; f < rt.frames; f++) {
				const image = { w: VIEW.w * 2, h: VIEW.h, rgba: Buffer.alloc(VIEW.w * 2 * VIEW.h * 4, 34), depth: new Float32Array(VIEW.w * 2 * VIEW.h).fill(-1e9) };
				for (let k = 3; k < image.rgba.length; k += 4) image.rgba[k] = 255;
				const at = posed(theirs, tracks, Math.min(f / 30, rt.dur));
				ground(image, 0); ground(image, VIEW.w);
				if (theirMeshes.length) for (const [k, mesh] of theirMeshes.entries()) draw(image, 0, skinned(mesh, j => at(mesh.skin.joints[j])), mesh.indices, () => k ? [70, 110, 190] : [200, 200, 205]);
				else theirs.J.nodes.forEach((n, i) => { if (!theirs.parent.has(i) || !/mixamorig/.test(n.name || "") || !/mixamorig/.test(theirs.J.nodes[theirs.parent.get(i)].name || "")) return; const b = stick(pos(at(theirs.parent.get(i))), pos(at(i)), 0.018); draw(image, 0, b.P, b.I, () => [200, 200, 205]); });
				const W = rt.worlds[f];
				for (const mesh of body) draw(image, VIEW.w, skinned(mesh, j => { const o = W[jointIndex.get(mesh.skin.joints[j])]; return m4.trs(o.p, o.r, [1, 1, 1]); }), mesh.indices, bodyColour(mesh));
				fs.writeFileSync(path.join(tmp, `f${String(f).padStart(5, "0")}.png`), pngEncode(image.w, image.h, image.rgba, 4));
				const cell = Math.round(f * 7 / Math.max(rt.frames - 1, 1));
				if (Math.round(cell * (rt.frames - 1) / 7) === f) for (let y = 0; y < VIEW.h; y++) for (let half = 0; half < 2; half++) image.rgba.copy(strip.rgba, ((half * VIEW.h + y) * strip.w + cell * VIEW.w) * 4, (y * image.w + half * VIEW.w) * 4, (y * image.w + half * VIEW.w + VIEW.w) * 4);
				// how far the feet are from Mixamo's, with and without the legs put right
				for (const s of ["_L", "_R"]) { const a = rt.name.indexOf("ankle" + s), target = v3.scale(pos(at(theirs.byName.get(BONES.get("ankle" + s)))), rt.ratio); slide = Math.max(slide, v3.len(v3.sub(plain.worlds[f][a].p, target))); sink = Math.max(sink, v3.len(v3.sub(W[a].p, target))); }
			}
			fs.writeFileSync(path.join(outDir, clip + ".png"), pngEncode(strip.w, strip.h, strip.rgba, 4));
			execFileSync(FFMPEG, ["-loglevel", "error", "-y", "-framerate", "30", "-i", path.join(tmp, "f%05d.png"), "-pix_fmt", "yuv420p", "-crf", "18", path.join(outDir, clip + ".mp4")]);
			fs.rmSync(tmp, { recursive: true, force: true });
			console.log(`${clip}: ${rt.frames} frames (${rt.dur.toFixed(2)} s), ${rt.mapped} of ${rt.name.length} joints mapped, hip ratio ${rt.ratio.toFixed(3)}; ankles off Mixamo's by up to ${(slide * 100).toFixed(1)} cm before the legs are put right, ${(sink * 100).toFixed(1)} cm after`);
		}
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const source = option("--preview", "");
	if (!source) throw new Error("usage: mixamo-clips.mjs --preview <source.glb | folder> [--out <dir>] [--body <name>] [--clip <name>]");
	await preview(path.resolve(source), path.resolve(option("--out", path.join(os.tmpdir(), "mixamo-preview"))), option("--body", "moderncivilian_04"), option("--clip", ""));
}
