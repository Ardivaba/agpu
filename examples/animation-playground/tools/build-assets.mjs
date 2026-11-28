// build-assets.mjs — the animation playground's characters and clips, rebuilt from the developer's Synty packs.
//
//   node examples/animation-playground/tools/build-assets.mjs [--source-dir <Downloads>] [--blender <blender>]
//        [--max-new <n>] [--feminine] [--check]
//
// Reads, in place, from --source-dir (default ~/Downloads, or SYNTY_SOURCE_DIR):
//   SIDEKICK_SciFi_Soldiers_Unity_*.unitypackage      the ready soldiers and human bodies (Unity meshes in YAML)
//   ANIMATION_Base_Locomotion_SourceFiles_v*.zip      one clip per FBX on the Sidekick armature
//   ANIMATION_Idles_SourceFiles_v*.zip
//   ANIMATION_Emotes_And_Taunts_SourceFiles_v*.zip
// and writes into examples/animation-playground/models (ignored by git: the packs are licensed, nothing of them is
// committed) what the engine loads:
//   soldiers/<name>.glb + <name>.png   a skinned body on the shared Sidekick skeleton (metres, Y up, facing +Z, the
//                                      left hand at +X), one primitive, its swatch map as the base colour; the first
//                                      body also carries the STARTER clips, in place, for today's loader
//   clips/<pack>.glb                   the skeleton alone and every clip of a pack as a glTF animation, 30 keys a
//                                      second, the pack's names kept (A_MOD_BL_Walk_F_Masc -> BL_Walk_F); root motion
//                                      stays in the "root" joint (see ROOT MOTION below)
//   clips.json                         the catalogue: name, pack, category, seconds, frames, loop, root motion, speed
//   .cache/clips/*.glb                 Blender's raw export of each FBX (kept so a rebuild is quick; safe to delete)
// and Code/ClipCatalog.gs (ignored too): the catalogue as GPU# constants.
//
// --max-new n: convert at most n FBX files with Blender in this run, then stop with exit code 3 (run again to go on):
// keeps one run short on a shared machine. --check: say what is present and what is missing, convert nothing.
// Blender (4.x, headless) is only used for the FBX clips; the package is read with Node alone.
//
// THE SKELETON. The packs' clips are authored on the Sidekick armature itself (root, pelvis, spine_01.., Unreal's
// names), the same one the Sidekick characters are skinned to: no retargeting. A clip is taken as world rotations
// away from the armature's bind pose and applied to the character's own bind pose, bone by bone by name, so the
// characters keep their own proportions; only root and pelvis carry translations (the pelvis scaled by hip height).
// The armature's ik_* helper bones are left out (nothing is skinned to them); attach bones (prop_l, backAttach...) stay.
//
// ROOT MOTION. Base Locomotion has every moving clip twice: in place, and "_RM" with the travel on the root bone
// (the body's motion under the root is the same, checked here). One clip is written per pair, under the in-place name,
// WITH the root track: sampling it in place means ignoring the root joint, and the catalogue gives its travel
// (rootMotion: metres and degrees over the clip; speed for loops), so game code drives loops by velocity and may
// take one-shot starts, stops, turns and jumps either way. The STARTER clips in the first soldier's glb have the
// root pinned (today's loader plays every track). _RMV / _RMH (vertical / horizontal only) twins are skipped.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { v3, q, m4, readGlb, readAccessor, GlbWriter, pngDecode, pngEncode } from "../../island-gs/tools/ragdoll-lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..");
const flag = name => process.argv.includes(name);
const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const downloads = path.resolve(option("--source-dir", process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), "Downloads")));
const BLENDER = option("--blender", process.env.BLENDER || (process.platform === "darwin" ? "/Applications/Blender.app/Contents/MacOS/Blender" : "blender"));
const MAX_NEW = +option("--max-new", "1e9"), FEMININE = flag("--feminine"), CHECK = flag("--check"), NO_MIXES = flag("--no-mixes");
// the FBX importer of libraries/agpu-importers-common (ufbx): assembles the package's modular part FBXs into one skinned glb
const IMPORTERS = path.resolve(root, "../../libraries/agpu-importers-common/Editor/python");
const IMPORTER_PYTHON = path.join(IMPORTERS, ".venv/bin/python");
const OUT = path.join(root, "models"), CACHE = path.join(OUT, ".cache/clips");
const RATE = 30, SWATCH = 512;
const PACKS = [
	{ id: "BL", file: "locomotion", zip: "ANIMATION_Base_Locomotion_SourceFiles" },
	{ id: "IDL", file: "idles", zip: "ANIMATION_Idles_SourceFiles" },
	{ id: "EMOT", file: "emotes", zip: "ANIMATION_Emotes_And_Taunts_SourceFiles" },
];
const PACKAGE = "SIDEKICK_SciFi_Soldiers_Unity";
const TPOSE = "A_MOD_BL_TPose_Neut";   // the armature in its bind pose (Base Locomotion, Neutral)
// what the first soldier's glb carries for today's loader (in place)
const STARTER = ["BL_Idle_Standing", "BL_Walk_F", "BL_Run_F", "BL_Sprint_F", "BL_Walk_BckStrafeB", "BL_Walk_FwdStrafeL", "BL_Walk_FwdStrafeR",
	"BL_Run_FwdStrafeL", "BL_Run_FwdStrafeR", "BL_Run_BckStrafeB", "BL_Idle_Crouching", "BL_Jump_Idle", "BL_InAir_FallShort", "BL_Land_IdleSoft",
	"IDL_Base", "IDL_ArmsFolded_Casual_Loop", "IDL_HandsOnHips_Base_Loop", "IDL_Bored_FootTap", "IDL_Look_L", "IDL_Look_R", "IDL_Stretch_Arms", "IDL_Yawn", "IDL_WeightShift_L", "IDL_CheckWatch",
	"EMOT_Greet_Wave", "EMOT_Greet_Salute", "EMOT_Dance_Twist", "EMOT_Dance_ChestPump", "EMOT_Celebrate_AirGuitar", "EMOT_Happy_ArmsRaised", "EMOT_Happy_FistPump",
	"EMOT_Taunt_LaughAndPoint", "EMOT_Taunt_SlowClap", "EMOT_Aggressive_Roar_High", "EMOT_Sporty_Flex_Biceps", "EMOT_Sad_MelodramaticFaint"];

// ---------------------------------------------------------------- the packs
function find(prefix, ext) {
	if (!fs.existsSync(downloads)) return null;
	const all = fs.readdirSync(downloads).filter(f => f.toLowerCase().startsWith(prefix.toLowerCase()) && f.toLowerCase().endsWith(ext)).sort();
	return all.length ? path.join(downloads, all[all.length - 1]) : null;
}
const sources = { package: find(PACKAGE, ".unitypackage"), ...Object.fromEntries(PACKS.map(p => [p.id, find(p.zip, ".zip")])) };
const absent = [!sources.package && `${PACKAGE}_*.unitypackage`, ...PACKS.map(p => !sources[p.id] && `${p.zip}_*.zip`)].filter(Boolean);
if (absent.length) {
	console.error(`animation-playground: owned Synty packs missing from ${downloads}:\n  ${absent.join("\n  ")}\nPut them there (or pass --source-dir / set SYNTY_SOURCE_DIR) and run this again. The project does not run without its converted models.`);
	process.exit(2);
}

// ---------------------------------------------------------------- soldiers mixed from the modular parts
// The package holds eight outfits as part FBXs (Resources/Meshes/Outfits/ScifiSoldiers/SK_SCFI_SOLD_<set>_<slot>_HU01.fbx,
// 33 slots: torso, arms, hands, hips, legs, feet, helmet, face plate, backpack, shoulder / elbow / knee / hip
// attachments, hair, brows, ears, facial hair, nose, teeth) and the bare human's (Species/Humans/SK_HUMN_BASE_01_*:
// the head and the eyes come from there). A mix takes each group of slots from an outfit of its own and its colours
// from one of the ready soldiers' swatch maps: every part's UVs point into the same swatch layout, so any map dresses
// any mix. Deterministic: MIXES soldiers, the same on every machine.
const MIXES = 10;
const GROUPS = {
	face: ["02HAIR", "03EBRL", "04EBRR", "07EARL", "08EARR", "09FCHR", "35NOSE", "36TETH"],
	helmet: ["22AHED", "23AFAC"],
	torso: ["10TORS", "11AUPL", "12AUPR", "13ALWL", "14ALWR", "15HNDL", "16HNDR", "29ASHL", "30ASHR", "31AEBL", "32AEBR"],
	legs: ["17HIPS", "18LEGL", "19LEGR", "20FOTL", "21FOTR", "33AKNL", "34AKNR", "25AHPF", "26AHPB", "27AHPL", "28AHPR"],
	pack: ["24ABAC"],
};
const BASE_PARTS = ["01HEAD", "05EYEL", "06EYER"];
function mixRecipes(assets, palettes) {
	const dir = "Assets/Synty/SidekickCharacters/Resources/Meshes";
	const sets = [...new Set([...assets.keys()].map(k => /Outfits\/ScifiSoldiers\/SK_SCFI_SOLD_(\d\d)_/.exec(k)?.[1]).filter(Boolean))].sort();
	let seed = 20261128;
	const pick = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 4294967296 * n); };
	const out = [];
	for (let k = 0; k < MIXES; k++) {
		const of = Object.fromEntries(Object.keys(GROUPS).map(g => [g, sets[pick(sets.length)]]));
		if (of.torso === of.legs && of.legs === of.helmet) of.legs = sets[(sets.indexOf(of.legs) + 1 + pick(sets.length - 1)) % sets.length];   // never a ready soldier again
		const parts = [];
		for (const slot of BASE_PARTS) parts.push(`${dir}/Species/Humans/SK_HUMN_BASE_01_${slot}_HU01.fbx`);
		for (const [g, slots] of Object.entries(GROUPS)) for (const slot of slots) parts.push(`${dir}/Outfits/ScifiSoldiers/SK_SCFI_SOLD_${of[g]}_${slot}_HU01.fbx`);
		out.push({ name: `Mix_${String(k + 1).padStart(2, "0")}`, of, palette: palettes[pick(palettes.length)], parts: parts.filter(f => assets.has(f)) });
	}
	return out;
}
/** A mix as a body on the shared rig: the importer assembles the parts, the result is bound to the rig's joints by name. */
function mixBody(assets, recipe, rig, palette) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "animation-playground-parts-"));
	try {
		const files = recipe.parts.map(f => { const to = path.join(tmp, path.basename(f)); fs.writeFileSync(to, assets.get(f)); return to; });
		const torso = files.find(f => f.includes("_10TORS_")), others = files.filter(f => f !== torso);
		const code = "import sys, json; sys.path.insert(0, sys.argv[1]); import models; print('RESULT ' + json.dumps(models.convert(*json.loads(sys.argv[2]))))";
		const res = execFileSync(IMPORTER_PYTHON, ["-c", code, path.join(IMPORTERS, "common-importers"), JSON.stringify([torso, "fbx", tmp, "mix", { parts: others, foldBones: ["*_dyn_*"], dropBones: ["ik_*"], jointOrder: "name" }])], { maxBuffer: 64 << 20 }).toString();
		const glb = readGlb(path.join(tmp, "mix.glb")), J = glb.json, skin = J.skins[0];
		const parent = new Map(); J.nodes.forEach((n, i) => { for (const c of n.children || []) parent.set(c, i); });
		const byName = new Map(rig.map((jt, k) => [jt.name, k]));
		// the glb's joint -> the rig's: by name, else the nearest bone above that the rig has
		const toRig = skin.joints.map(node => { let n = node; while (n !== undefined && !byName.has(J.nodes[n].name)) n = parent.get(n); return n === undefined ? 0 : byName.get(J.nodes[n].name); });
		const ibm = readAccessor(glb, skin.inverseBindMatrices).array;
		// is it the rig's frame (left hand at +X) or turned half round? and how far its bind is from the rig's
		const bindOf = name => { const k = skin.joints.findIndex(n => J.nodes[n].name === name); const w = m4.invert(Array.from(ibm.subarray(k * 16, k * 16 + 16))); return [w[12], w[13], w[14]]; };
		const turn = bindOf("hand_l")[0] < 0 ? -1 : 1;
		let drift = 0;
		skin.joints.forEach((node, k) => { const r = byName.get(J.nodes[node].name); if (r === undefined) return; const w = m4.invert(Array.from(ibm.subarray(k * 16, k * 16 + 16))); drift = Math.max(drift, Math.hypot(w[12] * turn - rig[r].pos[0], w[13] - rig[r].pos[1], w[14] * turn - rig[r].pos[2])); });
		const P = [], N = [], U = [], W = [], I = [], X = [];
		for (const mesh of J.meshes) for (const prim of mesh.primitives) {
			const base = P.length / 3, a = prim.attributes;
			const pos = readAccessor(glb, a.POSITION).array, nor = readAccessor(glb, a.NORMAL).array, uv = a.TEXCOORD_0 !== undefined ? readAccessor(glb, a.TEXCOORD_0).array : new Float32Array(pos.length / 3 * 2);
			const jo = readAccessor(glb, a.JOINTS_0).array, we = readAccessor(glb, a.WEIGHTS_0), norm = we.accessor.componentType === 5126 ? 1 : we.accessor.componentType === 5123 ? 65535 : 255;
			for (let v = 0; v < pos.length / 3; v++) {
				P.push(pos[v * 3] * turn, pos[v * 3 + 1], pos[v * 3 + 2] * turn); N.push(nor[v * 3] * turn, nor[v * 3 + 1], nor[v * 3 + 2] * turn); U.push(uv[v * 2], uv[v * 2 + 1]);
				// several of the glb's joints can land on one of the rig's: their weights add up
				const sum = new Map();
				for (let c = 0; c < 4; c++) { const w = we.array[v * 4 + c] / norm; if (w > 0) { const r = toRig[jo[v * 4 + c]]; sum.set(r, (sum.get(r) || 0) + w); } }
				const top = [...sum].sort((x, y) => y[1] - x[1]).slice(0, 4), total = top.reduce((t, e) => t + e[1], 0) || 1;
				for (let c = 0; c < 4; c++) { I.push(top[c] ? top[c][0] : 0); W.push(top[c] ? top[c][1] / total : 0); }
			}
			const idx = readAccessor(glb, prim.indices).array;
			for (let i = 0; i < idx.length; i++) X.push(base + idx[i]);
		}
		let minY = Infinity, maxY = -Infinity;
		for (let v = 1; v < P.length; v += 3) { minY = Math.min(minY, P[v]); maxY = Math.max(maxY, P[v]); }
		const lost = skin.joints.filter(n => !byName.has(J.nodes[n].name)).map(n => J.nodes[n].name);
		return { name: recipe.name, rig, position: new Float32Array(P), normal: new Float32Array(N), uv: new Float32Array(U), weights: new Float32Array(W), index: new Uint16Array(I), indices: new Uint32Array(X),
			minY, maxY, bodyType: 0, map: palette, mixed: recipe.of, bindDrift: drift, folded: lost, turned: turn < 0 };
	} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- the Unity package (as examples/synty/tools/sidekick-source.mjs reads it)
const LOOSE = /_dyn_/;        // an outfit's own loose bones (straps, hair: for Unity's dynamics), not part of the shared rig
const HELPER = /^ik_/;        // the armature's IK targets and settings: nothing is skinned to them
function readPackage(file) {
	const tar = zlib.gunzipSync(fs.readFileSync(file), { maxOutputLength: 2 ** 31 - 1 });
	const members = new Map();
	for (let at = 0; at + 512 <= tar.length;) {
		const name = tar.toString("utf8", at, at + 100).replace(/\0.*$/, "");
		if (!name) break;
		const size = parseInt(tar.toString("ascii", at + 124, at + 136).replace(/\0.*$/, "").trim() || "0", 8);
		if (tar[at + 156] === 0x30 || tar[at + 156] === 0) members.set(name.replace(/^\.\//, ""), tar.subarray(at + 512, at + 512 + size));
		at += 512 + Math.ceil(size / 512) * 512;
	}
	const assets = new Map();
	for (const [name, data] of members) if (name.endsWith("/pathname")) { const asset = members.get(name.replace(/pathname$/, "asset")); if (asset) assets.set(data.toString("utf8").split("\n")[0].trim(), asset); }
	return assets;
}
const num = (text, key) => { const m = new RegExp(`${key}: (-?[0-9.eE+-]+)`).exec(text); return m ? +m[1] : 0; };
const vec = text => { const m = /\{x: ([^,]+),\s*y: ([^,]+),\s*z: ([^,}]+)(?:,\s*w: ([^}]+))?\}/.exec(text); return m[4] === undefined ? [+m[1], +m[2], +m[3]] : [+m[1], +m[2], +m[3], +m[4]]; };
function section(lines, key, from = 0) {
	let a = -1;
	for (let i = from; i < lines.length; i++) if (lines[i].startsWith(key)) { a = i; break; }
	if (a < 0) throw new Error("no " + key.trim());
	const indent = key.length - key.trimStart().length;
	let b = a + 1;
	while (b < lines.length && (lines[b].length - lines[b].trimStart().length > indent || lines[b].startsWith(" ".repeat(indent) + "- "))) b++;
	return { a, b };
}
function readMesh(text) {
	const lines = text.split(/\r?\n/);
	const data = section(lines, "  m_VertexData:");
	const count = num(lines.slice(data.a, data.a + 4).join("\n"), "m_VertexCount");
	const channels = [];
	for (let i = data.a; i < data.b; i++) if (/^\s*- stream: \d+$/.test(lines[i])) channels.push({ stream: +lines[i].split(": ")[1], offset: +lines[i + 1].split(": ")[1], format: +lines[i + 2].split(": ")[1], dimension: +lines[i + 3].split(": ")[1] });
	const raw = Buffer.from(lines.slice(data.a, data.b).find(l => l.trim().startsWith("_typelessdata:")).split(": ")[1].trim(), "hex");
	const bytesOf = c => { if (c.format !== 0 && c.format !== 10 && c.format !== 11) throw new Error("vertex format " + c.format); return 4 * c.dimension; };
	const strides = [], starts = [];
	for (const c of channels) if (c.dimension) strides[c.stream] = Math.max(strides[c.stream] || 0, c.offset + bytesOf(c));
	for (let s = 0, at = 0; s < strides.length; s++) { starts[s] = at; at += (strides[s] || 0) * count; at = Math.ceil(at / 16) * 16; }
	const channel = (k, int) => {
		const c = channels[k];
		if (!c || !c.dimension) return null;
		const out = int ? new Uint32Array(count * c.dimension) : new Float32Array(count * c.dimension);
		for (let v = 0; v < count; v++) for (let d = 0; d < c.dimension; d++) { const o = starts[c.stream] + v * strides[c.stream] + c.offset + d * 4; out[v * c.dimension + d] = int ? raw.readUInt32LE(o) : raw.readFloatLE(o); }
		return { array: out, dimension: c.dimension };
	};
	const format = num(text, "m_IndexFormat");
	const ib = Buffer.from(lines.find(l => l.startsWith("  m_IndexBuffer:")).split(": ")[1].trim(), "hex");
	const indices = new Uint32Array(ib.length / (format ? 4 : 2));
	for (let i = 0; i < indices.length; i++) indices[i] = format ? ib.readUInt32LE(i * 4) : ib.readUInt16LE(i * 2);
	const bind = section(lines, "  m_BindPose:"), poses = [];
	for (let i = bind.a + 1; i < bind.b; i += 16) {
		const m = new Array(16);   // Unity e<row><col> -> column major
		for (let k = 0; k < 16; k++) { const mm = /e(\d)(\d): (\S+)/.exec(lines[i + k]); m[+mm[2] * 4 + +mm[1]] = +mm[3]; }
		poses.push(m);
	}
	return { count, position: channel(0).array, normal: channel(1).array, uv: channel(4).array, weights: channel(12).array, joints: channel(13, true).array, indices, poses };
}
function readPrefab(text) {
	const objects = new Map(), transforms = new Map();
	let bones = null;
	for (const doc of text.split(/^--- /m).slice(1)) {
		const head = /^!u!(\d+) &(-?\d+)/.exec(doc);
		if (!head) continue;
		const id = head[2];
		if (head[1] === "1") objects.set(id, /m_Name: (.*)/.exec(doc)[1].trim());
		else if (head[1] === "4") transforms.set(id, { object: /m_GameObject: \{fileID: (-?\d+)\}/.exec(doc)[1], father: /m_Father: \{fileID: (-?\d+)\}/.exec(doc)[1],
			local: m4.trs(vec(/m_LocalPosition: (\{[^}]*\})/.exec(doc)[1]), vec(/m_LocalRotation: (\{[^}]*\})/.exec(doc)[1]), vec(/m_LocalScale: (\{[^}]*\})/.exec(doc)[1])) });
		else if (head[1] === "137") bones = [.../m_Bones:\s*\n((?:\s*- \{fileID: -?\d+\}\s*\n)+)/.exec(doc)[1].matchAll(/fileID: (-?\d+)/g)].map(m => m[1]);
	}
	if (!bones) throw new Error("the prefab has no skinned renderer");
	for (const t of transforms.values()) t.name = objects.get(t.object);
	return { transforms, bones };
}
// Unity's frame is left handed with the character's left at -X: x is negated, the triangles turned.
const mirror = m => { const o = m.slice(); for (const k of [1, 2, 3, 4, 8, 12]) o[k] = -o[k]; return o; };   // S M S, S = diag(-1, 1, 1)

/** One ready character of the package: its rig (joints by name, parents first) and its skinned vertices. */
function readBody(assets, dir, name) {
	const mesh = readMesh(assets.get(`${dir}/Meshes/${name}.asset`).toString("utf8"));
	const prefab = readPrefab(assets.get(`${dir}/${name}.prefab`).toString("utf8"));
	const T = id => prefab.transforms.get(id);
	const jointOf = new Map(), joints = [];
	prefab.bones.forEach((id, k) => {
		if (!LOOSE.test(T(id).name) && !jointOf.has(id)) { jointOf.set(id, joints.length); joints.push({ id, name: T(id).name, world: mirror(m4.invert(mesh.poses[k])) }); }
	});
	const slot = prefab.bones.map(id => {
		while (LOOSE.test(T(id).name)) id = T(id).father;   // a loose bone's vertices ride the bone it hangs from
		if (!jointOf.has(id)) { jointOf.set(id, joints.length); joints.push({ id, name: T(id).name, world: null }); }
		return jointOf.get(id);
	});
	// the skeleton whole (everything under "root"), so every character has the same joints
	const under = id => { for (let p = id; prefab.transforms.has(p); p = T(p).father) if (T(p).name === "root") return true; return false; };
	for (const [id, t] of prefab.transforms) if (!jointOf.has(id) && under(id) && !LOOSE.test(t.name) && !HELPER.test(t.name)) { jointOf.set(id, joints.length); joints.push({ id, name: t.name, world: null }); }
	for (const jt of joints) { const father = T(jt.id).father; jt.parent = jointOf.has(father) ? jointOf.get(father) : -1; }
	const stand = jt => { if (jt.world) return jt.world; const local = mirror(T(jt.id).local); return jt.world = jt.parent < 0 ? local : m4.mul(stand(joints[jt.parent]), local); };
	joints.forEach(stand);
	const depth = jt => { let d = 0; for (let p = jt.parent; p >= 0; p = joints[p].parent) d++; return d; };
	const order = joints.map((jt, j) => j).sort((a, b) => depth(joints[a]) - depth(joints[b]) || (joints[a].name < joints[b].name ? -1 : 1));
	const place = new Array(joints.length); order.forEach((j, k) => { place[j] = k; });
	const rig = order.map(j => ({ name: joints[j].name, parent: joints[j].parent < 0 ? -1 : place[joints[j].parent], world: joints[j].world }));
	for (const jt of rig) {
		// scale-free: the bind matrices carry the armature's unit scale in places; keep rotation and position
		const r = q.fromMat(jt.world), p = [jt.world[12], jt.world[13], jt.world[14]];
		jt.rot = r; jt.pos = p; jt.world = m4.trs(p, r, [1, 1, 1]);
	}
	for (const jt of rig) {
		const par = jt.parent < 0 ? null : rig[jt.parent];
		jt.localR = par ? q.norm(q.mul(q.conj(par.rot), jt.rot)) : jt.rot;
		jt.localT = par ? q.rotate(q.conj(par.rot), v3.sub(jt.pos, par.pos)) : jt.pos;
	}
	const n = mesh.count;
	const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), uv = new Float32Array(n * 2), weights = new Float32Array(n * 4), index = new Uint16Array(n * 4);
	for (let v = 0; v < n; v++) {
		position.set([-mesh.position[v * 3], mesh.position[v * 3 + 1], mesh.position[v * 3 + 2]], v * 3);
		normal.set([-mesh.normal[v * 3], mesh.normal[v * 3 + 1], mesh.normal[v * 3 + 2]], v * 3);
		uv.set([mesh.uv[v * 2], 1 - mesh.uv[v * 2 + 1]], v * 2);
		let sum = 0;
		for (let c = 0; c < 4; c++) sum += mesh.weights[v * 4 + c];
		for (let c = 0; c < 4; c++) { const w = mesh.weights[v * 4 + c] / (sum || 1); weights[v * 4 + c] = w; index[v * 4 + c] = w > 0 ? place[slot[mesh.joints[v * 4 + c]]] : 0; }
	}
	const indices = new Uint32Array(mesh.indices.length);
	for (let i = 0; i < indices.length; i += 3) { indices[i] = mesh.indices[i]; indices[i + 1] = mesh.indices[i + 2]; indices[i + 2] = mesh.indices[i + 1]; }
	let minY = Infinity, maxY = -Infinity;
	for (let v = 0; v < n; v++) { minY = Math.min(minY, position[v * 3 + 1]); maxY = Math.max(maxY, position[v * 3 + 1]); }
	const type = /BodyTypeValue: (-?[0-9.]+)/.exec(assets.get(`${dir}/${name}.sk`)?.toString("utf8") || "");
	const map = pngDecode(assets.get(`${dir}/Textures/T_${name}ColorMap.png`));
	return { name, rig, position, normal, uv, weights, index, indices, minY, maxY, bodyType: type ? +type[1] : 0, map };
}

function rigNodes(J, rig) {
	J.nodes = rig.map(jt => ({ name: jt.name, translation: jt.localT, rotation: jt.localR }));
	rig.forEach((jt, k) => { if (jt.parent >= 0) (J.nodes[jt.parent].children ??= []).push(k); });
	return rig.map((jt, k) => jt.parent < 0 ? k : -1).filter(k => k >= 0);
}
function rigSkin(g, rig) {
	const ibm = new Float32Array(rig.length * 16);
	rig.forEach((jt, k) => ibm.set(m4.invert(jt.world), k * 16));
	g.json.skins = [{ joints: rig.map((_, k) => k), inverseBindMatrices: g.accessor(ibm, "MAT4", 5126) }];
}
/** glTF animations from baked clips: rotation tracks where a joint leaves its rest, translations for root and pelvis. */
function writeAnimations(g, rig, clips, { inPlace }) {
	const J = g.json, timeOf = new Map();
	const times = n => { if (!timeOf.has(n)) { const t = new Float32Array(n); for (let f = 0; f < n; f++) t[f] = f / RATE; timeOf.set(n, g.accessor(t, "SCALAR", 5126, { minmax: true })); } return timeOf.get(n); };
	const rootJ = rig.findIndex(jt => jt.name === "root"), pelvisJ = rig.findIndex(jt => jt.name === "pelvis");
	J.animations = clips.map(c => {
		const samplers = [], channels = [];
		const track = (node, pathName, values) => { samplers.push({ input: times(c.frames), output: g.accessor(values, pathName === "rotation" ? "VEC4" : "VEC3", 5126), interpolation: "LINEAR" }); channels.push({ sampler: samplers.length - 1, target: { node, path: pathName } }); };
		rig.forEach((jt, j) => {
			if (inPlace && j === rootJ) return;
			const r = c.rots[j];
			let moves = false;
			for (let f = 0; f < c.frames && !moves; f++) { const d = Math.abs(r[f * 4] * jt.localR[0] + r[f * 4 + 1] * jt.localR[1] + r[f * 4 + 2] * jt.localR[2] + r[f * 4 + 3] * jt.localR[3]); if (d < 0.99999) moves = true; }
			if (moves) track(j, "rotation", r);
		});
		if (!inPlace && c.rootMoves) track(rootJ, "translation", c.rootT);
		track(pelvisJ, "translation", c.pelvisT);
		return { name: c.name, samplers, channels };
	});
}

// ---------------------------------------------------------------- the clips
function listZip(zip) { return execFileSync("unzip", ["-Z1", zip], { maxBuffer: 64 << 20 }).toString().split(/\r?\n/).filter(Boolean); }
/** Every clip of the packs: { name, pack, category, base (the FBX's name), member, zip, rm: the _RM twin's entry }. */
function wantedClips() {
	const out = [];
	for (const p of PACKS) {
		const takes = [];
		for (const member of listZip(sources[p.id])) {
			const m = /\/Sidekick\/(Masculine|Feminine|Neutral)\/(.*\/)?(A_MOD_[A-Za-z]+_(.+?)_(Masc|Femn|Neut))\.fbx$/.exec(member);
			if (!m) continue;
			if (m[1] === "Feminine" && !FEMININE) continue;
			takes.push({ pack: p.id, zip: sources[p.id], member, base: m[3], category: (m[2] || "").replace(/\/$/, "") || (m[1] === "Neutral" ? "Neutral" : "Base"), plain: m[4], take: m[5] });
		}
		const byKey = new Map(takes.map(t => [t.plain + "|" + t.take, t]));
		for (const t of takes) {
			if (/_RM[VH]?$/.test(t.plain)) continue;
			const rm = byKey.get(t.plain + "_RM|" + t.take);
			out.push({ ...t, name: `${p.id}_${t.plain}${t.take === "Femn" ? "_Femn" : ""}`, rm });
		}
	}
	return out;
}
/** Blender's glb of every FBX in the list that the cache lacks (at most MAX_NEW of them); returns how many are left. */
function convertMissing(entries) {
	fs.mkdirSync(CACHE, { recursive: true });
	const missing = entries.filter(e => !fs.existsSync(path.join(CACHE, e.base + ".glb")));
	if (!missing.length || CHECK) return missing.length;
	if (!fs.existsSync(BLENDER) && BLENDER.includes("/")) { console.error(`animation-playground: Blender is needed to convert ${missing.length} FBX clips and is not at ${BLENDER} (pass --blender <path>).`); process.exit(2); }
	const now = missing.slice(0, MAX_NEW);
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "animation-playground-"));
	try {
		for (const zip of new Set(now.map(e => e.zip))) {
			const mine = now.filter(e => e.zip === zip);
			for (let i = 0; i < mine.length; i += 40) {
				const batch = mine.slice(i, i + 40);
				execFileSync("unzip", ["-q", "-o", "-j", zip, ...batch.map(e => e.member), "-d", tmp]);
				execFileSync(BLENDER, ["-b", "--python", path.join(here, "blender-clip.py"), "--", CACHE, ...batch.map(e => path.join(tmp, e.base + ".fbx"))], { stdio: "ignore" });
				for (const e of batch) { fs.rmSync(path.join(tmp, e.base + ".fbx"), { force: true }); if (!fs.existsSync(path.join(CACHE, e.base + ".glb"))) throw new Error(`Blender did not write ${e.base}.glb`); }
				console.log(`blender: ${batch.length} clips of ${path.basename(zip)} (${missing.length - now.indexOf(batch[batch.length - 1]) - 1} left)`);
			}
		}
	} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
	return missing.length - now.length;
}

function sampleTrack(track, t, n) {
	const { times, values } = track, k = times.length;
	if (k === 1 || t <= times[0]) return Array.from(values.subarray(0, n));
	if (t >= times[k - 1]) return Array.from(values.subarray((k - 1) * n, k * n));
	let i = Math.min(k - 2, Math.max(0, Math.floor((t - times[0]) / (times[k - 1] - times[0]) * (k - 1))));
	while (i > 0 && times[i] > t) i--;
	while (i < k - 2 && times[i + 1] <= t) i++;
	const a = values.subarray(i * n, (i + 1) * n), b = values.subarray((i + 1) * n, (i + 2) * n), w = (t - times[i]) / (times[i + 1] - times[i]);
	if (n === 4) { const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return q.norm([0, 1, 2, 3].map(c => a[c] + (s * b[c] - a[c]) * w)); }
	return [0, 1, 2].map(c => a[c] + (b[c] - a[c]) * w);
}
/** A cached clip glb opened for sampling: world(t) -> (node name -> world matrix), its bind worlds, its span. */
function openClip(base) {
	const glb = readGlb(path.join(CACHE, base + ".glb")), J = glb.json, anim = J.animations[0];
	const tracks = new Map();
	let t0 = Infinity, t1 = 0;
	for (const ch of anim.channels) {
		if (ch.target.path !== "translation" && ch.target.path !== "rotation") continue;
		const s = anim.samplers[ch.sampler], times = readAccessor(glb, s.input).array, values = readAccessor(glb, s.output).array;
		t0 = Math.min(t0, times[0]); t1 = Math.max(t1, times[times.length - 1]);
		(tracks.get(ch.target.node) ?? tracks.set(ch.target.node, {}).get(ch.target.node))[ch.target.path] = { times, values };
	}
	const parent = new Map();
	J.nodes.forEach((n, i) => { for (const c of n.children || []) parent.set(c, i); });
	const byName = new Map(J.nodes.map((n, i) => [n.name, i]));
	const world = t => {
		const W = new Array(J.nodes.length);
		const at = i => {
			if (W[i]) return W[i];
			const n = J.nodes[i], tr = tracks.get(i);
			const local = m4.trs(tr?.translation ? sampleTrack(tr.translation, t, 3) : n.translation || [0, 0, 0], tr?.rotation ? sampleTrack(tr.rotation, t, 4) : n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]);
			return W[i] = parent.has(i) ? m4.mul(at(parent.get(i)), local) : local;
		};
		return name => at(byName.get(name));
	};
	// the armature's bind pose: the skin's inverse binds, under the armature's own transform
	const skin = J.skins[0], ibm = readAccessor(glb, skin.inverseBindMatrices).array, bind = new Map();
	const skinRoot = J.nodes.findIndex(n => n.skin !== undefined);
	skin.joints.forEach((node, k) => bind.set(J.nodes[node].name, m4.invert(Array.from(ibm.subarray(k * 16, k * 16 + 16)))));
	return { world, bind, has: name => byName.has(name), t0, dur: t1 - t0, armature: J.scenes[0].nodes.map(i => J.nodes[i]), skinRoot };
}
const yawOf = r => { const f = q.rotate(r, [0, 0, 1]); return Math.atan2(f[0], f[2]); };

/**
 * A clip on a rig: per joint local rotations, root and pelvis translations, RATE keys a second.
 * World rotations are taken away from the armature's bind and applied to the rig's: wr = clip(t) * bind^-1 * rigBind.
 */
function bake(rig, entry, cache) {
	const src = cache(entry.rm ? entry.rm.base : entry.base);
	const frames = Math.max(2, Math.round(src.dur * RATE) + 1);
	const rootJ = rig.findIndex(jt => jt.name === "root"), pelvisJ = rig.findIndex(jt => jt.name === "pelvis");
	// The armature's bind pose, in the glb's world (Blender writes the inverse binds with the armature object's own
	// transform in them: metres, Y up, as the clip's worlds). Taken from the pack's T-pose file for every clip: many of
	// the FBX files have no bind pose of their own and Blender then takes a frame of the clip for it (Walk_F's "bind"
	// has the arms down), which would cancel the clip.
	const tpose = cache(TPOSE).bind;
	const bindR = rig.map(jt => tpose.has(jt.name) ? q.fromMat(tpose.get(jt.name)) : null);
	const hip = rig[pelvisJ].pos[1] / (tpose.get("pelvis")[13] || 1);
	const rots = rig.map(() => new Float32Array(frames * 4)), rootT = new Float32Array(frames * 3), pelvisT = new Float32Array(frames * 3);
	const feet = ["foot_l", "foot_r"].map(n => rig.findIndex(jt => jt.name === n)), steps = [];
	let rootMoves = false, first = null, last = null;
	for (let f = 0; f < frames; f++) {
		const t = src.t0 + Math.min(f / RATE, src.dur), at = src.world(t);
		const wr = new Array(rig.length), wp = new Array(rig.length);
		rig.forEach((jt, j) => {
			const par = jt.parent;
			if (bindR[j] && src.has(jt.name)) {
				const W = at(jt.name);
				wr[j] = q.norm(q.mul(q.mul(q.fromMat(W), q.conj(bindR[j])), jt.rot));
				if (j === rootJ) wp[j] = [W[12], W[13], W[14]];
				else if (j === pelvisJ) { const R = at("root"), rr = q.fromMat(R), rel = q.rotate(q.conj(rr), v3.sub([W[12], W[13], W[14]], [R[12], R[13], R[14]])); wp[j] = v3.add(wp[rootJ], q.rotate(q.mul(q.mul(rr, q.conj(bindR[rootJ])), rig[rootJ].rot), q.rotate(q.conj(q.mul(q.conj(bindR[rootJ]), rig[rootJ].rot)), v3.scale(rel, hip)))); }
				else wp[j] = v3.add(wp[par], q.rotate(wr[par], jt.localT));
			} else { wr[j] = par < 0 ? jt.rot : q.norm(q.mul(wr[par], jt.localR)); wp[j] = par < 0 ? jt.pos : v3.add(wp[par], q.rotate(wr[par], jt.localT)); }
			rots[j].set(q.canon(par < 0 ? wr[j] : q.norm(q.mul(q.conj(wr[par]), wr[j]))), f * 4);
		});
		rootT.set(wp[rootJ], f * 3);
		pelvisT.set(q.rotate(q.conj(wr[rootJ]), v3.sub(wp[pelvisJ], wp[rootJ])), f * 3);
		if (f === 0) first = { p: wp[rootJ], r: wr[rootJ], wr, pel: Array.from(pelvisT.subarray(0, 3)) };
		last = { p: wp[rootJ], r: wr[rootJ], wr, pel: Array.from(pelvisT.subarray(f * 3, f * 3 + 3)) };
		if (v3.len(v3.sub(wp[rootJ], first.p)) > 1e-4 || Math.abs(q.mul(q.conj(first.r), wr[rootJ])[3]) < 0.999999) rootMoves = true;
		steps.push(feet.map(j => v3.sub(wp[j], wp[rootJ])));
	}
	for (const r of rots) for (let f = 1; f < frames; f++) { const a = f * 4 - 4, b = f * 4; if (r[a] * r[b] + r[a + 1] * r[b + 1] + r[a + 2] * r[b + 2] + r[a + 3] * r[b + 3] < 0) for (let c = 0; c < 4; c++) r[b + c] = -r[b + c]; }
	// a loop ends where it starts (under the root): the largest turn of any joint between the first and the last frame
	let apart = 0;
	rig.forEach((jt, j) => { if (j === rootJ) return; const a = rots[j].subarray(0, 4), b = rots[j].subarray((frames - 1) * 4, frames * 4); apart = Math.max(apart, 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])))); });
	apart = Math.max(apart, v3.len(v3.sub(first.pel, last.pel)) * 4);
	const travel = v3.sub(last.p, first.p), yaw = yawOf(last.r) - yawOf(first.r);
	return { name: entry.name, frames, dur: (frames - 1) / RATE, rots, rootT, pelvisT, rootMoves, apart,
		travel: q.rotate(q.conj(q.mul(first.r, q.conj(rig[rootJ].rot))), travel), yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)) };
}
/** How far the body under the root of an _RM take is from its in-place twin: metres at the pelvis, over a few frames. */
function twinDrift(entry, cache) {
	const a = cache(entry.base), b = cache(entry.rm.base);
	let worst = 0;
	for (let k = 0; k <= 4; k++) {
		const u = k / 4, wa = a.world(a.t0 + u * a.dur), wb = b.world(b.t0 + u * b.dur);
		const rel = w => { const R = w("root"), P = w("pelvis"); return m4.mul(m4.invert(R), P); };
		const ma = rel(wa), mb = rel(wb);
		worst = Math.max(worst, Math.hypot(ma[12] - mb[12], ma[13] - mb[13], ma[14] - mb[14]) * 0.01);
	}
	return worst;
}

// ---------------------------------------------------------------- run
const clipList = wantedClips();
const fbxList = clipList.flatMap(c => c.rm ? [c, c.rm] : [c]);
console.log(`packs: ${PACKS.map(p => `${p.file} ${clipList.filter(c => c.pack === p.id).length} clips (${clipList.filter(c => c.pack === p.id && c.rm).length} with a root-motion twin)`).join(", ")}; ${fbxList.length} FBX files`);
const left = convertMissing(fbxList);
if (CHECK) { console.log(left ? `${left} FBX clips not converted yet` : "every clip is converted"); process.exit(left ? 3 : 0); }
if (left) { console.log(`${left} FBX clips left: run again`); process.exit(3); }

const assets = readPackage(sources.package);
const found = [];
for (const p of assets.keys()) { const m = /^(Assets\/Synty\/SidekickCharacters\/Characters\/[^/]+\/([^/]+))\/\2\.prefab$/.exec(p); if (m) found.push({ dir: m[1], name: m[2] }); }
// the soldiers first (the first of them carries the starter clips), then the bare human bodies
found.sort((a, b) => (/Soldier/.test(b.name) - /Soldier/.test(a.name)) || (a.name < b.name ? -1 : 1));
const bodies = found.map(f => readBody(assets, f.dir, f.name));
const ref = bodies[0].rig;
for (const b of bodies) {
	const same = b.rig.length === ref.length && b.rig.every((jt, k) => jt.name === ref[k].name && jt.parent === ref[k].parent);
	let drift = 0, turn = 0;
	if (same) b.rig.forEach((jt, k) => { drift = Math.max(drift, v3.len(v3.sub(jt.pos, ref[k].pos))); turn = Math.max(turn, 2 * Math.acos(Math.min(1, Math.abs(jt.rot[0] * ref[k].rot[0] + jt.rot[1] * ref[k].rot[1] + jt.rot[2] * ref[k].rot[2] + jt.rot[3] * ref[k].rot[3])))); });
	b.sameRig = same; b.drift = drift;
	console.log(`  ${b.name.padEnd(18)} ${String(b.position.length / 3).padStart(6)} verts ${String(b.indices.length / 3).padStart(6)} tris, ${b.rig.length} joints, y ${b.minY.toFixed(3)}..${b.maxY.toFixed(3)}, body type ${b.bodyType}, map ${b.map.w}x${b.map.h}; rig ${same ? `as the first's: joints ${(drift * 1000).toFixed(1)} mm, ${(turn * 57.3).toFixed(2)} deg apart at most` : "DIFFERENT joints"}`);
	if (!same) throw new Error(`${b.name}: not the shared skeleton (${b.rig.length} joints against ${ref.length})`);
}
if (!NO_MIXES) {
	if (!fs.existsSync(IMPORTER_PYTHON)) {
		console.error(`animation-playground: the mixed soldiers need the FBX importer of libraries/agpu-importers-common, which is not set up here (${IMPORTER_PYTHON} is missing).\n  In libraries/agpu-importers-common: python3 ../../editor-rs/hosts/python/deps.py sync Editor/python && python3 Editor/python/common-importers/native/build.py\n  or pass --no-mixes (the scene then needs: node tools/make-scene.mjs --bodies 6).`);
		process.exit(2);
	}
	const ready = bodies.filter(b => /Soldier/.test(b.name));
	for (const recipe of mixRecipes(assets, ready.map(b => b.name))) {
		const b = mixBody(assets, recipe, ref, ready.find(r => r.name === recipe.palette).map);
		b.sameRig = true; b.drift = 0;
		bodies.push(b);
		console.log(`  ${b.name.padEnd(18)} ${String(b.position.length / 3).padStart(6)} verts ${String(b.indices.length / 3).padStart(6)} tris from ${recipe.parts.length} parts (${Object.entries(recipe.of).map(([g, n]) => `${g} ${n}`).join(", ")}; colours of ${recipe.palette}), y ${b.minY.toFixed(3)}..${b.maxY.toFixed(3)}; bind ${(b.bindDrift * 1000).toFixed(1)} mm from the rig's${b.turned ? ", turned half round" : ""}${b.folded.length ? `; onto their parents: ${[...new Set(b.folded)].join(" ")}` : ""}`);
	}
}
const handL = ref.find(jt => jt.name === "hand_l"), head = ref.find(jt => jt.name === "head"), eye = ref.find(jt => jt.name === "eye_l");
console.log(`rig: ${ref.length} joints; pelvis at y ${ref.find(jt => jt.name === "pelvis").pos[1].toFixed(3)} m, head ${head.pos[1].toFixed(3)}, the left hand at x ${handL.pos[0].toFixed(3)} (> 0), the eyes at z ${eye.pos[2].toFixed(3)} (> 0: facing +Z)`);

const opened = new Map();
const cache = base => { if (!opened.has(base)) { if (opened.size > 24) opened.delete(opened.keys().next().value); opened.set(base, openClip(base)); } return opened.get(base); };
// the clips' armature against the characters' rig, once: names and bind
{
	const src = cache(clipList[0].base);
	const missing = ref.filter(jt => !src.has(jt.name)).map(jt => jt.name);
	console.log(`armature: ${src.bind.size} bones in the clips; ${ref.length - missing.length} of the rig's ${ref.length} joints driven by name${missing.length ? `, at rest: ${missing.join(" ")}` : ""}`);
}

fs.mkdirSync(path.join(OUT, "soldiers"), { recursive: true });
fs.mkdirSync(path.join(OUT, "clips"), { recursive: true });
const catalogue = [];
let worstTwin = 0, totalFrames = 0;
const twinsApart = [];
for (const p of PACKS) {
	const mine = clipList.filter(c => c.pack === p.id), baked = [];
	for (const e of mine) {
		const c = bake(ref, e, cache);
		if (e.rm) { const d = twinDrift(e, cache); worstTwin = Math.max(worstTwin, d); if (d > 0.005) twinsApart.push(`${e.name} ${(d * 1000).toFixed(0)} mm`); }
		// what a clip is: a loop (cyclic by content: locomotion, stances, dances), an enter / exit of a stance, a
		// transition between gaits, a pose set (the additive lean and look clips: a few key poses), or done once
		const closes = c.apart < 0.12 && c.frames > 8;
		const kind = /Additive|TPose/.test(e.plain) ? "poses" : /_Enter(_|$)/.test(e.plain) ? "enter" : /_Exit(_|$)/.test(e.plain) ? "exit"
			: /_To[A-Z]|^Turn_|^Jump_|^Land_/.test(e.plain) ? "transition"
			: p.id === "BL" && /^Locomotion\/(Walk|Run|Sprint|Crouch)/.test(e.category) ? "loop"   // gaits: some end a frame short of their start (seamDegrees)
			: closes && (/_Loop$/.test(e.plain) || (p.id === "BL" && /^(Idle|Locomotion|InAir)/.test(e.category)) || (p.id === "IDL" && e.plain === "Base") || (p.id === "EMOT" && /^(Dance_|Base_Idle|Celebrate_Clapping)/.test(e.plain))) ? "loop" : "once";
		const loop = kind === "loop";
		const moving = c.rootMoves && (Math.hypot(c.travel[0], c.travel[2]) > 0.02 || Math.abs(c.yaw) > 0.02 || Math.abs(c.travel[1]) > 0.02);
		catalogue.push({ name: c.name, pack: p.id, file: `clips/${p.file}.glb`, category: e.category, seconds: +c.dur.toFixed(4), frames: c.frames, kind, loop, returnsToStart: closes, seamDegrees: +(c.apart * 180 / Math.PI).toFixed(1),
			additive: /Additive/.test(e.plain), rootMotion: moving ? { x: +c.travel[0].toFixed(4), y: +c.travel[1].toFixed(4), z: +c.travel[2].toFixed(4), yawDegrees: +(c.yaw * 180 / Math.PI).toFixed(2) } : null,
			speed: moving && loop ? +(Math.hypot(c.travel[0], c.travel[2]) / c.dur).toFixed(4) : 0, feminine: e.take === "Femn" });
		baked.push(c);
		totalFrames += c.frames;
	}
	const g = new GlbWriter(); g.json.asset.generator = "animation-playground/build-assets.mjs";
	const roots = rigNodes(g.json, ref);
	rigSkin(g, ref);
	writeAnimations(g, ref, baked, { inPlace: false });
	g.json.scenes = [{ nodes: roots }]; g.json.scene = 0;
	g.write(path.join(OUT, "clips", p.file + ".glb"));
	console.log(`wrote models/clips/${p.file}.glb: ${baked.length} clips, ${baked.reduce((s, c) => s + c.frames, 0)} frames, ${(fs.statSync(path.join(OUT, "clips", p.file + ".glb")).size / 1e6).toFixed(1)} MB`);
}
console.log(`root motion: an _RM take's body under its root is within ${(worstTwin * 1000).toFixed(1)} mm of its in-place twin${twinsApart.length ? `; more than 5 mm apart: ${twinsApart.join(", ")}` : ""}`);

bodies.forEach((b, i) => {
	const g = new GlbWriter(), J = g.json; J.asset.generator = "animation-playground/build-assets.mjs";
	const roots = rigNodes(J, b.rig);
	rigSkin(g, b.rig);
	J.meshes = [{ name: b.name, primitives: [{ mode: 4, material: 0, indices: g.accessor(b.indices, "SCALAR", 5125, { target: 34963 }), attributes: {
		POSITION: g.accessor(b.position, "VEC3", 5126, { target: 34962, minmax: true }), NORMAL: g.accessor(b.normal, "VEC3", 5126, { target: 34962 }),
		TEXCOORD_0: g.accessor(b.uv, "VEC2", 5126, { target: 34962 }), JOINTS_0: g.accessor(b.index, "VEC4", 5123, { target: 34962 }), WEIGHTS_0: g.accessor(b.weights, "VEC4", 5126, { target: 34962 }) } }] }];
	J.images = [{ uri: b.name + ".png" }]; J.samplers = [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }]; J.textures = [{ sampler: 0, source: 0 }];
	J.materials = [{ name: b.name, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.75 } }];
	J.nodes.push({ name: b.name, mesh: 0, skin: 0 });
	if (i === 0) {
		const starter = STARTER.map(n => { const e = clipList.find(c => c.name === n); if (!e) throw new Error(`STARTER: no clip ${n}`); return bake(b.rig, e, cache); });
		writeAnimations(g, b.rig, starter, { inPlace: true });
	}
	J.scenes = [{ nodes: [...roots, J.nodes.length - 1] }]; J.scene = 0;
	g.write(path.join(OUT, "soldiers", b.name + ".glb"));
	const scale = Math.max(1, Math.floor(SWATCH / Math.max(b.map.w, b.map.h))), big = Buffer.alloc(b.map.w * scale * b.map.h * scale * 4);
	for (let y = 0; y < b.map.h * scale; y++) for (let x = 0; x < b.map.w * scale; x++) { const s = ((y / scale | 0) * b.map.w + (x / scale | 0)) * 4; b.map.rgba.copy(big, (y * b.map.w * scale + x) * 4, s, s + 4); }
	fs.writeFileSync(path.join(OUT, "soldiers", b.name + ".png"), pngEncode(b.map.w * scale, b.map.h * scale, big, 3));
});

const rigOut = { joints: ref.map(jt => jt.name), parents: ref.map(jt => jt.parent) };
fs.writeFileSync(path.join(OUT, "clips.json"), JSON.stringify({ format: "animation-playground-clips-1", rate: RATE, starter: STARTER, rig: rigOut,
	characters: bodies.map(b => ({ name: b.name, glb: `soldiers/${b.name}.glb`, texture: `soldiers/${b.name}.png`, height: +(b.maxY - b.minY).toFixed(3), bodyType: b.bodyType, vertices: b.position.length / 3, triangles: b.indices.length / 3, ...(b.mixed ? { mixed: b.mixed } : {}) })),
	clips: catalogue }, null, 1) + "\n");

// the catalogue for game code
const ident = n => n.replace(/[^A-Za-z0-9_]/g, "_");
fs.mkdirSync(path.join(root, "Code"), { recursive: true });
fs.writeFileSync(path.join(root, "Code", "ClipCatalog.gs"), `// Generated by tools/build-assets.mjs from the developer's Synty packs. Not committed; do not edit.

/// <summary>
/// The clips the first soldier's model carries for today's loader (in place), by the pack's names: ids for
/// SkinnedModelRenderer.Play and Anim.Sample (the scene's mesh must be the first skinned mesh with these clips).
/// </summary>
public static class Clips
{
${STARTER.map(n => `	[Glsl( "SG_CLIP_${ident(n)}" )] public static uint ${ident(n)} => 0;`).join("\n")}
}

/// <summary>Every clip of the animation packs: seconds, and how fast a moving loop covers ground (metres a second).</summary>
public static class ClipCatalog
{
	public const int Count = ${catalogue.length}, Rate = ${RATE};
${PACKS.map(p => `	public const int ${p.id}Count = ${catalogue.filter(c => c.pack === p.id).length};`).join("\n")}
${catalogue.map(c => `	public const float ${ident(c.name)}_Seconds = ${c.seconds}f;${c.speed ? ` public const float ${ident(c.name)}_Speed = ${c.speed}f;` : ""}`).join("\n")}
}
`);
const size = dir => fs.readdirSync(dir, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
console.log(`characters: ${bodies.length} (models/soldiers, ${(size(path.join(OUT, "soldiers")) / 1e6).toFixed(1)} MB; the first carries ${STARTER.length} starter clips)`);
console.log(`clips: ${catalogue.length} (${PACKS.map(p => `${p.file} ${catalogue.filter(c => c.pack === p.id).length}`).join(", ")}), ${["loop", "once", "enter", "exit", "transition", "poses"].map(k => `${catalogue.filter(c => c.kind === k).length} ${k}`).join(", ")}, ${catalogue.filter(c => c.rootMotion).length} with root motion, ${totalFrames} frames at ${RATE} Hz = ${(totalFrames / RATE / 60).toFixed(1)} minutes; ${ref.length} joints: ${(totalFrames * ref.length * 48 / 1e6).toFixed(0)} MB as the runtime's fixed-rate frames`);
console.log(`total: ${(size(OUT) / 1e6).toFixed(1)} MB in models (${(size(path.join(OUT, "clips")) / 1e6).toFixed(1)} MB clips, ${(size(CACHE) / 1e6).toFixed(1)} MB Blender cache)`);
