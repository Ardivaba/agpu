// synty-character.mjs — the POLYGON Palm City characters as the GPU ragdolls' skin.
//
//   node examples/synty/tools/synty-character.mjs [--source-dir <Downloads>] [--blender <blender.exe>] [--bodies a,b,c]
//   node examples/synty/tools/synty-character.mjs --pack sidekick [--bodies a,b,c]
//
// --pack sidekick: Synty's Sidekick characters instead (tools/sidekick-source.mjs first: it writes their bodies, swatch
// maps and face controls into .src). They have their own rig (Unreal's names: pelvis, spine_01, upperarm_l, ... with
// a jaw and two eyes), a texture each, and a face: the output is models/synty-chr/sidekick.glb / .json,
// ragdoll/sidekick-*.bin, and ragdoll/sidekick-face.bin, which RagdollFigure moves the face's vertices by (its layout
// is at writeFace).
//
// The pack's PalmCityCharacters.fbx holds one humanoid armature (Synty's rig: Root, Hips, Spine_01..03, Neck, Head, Eyes,
// Clavicle / Shoulder / Elbow / Hand, three fingers, UpperLeg / LowerLeg / Ankle / Ball, in centimetres, T-pose) and
// 22 skinned bodies on the palette atlas. Per body, Blender (tools/blender-character.py) exports a skinned glb into
// models/synty-chr/.src (the cache, ignored by git). This tool then
//   1. renames the Synty bones to the citizen's names (Hips -> pelvis, Shoulder -> arm_upper, ...) and rebuilds the rig
//      scale-free in metres (Y up, the character faces +Z, its left hand at +X: the frame ragdoll-lib's buildParts wants);
//   2. retargets every clip of the citizen (models/citizen/citizen.glb: the engine's 61 clips in id order, which the
//      ragdoll brain plays by index) onto that rig: per mapped bone, the citizen bone's world rotation away from its rest
//      is applied to the Synty bone after a rest alignment (the minimal rotation taking the Synty bone's rest direction
//      onto the citizen's: the citizen stands in an A-pose, the Synty in a T-pose), the pelvis translation scaled by the
//      hip-height ratio, the other translations the Synty bone lengths, resampled at 30 Hz;
//   3. writes models/synty-chr/palmcity.glb: the rig, every body as a mesh under its own node (the scene picks a body
//      with "node"), the 61 clips once, the palette material; and models/synty-chr/palmcity.json (the bodies, the height);
//   4. writes ragdoll/synty-build.bin, synty-skin.bin, synty-joints.bin (+ .json) with ragdoll-lib: one rig, one set.
// Pure Node over ragdoll-lib.mjs; Blender only for the FBX.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PARTS, v3, q, m4, readGlb, readAccessor, nodeWorlds, GlbWriter, pngDecode, pngEncode, fitTexture, skeletonOf, buildParts, writeBuild, writeSkin, writeJoints } from "../../island-gs/tools/ragdoll-lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..");
const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const source = path.resolve(option("--source-dir", process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), "Downloads")), "POLYGON_Palm_City_SourceFiles_v3", "SourceFiles");
const SIDEKICK = option("--pack", "palmcity") === "sidekick";
const FBX = path.join(source, "Models", "PalmCityCharacters.fbx");
const BLENDER = option("--blender", process.env.BLENDER || "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe");
const CITIZEN = path.join(root, "models/citizen/citizen.glb");
const OUT = path.join(root, "models/synty-chr"), SRC = path.join(OUT, ".src"), OUT_GLB = path.join(OUT, SIDEKICK ? "sidekick.glb" : "palmcity.glb"), OUT_JSON = path.join(OUT, SIDEKICK ? "sidekick.json" : "palmcity.json");
const RAGDOLL = { dir: path.join(root, "ragdoll"), prefix: SIDEKICK ? "sidekick" : "synty" };
const PALETTE = path.join(root, "models/palmcity/textures/polygonpalmcity_01_a.png");   // the pack's palette, converted by tools/palm-city.mjs
const MASKS = { skin: path.join(source, "Textures/Misc/Skin_01_Mask.png"), hair: path.join(source, "Textures/Misc/Hair_01_Mask.png") };
// The characters' skin and hair are white in the palette: the pack's character shader tints them through the two masks.
// Baked here as palette variants (models/synty-chr/textures), one per body in turn.
const VARIANTS = [
	{ name: "fair", skin: [0.96, 0.80, 0.69], hair: [0.82, 0.66, 0.36] },
	{ name: "tan", skin: [0.80, 0.57, 0.42], hair: [0.30, 0.18, 0.10] },
	{ name: "dark", skin: [0.45, 0.29, 0.21], hair: [0.10, 0.08, 0.07] },
];
// the arm chain re-posed to the citizen's rest (an A-pose): see repose
const REPOSE = ["arm_upper_L", "arm_lower_L", "hand_L", "arm_upper_R", "arm_lower_R", "hand_R"];
const RATE = 30;   // keys per second (the citizen's clips and the engine's clip frames)

// the bodies (SM_Chr_<name> in the FBX): a spread of the beach's people
const BODIES = (option("--bodies", "") || (SIDEKICK ? "ModernCivilian_01,ModernCivilian_02,ModernCivilian_03,ModernCivilian_04,ModernCivilian_05,ModernCivilian_06" : "Surfer_Male_01,Surfer_Male_02,Surfer_Female_01,Surfer_Female_02,City_Male_01,City_Female_01,Rich_Male_01,Rich_Female_01,Salesman_01,SeaCaptain_Male_01,Goon_01,Gang_Female_01,Detective_Male_01")).split(",");

// ---------------------------------------------------------------- the bones: Synty's names -> the citizen's
const RENAME = {
	Hips: "pelvis", Spine_01: "spine_0", Spine_02: "spine_1", Spine_03: "spine_2", Neck: "neck_0", Head: "head", Eyes: "eye_L",
	Clavicle: "clavicle", Shoulder: "arm_upper", Elbow: "arm_lower", Hand: "hand", UpperLeg: "leg_upper", LowerLeg: "leg_lower", Ankle: "ankle", Ball: "ball",
	Thumb_01: "finger_thumb_0", Thumb_02: "finger_thumb_1", IndexFinger_01: "finger_index_0", IndexFinger_02: "finger_index_1", IndexFinger_03: "finger_index_2",
	Finger_01: "finger_middle_0", Finger_02: "finger_middle_1", Finger_03: "finger_middle_2",
};
const SK_RENAME = { spine_01: "spine_0", spine_02: "spine_1", spine_03: "spine_2", neck_01: "neck_0", upperarm: "arm_upper", lowerarm: "arm_lower", thigh: "leg_upper", calf: "leg_lower", foot: "ankle" };
function renameSidekick(name) {
	const m = /^(.*?)(_[lr])?$/.exec(name), side = m[2] ? m[2].toUpperCase() : "";
	const finger = /^(thumb|index|middle|ring|pinky)_0(\d)$/.exec(m[1]), twist = /^(upperarm|lowerarm|thigh|calf)_twist_01$/.exec(m[1]);
	if (finger) return `finger_${finger[1]}_${finger[2] - 1}${side}`;
	if (twist) return `${SK_RENAME[twist[1]]}${side}_twist0`;
	return (SK_RENAME[m[1]] ?? m[1]) + side;
}
// the citizen has four fingers: a fifth follows its ring finger
const citizenName = name => name.replace("finger_pinky_", "finger_ring_");
function rename(name) { if (SIDEKICK) return renameSidekick(name); const m = /^(.*?)(_[LR])?$/.exec(name); const base = RENAME[m[1]]; return base ? base + (m[2] || "") : name; }
// the bones a clip drives: the parts' bones and the fingers; the eyes stay with the ragdoll's look, the rest keep their rest
const MAPPED = new Set([...PARTS.map(p => p.bone), ...["thumb_0", "thumb_1", ...(SIDEKICK ? ["thumb_2", "ring_0", "ring_1", "ring_2", "pinky_0", "pinky_1", "pinky_2"] : []), "index_0", "index_1", "index_2", "middle_0", "middle_1", "middle_2"].flatMap(f => [`finger_${f}_L`, `finger_${f}_R`])]);
// a bone's direction at rest: toward the part's end bone (the parts table), else its first child, else along its parent
const ENDS = Object.fromEntries(PARTS.map(p => [p.bone, p.end[0]]));

// ---------------------------------------------------------------- 1. the rig of a Blender export, scale-free in metres
function rigOf(glb) {
	const json = glb.json, skin = json.skins[0];
	const { worlds, parents } = nodeWorlds(json);
	const joints = skin.joints.map((node, j) => { const W = worlds[node]; return { j, node, src: json.nodes[node].name, name: rename(json.nodes[node].name), pos: [W[12], W[13], W[14]], rot: q.fromMat(W) }; });
	const nodeToJoint = new Map(joints.map(jt => [jt.node, jt.j]));
	for (const jt of joints) { jt.parent = -1; for (let p = parents.get(jt.node); p !== undefined; p = parents.get(p)) if (nodeToJoint.has(p)) { jt.parent = nodeToJoint.get(p); break; } }
	for (const jt of joints) {
		if (jt.parent < 0) { jt.localT = jt.pos; jt.localR = jt.rot; continue; }
		const P = joints[jt.parent];
		jt.localT = q.rotate(q.conj(P.rot), v3.sub(jt.pos, P.pos));
		jt.localR = q.norm(q.mul(q.conj(P.rot), jt.rot));
	}
	const byName = new Map(joints.map(jt => [jt.name, jt]));
	// parents-first order for the chain walks
	const order = []; const seen = new Set();
	const visit = j => { if (seen.has(j)) return; const p = joints[j].parent; if (p >= 0) visit(p); seen.add(j); order.push(j); };
	joints.forEach((_, j) => visit(j));
	return { joints, byName, order };
}
function restDir(rig, jt) {
	const end = ENDS[jt.name];
	if (end === jt.name) return [0, 1, 0];                                   // the head: up
	if (end && rig.byName.has(end)) return v3.norm(v3.sub(rig.byName.get(end).pos, jt.pos));
	const child = rig.joints.find(c => c.parent === jt.j);
	if (child) return v3.norm(v3.sub(child.pos, jt.pos));
	return jt.parent >= 0 ? v3.norm(v3.sub(jt.pos, rig.joints[jt.parent].pos)) : null;
}
// the minimal rotation taking unit a onto unit b
function between(a, b) {
	const d = v3.dot(a, b);
	if (d < -0.999999) { let ax = v3.cross([1, 0, 0], a); if (v3.len(ax) < 1e-6) ax = v3.cross([0, 1, 0], a); ax = v3.norm(ax); return [ax[0], ax[1], ax[2], 0]; }
	const c = v3.cross(a, b);
	return q.norm([c[0], c[1], c[2], 1 + d]);
}
// The named bones turned to the citizen's rest directions, the rest of the rig following (an A-pose from the T-pose):
// the ragdoll's rest targets, Delirium's limit windows (writeJoints) and the brain's relax poses are relative to the
// bind pose, and the citizen's tables assume one with the arms hanging. Each joint keeps pos0 / rot0 (the export's
// bind) for the re-skin of the bodies' vertices; returns the number of bones turned.
function repose(rig, cRig, names) {
	for (const jt of rig.joints) { jt.pos0 = jt.pos; jt.rot0 = jt.rot; }
	const turn = new Map();
	for (const name of names) {
		const jt = rig.byName.get(name), c = cRig.byName.get(name);
		if (!jt || !c) continue;
		const ds = restDir(rig, jt), dc = restDir(cRig, c);
		if (ds && dc) turn.set(jt.j, between(ds, dc));
	}
	for (const j of rig.order) {
		const jt = rig.joints[j], par = jt.parent;
		jt.rot = turn.has(j) ? q.norm(q.mul(turn.get(j), jt.rot0)) : par < 0 ? jt.rot0 : q.norm(q.mul(rig.joints[par].rot, jt.localR));
		jt.pos = par < 0 ? jt.pos0 : v3.add(rig.joints[par].pos, q.rotate(rig.joints[par].rot, jt.localT));
	}
	for (const jt of rig.joints) if (jt.parent >= 0) jt.localR = q.norm(q.mul(q.conj(rig.joints[jt.parent].rot), jt.rot));
	return turn.size;
}

// ---------------------------------------------------------------- 2. the citizen's clips onto the rig
function sampleTrack(tr, t) {
	const { times, values, n } = tr, k = times.length;
	if (k === 1 || t <= times[0]) return Array.from(values.subarray(0, n));
	if (t >= times[k - 1]) return Array.from(values.subarray((k - 1) * n, k * n));
	let i = 0;
	while (i < k - 2 && times[i + 1] <= t) i++;
	const a = values.subarray(i * n, (i + 1) * n), b = values.subarray((i + 1) * n, (i + 2) * n);
	if (tr.step) return Array.from(a);
	const w = (t - times[i]) / (times[i + 1] - times[i]);
	if (n === 4) { const flip = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return q.norm([0, 1, 2, 3].map(c => a[c] + (flip * b[c] - a[c]) * w)); }
	return [0, 1, 2].map(c => a[c] + (b[c] - a[c]) * w);
}
function citizenTracks(glb, anim) {
	const tracks = new Map();
	let dur = 0;
	for (const ch of anim.channels) {
		if (ch.target.path !== "translation" && ch.target.path !== "rotation") continue;
		const s = anim.samplers[ch.sampler];
		const times = readAccessor(glb, s.input).array, values = readAccessor(glb, s.output).array;
		dur = Math.max(dur, times[times.length - 1]);
		if (!tracks.has(ch.target.node)) tracks.set(ch.target.node, {});
		tracks.get(ch.target.node)[ch.target.path === "translation" ? "t" : "r"] = { times, values, n: ch.target.path === "translation" ? 3 : 4, step: s.interpolation === "STEP" };
	}
	return { tracks, dur };
}
function citizenPose(cskel, tracks, t) {
	const n = cskel.joints.length, rot = new Array(n), pos = new Array(n);
	const world = j => {
		if (rot[j]) return;
		const jt = cskel.joints[j], tr = tracks.get(jt.node);
		const lt = tr?.t ? sampleTrack(tr.t, t) : m4.point(jt.local, [0, 0, 0]), lr = tr?.r ? sampleTrack(tr.r, t) : q.fromMat(jt.local);
		if (jt.parent < 0) { pos[j] = lt; rot[j] = lr; return; }
		world(jt.parent);
		pos[j] = v3.add(pos[jt.parent], q.rotate(rot[jt.parent], lt));
		rot[j] = q.norm(q.mul(rot[jt.parent], lr));
	};
	for (let j = 0; j < n; j++) world(j);
	return { rot, pos };
}
function retarget(rig, citizen, cskel) {
	// rest alignment per mapped bone, the citizen's rest world rotations, the hip-height ratio
	const cRest = cskel.joints.map(jt => q.fromMat(jt.world));
	const cRig = { joints: cskel.joints.map(jt => ({ j: jt.j, name: jt.name, parent: jt.parent, pos: m4.point(jt.world, [0, 0, 0]) })), byName: null };
	cRig.byName = new Map(cRig.joints.map(jt => [jt.name, jt]));
	const align = new Array(rig.joints.length).fill(null), mapped = [];
	for (const jt of rig.joints) {
		if (!MAPPED.has(jt.name) || !cskel.byName.has(citizenName(jt.name))) continue;
		const ds = restDir(rig, jt), dc = restDir(cRig, cRig.byName.get(citizenName(jt.name)));
		align[jt.j] = ds && dc ? between(ds, dc) : [0, 0, 0, 1];
		mapped.push(jt.name);
	}
	const unmapped = rig.joints.filter(jt => !align[jt.j]).map(jt => jt.name);
	const hipRatio = rig.byName.get("pelvis").pos[1] / m4.point(cskel.byName.get("pelvis").world, [0, 0, 0])[1];
	console.log(`retarget: ${mapped.length} bones driven by the citizen's clips (${unmapped.length} keep their rest: ${unmapped.join(" ")}); hip height ratio ${hipRatio.toFixed(3)}`);
	const pelvis = rig.byName.get("pelvis"), cPelvis = cskel.byName.get("pelvis");
	const clips = [];
	for (const anim of citizen.json.animations) {
		const { tracks, dur } = citizenTracks(citizen, anim);
		const frames = Math.ceil(dur * RATE - 1e-6) + 1;
		const times = new Float32Array(frames);
		const rots = rig.joints.map(() => new Float32Array(frames * 4)), pelvisT = new Float32Array(frames * 3);
		for (let f = 0; f < frames; f++) {
			const t = Math.min(f / RATE, dur); times[f] = t;
			const cp = citizenPose(cskel, tracks, t);
			const wr = new Array(rig.joints.length), wp = new Array(rig.joints.length);
			for (const j of rig.order) {
				const jt = rig.joints[j], par = jt.parent;
				if (align[j]) { const c = cskel.byName.get(citizenName(jt.name)); const delta = q.mul(cp.rot[c.j], q.conj(cRest[c.j])); wr[j] = q.norm(q.mul(delta, q.mul(align[j], jt.rot))); }
				else wr[j] = par < 0 ? jt.rot : q.norm(q.mul(wr[par], jt.localR));
				wp[j] = jt === pelvis ? v3.scale(cp.pos[cPelvis.j], hipRatio) : par < 0 ? jt.pos : v3.add(wp[par], q.rotate(wr[par], jt.localT));
				const lr = par < 0 ? wr[j] : q.norm(q.mul(q.conj(wr[par]), wr[j]));
				rots[j].set(q.canon(lr), f * 4);
				if (jt === pelvis) pelvisT.set(par < 0 ? wp[j] : q.rotate(q.conj(wr[par]), v3.sub(wp[j], wp[par])), f * 3);
			}
		}
		// quaternion continuity along each track (the engine lerps neighbours; keep them in one hemisphere)
		for (const r of rots) for (let f = 1; f < frames; f++) { const a = f * 4 - 4, b = f * 4; if (r[a] * r[b] + r[a + 1] * r[b + 1] + r[a + 2] * r[b + 2] + r[a + 3] * r[b + 3] < 0) { r[b] = -r[b]; r[b + 1] = -r[b + 1]; r[b + 2] = -r[b + 2]; r[b + 3] = -r[b + 3]; } }
		clips.push({ name: anim.name, frames, dur, times, rots, pelvisT, driven: rig.joints.map(jt => !!align[jt.j]) });
	}
	console.log(`clips: ${clips.length} retargeted (${clips.map(c => c.name).slice(0, 4).join(", ")}, ...), ${clips.reduce((s, c) => s + c.frames, 0)} frames at ${RATE} Hz`);
	return { clips, hipRatio, mapped, unmapped };
}

// ---------------------------------------------------------------- 3. the glb: rig + bodies + clips
function bodyCheck(rig, glb) {
	// the body's rig must be the shared one; its vertices sit on the joint blend (bind space)
	const r = rigOf(glb);
	let worst = 0;
	for (const jt of r.joints) { const o = rig.joints[jt.j]; if (!o || o.name !== jt.name) throw new Error(`${path.basename(glb.file)}: joint ${jt.j} is ${jt.name}, the rig's is ${o?.name}`); worst = Math.max(worst, v3.len(v3.sub(jt.pos, o.pos))); }
	const m = glb.json.meshes[0], p = m.primitives[0];
	const pos = readAccessor(glb, p.attributes.POSITION).array, J = readAccessor(glb, p.attributes.JOINTS_0), W = readAccessor(glb, p.attributes.WEIGHTS_0);
	const wmax = W.accessor.normalized ? (W.accessor.componentType === 5121 ? 255 : 65535) : 1;
	let err = 0, n = 0, minY = Infinity, maxY = -Infinity;
	for (let v = 0; v < pos.length / 3; v++) {
		const pv = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]; let blend = [0, 0, 0], wsum = 0;
		for (let c = 0; c < 4; c++) { const w = W.array[v * 4 + c] / wmax; if (w <= 0) continue; blend = v3.add(blend, v3.scale(rig.joints[J.array[v * 4 + c]].pos, w)); wsum += w; }
		if (wsum > 0) { err += v3.len(v3.sub(pv, v3.scale(blend, 1 / wsum))); n++; }
		minY = Math.min(minY, pv[1]); maxY = Math.max(maxY, pv[1]);
	}
	return { rigDrift: worst, blendError: err / Math.max(n, 1), minY, maxY, verts: pos.length / 3, tris: (p.indices !== undefined ? glb.json.accessors[p.indices].count : pos.length / 3) / 3 };
}
// the palette variants: the skin and hair mask areas tinted (the masks halved to the palette's size), beside the glb
function writePalettes() {
	const pal = pngDecode(fs.readFileSync(PALETTE));
	const mask = f => { const m = fitTexture(pngDecode(fs.readFileSync(f)), pal.w); if (m.w !== pal.w || m.h !== pal.h) throw new Error(`${f}: ${m.w}x${m.h}, the palette is ${pal.w}x${pal.h}`); return m; };
	const skin = mask(MASKS.skin), hair = mask(MASKS.hair);
	fs.mkdirSync(path.join(OUT, "textures"), { recursive: true });
	return VARIANTS.map(v => {
		const out = Buffer.from(pal.rgba);
		let tinted = 0;
		for (let i = 0; i < pal.w * pal.h; i++) {
			const tint = skin.rgba[i * 4] > 127 ? v.skin : hair.rgba[i * 4] > 127 ? v.hair : null;
			if (!tint) continue;
			for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(pal.rgba[i * 4 + c] * tint[c]);
			tinted++;
		}
		const uri = `textures/palmcity_chr_${v.name}.png`;
		fs.writeFileSync(path.join(OUT, uri), pngEncode(pal.w, pal.h, out, 3));
		console.log(`wrote models/synty-chr/${uri}: ${(100 * tinted / (pal.w * pal.h)).toFixed(1)}% of the palette tinted`);
		return uri;
	});
}
function writeGlb(rig, bodies, clips, palettes, file) {
	const g = new GlbWriter(), J = g.json;
	J.asset.generator = "synty-character.mjs";
	J.images = palettes.map(uri => ({ uri })); J.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }]; J.textures = palettes.map((_, k) => ({ sampler: 0, source: k }));
	J.materials = palettes.map((uri, k) => ({ name: path.basename(uri, ".png"), pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: k }, metallicFactor: 0, roughnessFactor: 0.9 }, doubleSided: false }));
	// the re-skin of a body's vertices from the export's bind to the re-posed one: per joint, new bind times the old inverse
	const rebind = rig.joints.map(jt => ({ m: m4.mul(m4.trs(jt.pos, jt.rot, [1, 1, 1]), m4.invert(m4.trs(jt.pos0, jt.rot0, [1, 1, 1]))), r: q.norm(q.mul(jt.rot, q.conj(jt.rot0))) }));
	const reskin = (glb, p) => {
		const pos = readAccessor(glb, p.attributes.POSITION).array, nrm = readAccessor(glb, p.attributes.NORMAL).array, Jn = readAccessor(glb, p.attributes.JOINTS_0), W = readAccessor(glb, p.attributes.WEIGHTS_0);
		const wmax = W.accessor.normalized ? (W.accessor.componentType === 5121 ? 255 : 65535) : 1;
		const outP = new Float32Array(pos.length), outN = new Float32Array(nrm.length);
		for (let v = 0; v < pos.length / 3; v++) {
			const pv = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], nv = [nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]];
			let sp = [0, 0, 0], sn = [0, 0, 0], wsum = 0;
			for (let c = 0; c < 4; c++) { const w = W.array[v * 4 + c] / wmax; if (w <= 0) continue; const rb = rebind[Jn.array[v * 4 + c]]; sp = v3.add(sp, v3.scale(m4.point(rb.m, pv), w)); sn = v3.add(sn, v3.scale(q.rotate(rb.r, nv), w)); wsum += w; }
			if (wsum <= 0) { sp = pv; sn = nv; wsum = 1; }
			outP.set(v3.scale(sp, 1 / wsum), v * 3); outN.set(v3.norm(sn), v * 3);
		}
		return { POSITION: outP, NORMAL: outN };
	};
	const nodes = rig.joints.map(jt => ({ name: jt.name, translation: jt.localT.map(v => +v.toFixed(7)), rotation: jt.localR.map(v => +v.toFixed(7)) }));
	for (const jt of rig.joints) if (jt.parent >= 0) (nodes[jt.parent].children ??= []).push(jt.j);
	const roots = rig.joints.filter(jt => jt.parent < 0).map(jt => jt.j);
	J.meshes = [];
	for (const b of bodies) {
		const m = b.glb.json.meshes[0], o = { name: b.name, primitives: [] };
		for (const p of m.primitives) {
			const attrs = {};
			const skinned = reskin(b.glb, p);
			for (const [k, v] of Object.entries(p.attributes)) {
				if (k === "TANGENT" || k === "COLOR_0") continue;
				attrs[k] = skinned[k] ? g.accessor(skinned[k], "VEC3", 5126, { target: 34962, minmax: k === "POSITION" }) : g.copyAccessor(b.glb, v, { target: 34962 });
			}
			const prim = { attributes: attrs, mode: p.mode ?? 4, material: b.variant };
			if (p.indices !== undefined) prim.indices = g.copyAccessor(b.glb, p.indices, { target: 34963 });
			o.primitives.push(prim);
		}
		J.meshes.push(o);
		nodes.push({ name: `${b.name}_mesh`, mesh: J.meshes.length - 1, skin: 0 });
		nodes.push({ name: b.name, children: [nodes.length - 1] });
		roots.push(nodes.length - 1);
	}
	J.nodes = nodes;
	J.scenes = [{ name: "palmcity", nodes: roots }]; J.scene = 0;
	const ibm = new Float32Array(rig.joints.length * 16);
	rig.joints.forEach((jt, j) => ibm.set(m4.invert(m4.trs(jt.pos, jt.rot, [1, 1, 1])), j * 16));
	J.skins = [{ name: "synty", joints: rig.joints.map(jt => jt.j), skeleton: roots[0], inverseBindMatrices: g.accessor(ibm, "MAT4", 5126) }];
	J.animations = clips.map(c => {
		const out = { name: c.name, channels: [], samplers: [] };
		const input = g.accessor(c.times, "SCALAR", 5126, { minmax: true });
		const channel = (j, pathName, values, type) => { out.samplers.push({ input, output: g.accessor(values, type, 5126), interpolation: "LINEAR" }); out.channels.push({ sampler: out.samplers.length - 1, target: { node: j, path: pathName } }); };
		rig.joints.forEach((jt, j) => { if (c.driven[j]) channel(j, "rotation", c.rots[j], "VEC4"); if (jt.name === "pelvis") channel(j, "translation", c.pelvisT, "VEC3"); });
		return out;
	});
	g.write(file);
	console.log(`wrote ${path.relative(root, file)}: ${J.nodes.length} nodes, ${J.meshes.length} bodies, ${J.animations.length} clips, ${(fs.statSync(file).size / 1048576).toFixed(2)} MB`);
}

// ---------------------------------------------------------------- main
fs.mkdirSync(SRC, { recursive: true });
// people placed by hand only (the crowd is not picked from them): after the others, so those keep their numbers
const PLACED = SIDEKICK ? option("--placed", "Elder_01,ModernPolice_09,Elder_02,Rival_01,Rival_02,Belle_01,Beau_01,Dealer_01,Gambler_01,Gambler_02,Chef_01,Cook_01,Cook_02,Manager_01,Server_01,Server_02,Diner_01,Diner_02,Diner_03,Diner_04,Diner_05,Diner_06,Diner_07,Diner_08,Diner_09,Diner_10,Poker_01,Poker_02,Poker_03,Poker_04").split(",").filter(Boolean) : [];
const bodies = [];
for (const b of [...BODIES, ...PLACED]) {
	const mesh = SIDEKICK ? `SK_${b}` : `SM_Chr_${b}`, file = path.join(SRC, `${mesh}.glb`);
	if (!fs.existsSync(file)) {
		if (SIDEKICK) throw new Error(`${file} is missing: run tools/sidekick-source.mjs`);
		if (!fs.existsSync(FBX)) throw new Error("Owned pack missing: " + FBX);
		console.log(`blender: ${mesh}`);
		execFileSync(BLENDER, ["-b", "--python", path.join(here, "blender-character.py"), "--", FBX, file, mesh], { stdio: "ignore" });
	}
	bodies.push({ name: b.toLowerCase(), mesh, glb: readGlb(file) });
}
const rig = rigOf(bodies[0].glb);
const eyes = rig.byName.get("eye_L"), handL = rig.byName.get("hand_L"), pelvisJ = rig.byName.get("pelvis");
console.log(`rig: ${rig.joints.length} joints from ${bodies[0].mesh}; pelvis at y ${pelvisJ.pos[1].toFixed(3)} m, the eyes at z ${eyes.pos[2].toFixed(3)} (facing +Z: > 0), the left hand at x ${handL.pos[0].toFixed(3)} (> 0)`);
if (eyes.pos[2] <= 0 || handL.pos[0] <= 0) throw new Error("the rig is not in the ragdoll frame (Y up, facing +Z, left hand at +X)");
let minY = Infinity, maxY = -Infinity;
for (const b of bodies) {
	const c = bodyCheck(rig, b.glb);
	console.log(`  ${b.name.padEnd(20)} ${String(c.verts).padStart(5)} verts ${String(c.tris).padStart(5)} tris, y ${c.minY.toFixed(3)}..${c.maxY.toFixed(3)}, vertices ${(c.blendError * 100).toFixed(1)} cm from their joint blend, rig drift ${(c.rigDrift * 1000).toFixed(2)} mm`);
	if (c.rigDrift > 1e-3) throw new Error(`${b.name}: a different rig`);
	minY = Math.min(minY, c.minY); maxY = Math.max(maxY, c.maxY);
}
const height = maxY - minY;
console.log(`bodies: ${bodies.length}, y ${minY.toFixed(3)}..${maxY.toFixed(3)}: height ${height.toFixed(3)} m`);

bodies.forEach((b, i) => { b.variant = SIDEKICK ? i : i % VARIANTS.length; });
const palettes = SIDEKICK ? bodies.map(b => {
	const uri = `textures/sidekick_${b.name}.png`;
	fs.mkdirSync(path.join(OUT, "textures"), { recursive: true });
	fs.copyFileSync(path.join(SRC, `${b.mesh}.png`), path.join(OUT, uri));
	return uri;
}) : writePalettes();

const citizen = readGlb(CITIZEN);
const cskel = skeletonOf(citizen);
const cRig = { joints: cskel.joints.map(jt => ({ j: jt.j, name: jt.name, parent: jt.parent, pos: m4.point(jt.world, [0, 0, 0]) })) };
cRig.byName = new Map(cRig.joints.map(jt => [jt.name, jt]));
const turned = repose(rig, cRig, REPOSE);
console.log(`rest pose: ${turned} arm bones turned to the citizen's A-pose; the left hand from (${handL.pos0.map(v => v.toFixed(2))}) to (${handL.pos.map(v => v.toFixed(2))})`);
const { clips, hipRatio, mapped, unmapped } = retarget(rig, citizen, cskel);
// Sidekick: the animation packs' clips after the citizen's (tools/sidekick-clips.mjs), and their numbers for the game
if (SIDEKICK) {
	const { packClips, ACTS, STANCES } = await import("./sidekick-clips.mjs");
	const packed = packClips(rig, RATE, { downloads: path.resolve(option("--source-dir", process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), "Downloads"))), blender: BLENDER });
	clips.push(...packed);
	const paceOf = act => packed.find(c => c.name === `sk_${act}_m`).speed.toFixed(3);
	const constant = name => name.split("_").map(w => w[0].toUpperCase() + w.slice(1)).join("");
	fs.writeFileSync(path.join(root, "Code", "SyntyActs.gs"), `// Generated by tools/synty-character.mjs --pack sidekick from tools/sidekick-clips.mjs. Do not edit.

/// <summary>
/// What the Sidekick people can be seen doing (Synty's animation packs): act n is clip First + 2 * n for a man,
/// + 1 for a woman, where First is the clip named sk_stand_m of the people's model (RagdollSkin finds it). The first
/// Stances acts are stances (they loop), the rest are done once.
/// </summary>
public static class SyntyActs
{
	public const int Count = ${ACTS.length}, Stances = ${STANCES};
	public const int ${ACTS.map((a, n) => `${constant(a[0])} = ${n}`).join(", ")};
	/// <summary>How fast the walk and the run cover ground at their own pace (metres a second, measured from the clips):
	/// played at speed / this, the feet keep with the ground.</summary>
	public const float WalkSpeed = ${paceOf("walk")}f, RunSpeed = ${paceOf("run")}f;
}
`);
}
writeGlb(rig, bodies, clips, palettes, OUT_GLB);
fs.writeFileSync(OUT_JSON, JSON.stringify({ format: "sgpu-synty-characters-1", glb: path.basename(OUT_GLB), height: +height.toFixed(4), hipRatio: +hipRatio.toFixed(4), joints: rig.joints.map(jt => jt.name), driven: mapped, rest: unmapped, reposed: REPOSE, variants: SIDEKICK ? bodies.map(b => b.name) : VARIANTS.map(v => v.name), bodies: bodies.map(b => ({ name: b.name, node: b.name, mesh: b.mesh, variant: SIDEKICK ? b.name : VARIANTS[b.variant].name, ...(SIDEKICK ? { ...JSON.parse(fs.readFileSync(path.join(SRC, `${b.mesh}.json`), "utf8")), placed: PLACED.some(p => `SK_${p}` === b.mesh) } : {}) })), clips: clips.map(c => c.name) }, null, 1) + "\n");

// the ragdoll files from the glb as the engine will read it
const skel = skeletonOf(readGlb(OUT_GLB));
const parts = buildParts(skel, height, maxY, { arm_lower_L: { joint: { flex: "forward" } }, arm_lower_R: { joint: { flex: "forward" } } });   // the T-posed elbows hinge forward
writeBuild(parts, height, RAGDOLL);
writeSkin(skel, parts, RAGDOLL);
writeJoints(parts, RAGDOLL);

// ---------------------------------------------------------------- the faces (Sidekick)
// ragdoll/sidekick-face.bin, a DataTexture (int32 width, int32 height, RGBA32F texels), FACE_WIDTH texels a row:
//   texel (0, 0): [bodies, controls, width, 0]      texel (width - 1, 0): the head part's bind rotation xyzw
//   texel (1 + body, 0): [the body's first map row, its first offset row, its face vertices, its vertices]
//   map rows: per vertex of the body (vertex v at x = v % width, y = map row + v / width), .x = its face vertex + 1, 0: none
//   offset rows: per control and face vertex (i = control * face vertices + face vertex; x = i % width, y = offset row +
//   i / width), .xyz = the vertex's offset at the control's full weight, metres in the glb's frame
// A face vertex is one a control moves more than a fifth of a millimetre. The controls are sidekick-source.mjs's FACE.
async function writeFace() {
	const { FACE } = await import("./sidekick-source.mjs");
	const W = 1024, K = FACE.length, rows = [new Float32Array(W * 4)], info = [];
	const push = (texels, n) => { const first = rows.length; for (let r = 0; r * W < n; r++) rows.push(texels.subarray(r * W * 4, (r + 1) * W * 4)); return first; };
	bodies.forEach((b, i) => {
		const raw = fs.readFileSync(path.join(SRC, `${b.mesh}.face.bin`)), all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), n = all.length / (K * 3);
		const faceOf = new Int32Array(n).fill(-1), list = [];
		for (let v = 0; v < n; v++) for (let k = 0; k < K; k++) { const o = (k * n + v) * 3; if (Math.hypot(all[o], all[o + 1], all[o + 2]) > 2e-4) { faceOf[v] = list.length; list.push(v); break; } }
		const pad = count => new Float32Array(Math.ceil(count / W) * W * 4);
		const map = pad(n), offsets = pad(K * list.length);
		for (let v = 0; v < n; v++) map[v * 4] = faceOf[v] + 1;
		for (let k = 0; k < K; k++) list.forEach((v, f) => { const o = (k * n + v) * 3; offsets.set([all[o], all[o + 1], all[o + 2], 0], (k * list.length + f) * 4); });
		const mapRow = push(map, n), offsetRow = push(offsets, K * list.length);
		rows[0].set([mapRow, offsetRow, list.length, n], (1 + i) * 4);
		info.push({ name: b.name, vertices: n, face: list.length });
	});
	rows[0].set([bodies.length, K, W, 0], 0);
	rows[0].set(parts[12].rot, (W - 1) * 4);
	const head = Buffer.alloc(8); head.writeInt32LE(W, 0); head.writeInt32LE(rows.length, 4);
	const file = path.join(RAGDOLL.dir, "sidekick-face.bin");
	fs.writeFileSync(file, Buffer.concat([head, ...rows.map(r => { const full = new Float32Array(W * 4); full.set(r); return Buffer.from(full.buffer); })]));
	fs.writeFileSync(path.join(RAGDOLL.dir, "sidekick-face.json"), JSON.stringify({ format: "sgpu-face-1", width: W, height: rows.length, controls: FACE.map(f => f[0]), bodies: info }, null, 1) + "\n");
	console.log(`wrote ragdoll/sidekick-face.bin: ${W}x${rows.length}, ${K} controls, ${info.map(b => `${b.name} ${b.face}`).join(", ")} face vertices`);
}
if (SIDEKICK) await writeFace();
