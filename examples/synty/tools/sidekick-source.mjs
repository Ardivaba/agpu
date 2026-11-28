// sidekick-source.mjs — Synty's Sidekick characters out of their Unity package, for tools/synty-character.mjs.
//
//   node examples/synty/tools/sidekick-source.mjs [--source-dir <Downloads>] [--list] [--derived]
// (--derived: only the people made of others, DERIVED below, from what is already written)
//
// The package (SIDEKICK_Modern_Civilians_Unity_*.unitypackage, a gzipped tar of <guid>/pathname + <guid>/asset) holds
// ready characters: Characters/<set>/<name>/<name>.prefab (the skeleton and the renderer's bone list), Meshes/<name>.asset
// (a Unity mesh in YAML: vertices, skin weights, bind poses, and the face's blend shapes, ARKit's 52 and Synty's own)
// and Textures/T_<name>ColorMap.png (a small swatch map). Per character this writes, into models/synty-chr/.src:
//   SK_<name>.glb        the skinned body in the ragdoll frame (metres, Y up, facing +Z, the left hand at +X): Sidekick's
//                        bone names, positions, normals, uvs, weights, one primitive
//   SK_<name>.face.bin   the face's controls (FACE below, each a mix of the blend shapes): float32 control * vertex * 3,
//                        the offsets of the glb's vertices, in its frame
//   SK_<name>.json       what the character's definition (<name>.sk) says of the body: feminine or not
//   SK_<name>.png        the swatch map, enlarged without filtering (the swatches are a few texels: mips would mix them)
// Unity's frame is left handed with the character's left at -X: x is negated, the triangles turned.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { q, m4, GlbWriter, pngDecode, pngEncode } from "../../island-gs/tools/ragdoll-lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..");
const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const downloads = path.resolve(option("--source-dir", process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), "Downloads")));
const SRC = path.join(root, "models/synty-chr/.src");
const SWATCH = 512;
// an outfit's own loose bones (a backpack's straps, long hair, a bag: for Unity's dynamics), not part of the shared rig
const LOOSE = /_dyn_/;

// the face's controls: what SyntyFace drives, each a weighted sum of the package's shapes (MESHBlends.<name>)
export const FACE = [
	["jawOpen", { jawOpen: 1 }],
	["funnel", { mouthFunnel: 1 }],
	["pucker", { mouthPucker: 1 }],
	["stretch", { mouthStretchLeft: 1, mouthStretchRight: 1 }],
	["smile", { mouthSmileLeft: 1, mouthSmileRight: 1, cheekSquintLeft: 0.5, cheekSquintRight: 0.5 }],
	["frown", { mouthFrownLeft: 1, mouthFrownRight: 1 }],
	["press", { mouthPressLeft: 1, mouthPressRight: 1, mouthRollLower: 0.35, mouthRollUpper: 0.35 }],
	["bite", { mouthRollLower: 1, mouthUpperUpLeft: 0.45, mouthUpperUpRight: 0.45 }],
	["snarl", { mouthUpperUpLeft: 1, mouthUpperUpRight: 1, noseSneerLeft: 1, noseSneerRight: 1 }],
	["lowerDown", { mouthLowerDownLeft: 1, mouthLowerDownRight: 1 }],
	["browSad", { browInnerUpLeft: 1, browInnerUpRight: 1, browOuterDownLeft: 0.5, browOuterDownRight: 0.5 }],
	["browAngry", { browFrownLeft: 1, browFrownRight: 1, browInnerDownLeft: 1, browInnerDownRight: 1 }],
	["browUp", { browRaiseLeft: 1, browRaiseRight: 1, browOuterUpLeft: 0.6, browOuterUpRight: 0.6 }],
	["blink", { eyeBlinkUpperLeft: 1, eyeBlinkUpperRight: 1, eyeBlinkLowerLeft: 1, eyeBlinkLowerRight: 1 }],
	["eyeWide", { eyeWideUpperLeft: 1, eyeWideUpperRight: 1, eyeWideLowerLeft: 1, eyeWideLowerRight: 1 }],
	["squint", { eyeSquintLeft: 1, eyeSquintRight: 1, cheekSquintLeft: 0.7, cheekSquintRight: 0.7 }],
];

// ---------------------------------------------------------------- the package
// the packages read: the civilians and the police (each has the bare bodies too), or the one named
const PACKS = ["Modern_Civilians", "Modern_Police"];
function findPackages() {
	const named = option("--package", "");
	if (named) return [named];
	return PACKS.map(pack => {
		const all = fs.readdirSync(downloads).filter(f => f.startsWith(`SIDEKICK_${pack}_Unity`) && f.endsWith(".unitypackage")).sort();
		if (!all.length) throw new Error(`Owned pack missing: SIDEKICK_${pack}_Unity_*.unitypackage in ` + downloads);
		return path.join(downloads, all[0]);
	});
}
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

// ---------------------------------------------------------------- Unity YAML, as far as a mesh and a prefab need it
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
	for (let i = data.a; i < data.b; i++) if (lines[i].trim() === "- stream: 0" || /^\s*- stream: \d+$/.test(lines[i])) channels.push({ stream: +lines[i].split(": ")[1], offset: +lines[i + 1].split(": ")[1], format: +lines[i + 2].split(": ")[1], dimension: +lines[i + 3].split(": ")[1] });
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
	// the blend shapes: every shape's vertices in one list, a frame = a run of it, a channel = its frames (the last is the full shape)
	const shapes = section(lines, "  m_Shapes:");
	const sv = section(lines, "    vertices:", shapes.a), ss = section(lines, "    shapes:", shapes.a), sc = section(lines, "    channels:", shapes.a);
	const deltas = [];
	for (let i = sv.a + 1; i < sv.b; i += 4) deltas.push({ d: vec(lines[i]), index: +lines[i + 3].split(": ")[1] });
	const frames = [];
	for (let i = ss.a + 1; i < ss.b; i += 4) frames.push({ first: +lines[i].split(": ")[1], count: +lines[i + 1].split(": ")[1] });
	const named = new Map();
	for (let i = sc.a + 1; i < sc.b; i += 4) {
		const frame = frames[+lines[i + 2].split(": ")[1] + +lines[i + 3].split(": ")[1] - 1];
		named.set(lines[i].split(": ")[1].trim().replace(/^.*\./, ""), deltas.slice(frame.first, frame.first + frame.count));
	}
	return { count, position: channel(0).array, normal: channel(1).array, uv: channel(4).array, weights: channel(12).array, joints: channel(13, true).array, indices, poses, shapes: named };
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

// ---------------------------------------------------------------- one character
const mirror = m => { const o = m.slice(); for (const k of [1, 2, 3, 4, 8, 12]) o[k] = -o[k]; return o; };   // S M S, S = diag(-1, 1, 1)
function convert(assets, dir, name) {
	const mesh = readMesh(assets.get(`${dir}/Meshes/${name}.asset`).toString("utf8"));
	const prefab = readPrefab(assets.get(`${dir}/${name}.prefab`).toString("utf8"));
	// the renderer lists a bone once per part of the outfit: one joint per transform, the bind pose of its first mention
	const jointOf = new Map(), joints = [];
	prefab.bones.forEach((id, k) => {
		if (!LOOSE.test(prefab.transforms.get(id).name) && !jointOf.has(id)) { jointOf.set(id, joints.length); joints.push({ id, name: prefab.transforms.get(id).name, world: mirror(m4.invert(mesh.poses[k])) }); }
	});
	const slot = prefab.bones.map(id => {
		// a loose bone's vertices ride the bone it hangs from
		while (LOOSE.test(prefab.transforms.get(id).name)) id = prefab.transforms.get(id).father;
		if (!jointOf.has(id)) { jointOf.set(id, joints.length); joints.push({ id, name: prefab.transforms.get(id).name, world: null }); }
		return jointOf.get(id);
	});
	let drift = 0;
	prefab.bones.forEach((id, k) => { if (LOOSE.test(prefab.transforms.get(id).name)) return; const a = joints[jointOf.get(id)].world, b = mirror(m4.invert(mesh.poses[k])); drift = Math.max(drift, Math.hypot(a[12] - b[12], a[13] - b[13], a[14] - b[14])); });
	if (drift > 1e-4) throw new Error(`${name}: a bone has two bind poses (${drift} m apart)`);
	// the skeleton whole (everything under "root"), so every character has the same joints: a bone this outfit does not
	// skin to stands where the prefab has it under its parent
	const under = id => { for (let p = id; prefab.transforms.has(p); p = prefab.transforms.get(p).father) if (prefab.transforms.get(p).name === "root") return true; return false; };
	for (const [id, t] of prefab.transforms) if (!jointOf.has(id) && under(id) && !LOOSE.test(t.name)) { jointOf.set(id, joints.length); joints.push({ id, name: t.name, world: null }); }
	for (const jt of joints) { const father = prefab.transforms.get(jt.id).father; jt.parent = jointOf.has(father) ? jointOf.get(father) : -1; }
	const stand = jt => { if (jt.world) return jt.world; const local = mirror(prefab.transforms.get(jt.id).local); return jt.world = jt.parent < 0 ? local : m4.mul(stand(joints[jt.parent]), local); };
	joints.forEach(stand);
	// every character lists the same skeleton in its own order: by name, parents first, so the bodies share one rig
	const depth = jt => { let d = 0; for (let p = jt.parent; p >= 0; p = joints[p].parent) d++; return d; };
	const order = joints.map((jt, j) => j).sort((a, b) => depth(joints[a]) - depth(joints[b]) || (joints[a].name < joints[b].name ? -1 : 1));
	const place = new Array(joints.length); order.forEach((j, k) => { place[j] = k; });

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

	const g = new GlbWriter(), J = g.json;
	J.asset.generator = "sidekick-source.mjs";
	J.nodes = order.map(j => {
		const jt = joints[j], local = jt.parent < 0 ? jt.world : m4.mul(m4.invert(joints[jt.parent].world), jt.world);
		return { name: jt.name, translation: [local[12], local[13], local[14]], rotation: q.fromMat(local) };
	});
	order.forEach((j, k) => { if (joints[j].parent >= 0) (J.nodes[place[joints[j].parent]].children ??= []).push(k); });
	const roots = order.map((j, k) => joints[j].parent < 0 ? k : -1).filter(k => k >= 0);
	const ibm = new Float32Array(joints.length * 16);
	order.forEach((j, k) => ibm.set(m4.invert(joints[j].world), k * 16));
	J.skins = [{ joints: order.map((_, k) => k), inverseBindMatrices: g.accessor(ibm, "MAT4", 5126) }];
	J.meshes = [{ name, primitives: [{ mode: 4, indices: g.accessor(indices, "SCALAR", 5125, { target: 34963 }), attributes: {
		POSITION: g.accessor(position, "VEC3", 5126, { target: 34962, minmax: true }), NORMAL: g.accessor(normal, "VEC3", 5126, { target: 34962 }),
		TEXCOORD_0: g.accessor(uv, "VEC2", 5126, { target: 34962 }), JOINTS_0: g.accessor(index, "VEC4", 5123, { target: 34962 }), WEIGHTS_0: g.accessor(weights, "VEC4", 5126, { target: 34962 }) } }] }];
	J.nodes.push({ name, mesh: 0, skin: 0 });
	J.scenes = [{ nodes: [...roots, J.nodes.length - 1] }]; J.scene = 0;
	fs.mkdirSync(SRC, { recursive: true });
	g.write(path.join(SRC, `SK_${name}.glb`));

	const face = new Float32Array(FACE.length * n * 3), moved = new Set(), missing = new Set();
	FACE.forEach(([, mix], k) => {
		for (const [shape, weight] of Object.entries(mix)) {
			const list = mesh.shapes.get(shape);
			if (!list) { missing.add(shape); continue; }
			for (const { d, index: v } of list) { const o = (k * n + v) * 3; face[o] -= d[0] * weight; face[o + 1] += d[1] * weight; face[o + 2] += d[2] * weight; moved.add(v); }
		}
	});
	fs.writeFileSync(path.join(SRC, `SK_${name}.face.bin`), Buffer.from(face.buffer));
	const type = /BodyTypeValue: (-?[0-9.]+)/.exec(assets.get(`${dir}/${name}.sk`)?.toString("utf8") || "");
	fs.writeFileSync(path.join(SRC, `SK_${name}.json`), JSON.stringify({ feminine: !!type && +type[1] > 0 }) + "\n");

	const map = pngDecode(assets.get(`${dir}/Textures/T_${name}ColorMap.png`));
	const scale = Math.max(1, Math.floor(SWATCH / Math.max(map.w, map.h))), big = Buffer.alloc(map.w * scale * map.h * scale * 4);
	for (let y = 0; y < map.h * scale; y++) for (let x = 0; x < map.w * scale; x++) map.rgba.copy(big, (y * map.w * scale + x) * 4, ((y / scale | 0) * map.w + (x / scale | 0)) * 4, ((y / scale | 0) * map.w + (x / scale | 0)) * 4 + 4);
	fs.writeFileSync(path.join(SRC, `SK_${name}.png`), pngEncode(map.w * scale, map.h * scale, big, 3));
	console.log(`${name}: ${n} vertices, ${indices.length / 3} triangles, ${joints.length} joints, ${mesh.shapes.size} shapes (${moved.size} vertices in the face's ${FACE.length} controls${missing.size ? `; missing ${[...missing].join(" ")}` : ""}), swatches ${map.w}x${map.h} x${scale}`);
}

// Somebody the package does not have, made of one it has: [name, the body it is, the swatches whose triangles are left
// out, the swatches repainted (rgb)]. A swatch is a texel of the 16 x 16 map, "column,row" from the top left. They are
// placed by hand only (placed: the crowd is not picked from them).
const DERIVED = [
	// an old woman: the third civilian without her cat-ear headphones and her backpack, grey, in a lilac top and a long dark skirt
	["Elder_01", "ModernCivilian_03", ["5,5", "8,13", "5,7", "5,6", "7,5", "7,8", "7,6", "10,9", "7,7", "7,9", "15,7", "15,6", "15,5"],
		{ "6,11": [206, 206, 212], "6,10": [168, 168, 174], "7,10": [168, 168, 174], "8,11": [206, 222, 228], "0,0": [146, 128, 168], "0,5": [62, 70, 92], "0,6": [44, 50, 68] }],
	// two men of a certain age (the police pack's first and seventh officers out of uniform: no cap or hat, no badge, no pack,
	// no holster): one in a white shirt and his tie, one in a mustard jumper and brown cords, both in plain glasses
	["Rival_01", "ModernPolice_01", ["5,0", "5,1", "5,2", "5,5", "5,6", "5,7", "8,9>1.6", "7,5", "7,6", "7,7", "7,8", "7,9", "15,0", "15,4", "15,5", "15,6", "15,7", "15,14", "11,10", "10,10", "12,0", "12,1", "12,2", "12,3", "13,0", "13,1", "13,2", "14,0"],
		{ "6,11": [128, 120, 112], "7,11": [150, 144, 138], "6,10": [120, 112, 104], "7,10": [120, 112, 104], "8,11": [204, 218, 224], "0,0": [228, 224, 212], "1,0": [228, 224, 212], "2,0": [228, 224, 212], "1,2": [228, 224, 212], "2,2": [228, 224, 212], "8,9": [228, 224, 212], "0,2": [110, 28, 34] }],
	["Rival_02", "ModernPolice_07", ["5,0", "5,1", "5,2", "10,9>1.5", "5,5", "5,6", "8,9", "8,10", "8,5", "12,0", "12,1", "12,2", "12,3"],
		{ "6,11": [74, 70, 68], "7,11": [92, 88, 86], "6,10": [70, 66, 64], "7,10": [70, 66, 64], "8,11": [204, 218, 224], "0,0": [178, 142, 62], "1,0": [178, 142, 62], "2,0": [178, 142, 62], "1,2": [178, 142, 62], "2,2": [178, 142, 62], "0,2": [150, 118, 50], "0,5": [98, 80, 62], "1,5": [98, 80, 62], "2,5": [98, 80, 62], "0,6": [72, 58, 46], "0,1": [150, 118, 50] }],
	// a couple out for the evening: the second civilian without her cat, her backpack and its straps, in red, black and
	// gold; the fourth civilian dark-haired and clean-shaven, in a black shirt with a grey jumper over his shoulders
	["Belle_01", "ModernCivilian_02", ["5,0", "5,1", "7,5", "7,6", "7,7", "7,8", "9,11", "15,4", "15,0", "15,5", "15,6", "15,10", "7,9", "8,5", "8,8", "1,3", "1,4"],
		{ "0,0": [152, 26, 40], "0,1": [200, 162, 86], "0,5": [28, 28, 32], "0,6": [200, 162, 86], "0,7": [200, 162, 86], "3,6": [30, 30, 34], "4,6": [30, 30, 34] }],
	["Beau_01", "ModernCivilian_04", ["7,11"],
		{ "0,1": [58, 60, 70], "6,11": [52, 40, 34], "6,10": [46, 36, 30], "7,10": [46, 36, 30], "0,0": [34, 36, 42], "1,0": [34, 36, 42], "2,0": [34, 36, 42], "0,5": [60, 62, 68] }],
	// a blackjack table's three (the police pack's fourth, fifth and sixth officers out of uniform): the dealer in her
	// white shirt, dark waistcoat and a red tie; a high roller under his hat in a loud red shirt; a careful man in a pale jacket
	["Dealer_01", "ModernPolice_04", ["8,10", "10,9>1.45", "0,4", "1,1", "2,1", "5,5", "5,6", "8,5>1.45", "8,9>1.2", "8,7", "8,8", "13,0", "14,0"],
		{ "9,11": [44, 45, 53], "8,9": [60, 62, 70], "0,3": [172, 30, 42], "0,0": [236, 234, 228], "1,0": [236, 234, 228], "2,0": [236, 234, 228], "1,2": [40, 42, 50], "2,2": [40, 42, 50] }],
	["Gambler_01", "ModernPolice_05", ["8,9", "12,0", "12,1", "12,2", "12,3", "13,0", "13,1", "13,2", "14,0", "8,8", "8,5"],
		{ "0,0": [176, 38, 44], "1,0": [176, 38, 44], "2,0": [176, 38, 44], "0,3": [120, 24, 30], "0,2": [236, 200, 90], "0,5": [36, 36, 40], "1,5": [36, 36, 40], "2,5": [36, 36, 40] }],
	["Gambler_02", "ModernPolice_06", ["5,5", "15,5", "15,0", "8,9>1.5", "0,3", "5,0", "5,1", "5,2", "8,8", "8,5>1.4"],
		{ "12,0": [70, 74, 86], "12,1": [70, 74, 86], "12,2": [70, 74, 86], "12,3": [70, 74, 86], "13,0": [70, 74, 86], "13,1": [70, 74, 86], "13,2": [70, 74, 86], "0,6": [70, 74, 86], "8,9": [226, 222, 208], "8,11": [204, 218, 224], "0,0": [226, 222, 208], "1,0": [226, 222, 208], "2,0": [226, 222, 208], "0,1": [96, 108, 128], "0,5": [70, 74, 86], "1,5": [70, 74, 86], "2,5": [70, 74, 86], "6,11": [150, 142, 134], "7,11": [150, 142, 134], "6,10": [130, 122, 114], "7,10": [130, 122, 114] }],
	// A kitchen's crew and its floor staff. The cooks in whites, their caps their own: the first civilian (dark-haired,
	// a red neckerchief, no backpack) and the sixth (his beanie and padded waistcoat gone white, no backpack); the head
	// chef, the police pack's first officer in whites, dark and without his glasses; the manager, its seventh, sandy,
	// in a pale blue shirt and a tie; two servers, bareheaded: its fourth in a white shirt and a black waistcoat, auburn, and its ninth in a white shirt.
	["Cook_01", "ModernCivilian_01", ["7,5", "7,6", "7,7", "7,8", "6,0", "6,1", "6,2", "15,0", "8,5<-0.15"],
		{ "6,14": [236, 234, 228], "6,11": [58, 40, 34], "6,10": [52, 38, 32], "7,10": [52, 38, 32], "0,0": [236, 234, 228], "1,0": [236, 234, 228], "2,0": [236, 234, 228], "0,1": [222, 220, 212], "0,5": [36, 36, 40], "1,5": [36, 36, 40], "2,5": [36, 36, 40], "10,9": [60, 60, 66], "10,10": [222, 220, 212], "0,7": [36, 36, 40], "0,8": [36, 36, 40] }],
	["Cook_02", "ModernCivilian_06", ["7,5", "7,6", "8,6", "7,8"],
		{ "5,6": [236, 234, 228], "5,5": [236, 234, 228], "0,1": [236, 234, 228], "0,0": [236, 234, 228], "1,0": [236, 234, 228], "2,0": [236, 234, 228], "0,2": [214, 212, 204], "0,5": [36, 36, 40], "1,5": [36, 36, 40], "2,5": [36, 36, 40], "0,7": [60, 60, 66], "8,11": [204, 218, 224] }],
	["Chef_01", "ModernPolice_01", ["5,0", "5,1", "5,2", "5,5", "5,6", "5,7", "8,9>1.6", "6,5", "8,11", "7,5", "7,6", "7,7", "7,8", "7,9", "15,0", "15,4", "15,5", "15,6", "15,7", "15,14", "11,10", "10,10", "12,0", "12,1", "12,2", "12,3", "13,0", "13,1", "13,2", "14,0", "10,9>1.02", "8,8>1.03<-0.05", "10,11", "8,5<-0.24"],
		{ "6,11": [44, 38, 34], "7,11": [44, 38, 34], "6,10": [40, 34, 30], "7,10": [40, 34, 30], "0,0": [236, 234, 228], "1,0": [236, 234, 228], "2,0": [236, 234, 228], "1,2": [236, 234, 228], "2,2": [236, 234, 228], "8,9": [236, 234, 228], "0,2": [236, 234, 228], "0,5": [70, 72, 80], "1,5": [70, 72, 80], "2,5": [70, 72, 80], "7,0": [236, 234, 228], "8,0": [236, 234, 228], "7,1": [222, 220, 212], "8,1": [222, 220, 212] }],
	["Manager_01", "ModernPolice_07", ["5,0", "5,1", "5,2", "10,9>1.5", "5,5", "5,6", "8,9", "8,10", "8,5", "12,0", "12,1", "12,2", "12,3"],
		{ "6,11": [152, 114, 72], "7,11": [152, 114, 72], "6,10": [132, 98, 62], "7,10": [132, 98, 62], "8,11": [204, 218, 224], "0,0": [172, 198, 226], "1,0": [172, 198, 226], "2,0": [172, 198, 226], "1,2": [172, 198, 226], "2,2": [172, 198, 226], "0,2": [34, 44, 86], "0,5": [58, 60, 68], "1,5": [58, 60, 68], "2,5": [58, 60, 68], "0,6": [44, 46, 54], "0,1": [34, 44, 86] }],
	["Server_01", "ModernPolice_04", ["8,10", "10,9>1.45", "0,4", "1,1", "2,1", "5,5", "5,6", "8,5>1.45", "8,9>1.2", "8,7", "8,8", "13,0", "14,0"],
		{ "9,11": [30, 30, 34], "8,9": [60, 62, 70], "6,11": [122, 62, 40], "6,10": [100, 52, 36], "7,10": [100, 52, 36], "0,3": [30, 30, 34], "0,1": [30, 30, 34], "0,2": [30, 30, 34], "0,0": [236, 234, 228], "1,0": [236, 234, 228], "2,0": [236, 234, 228], "1,2": [30, 30, 34], "2,2": [30, 30, 34] }],
	["Server_02", "ModernPolice_09", ["5,5", "5,6", "5,7", "8,9>1.6", "8,10", "7,5", "7,6", "7,7"],
		{ "0,0": [236, 234, 228], "1,0": [236, 234, 228], "2,0": [236, 234, 228], "0,2": [236, 234, 228], "0,1": [30, 30, 34], "1,1": [236, 234, 228], "2,1": [236, 234, 228], "8,9": [236, 234, 228], "3,0": [172, 124, 86], "4,0": [172, 124, 86], "3,1": [172, 124, 86], "4,1": [172, 124, 86],
			"12,0": [48, 51, 69], "12,1": [48, 51, 69], "12,2": [48, 51, 69], "12,3": [48, 51, 69], "13,0": [48, 51, 69], "13,1": [48, 51, 69], "13,2": [48, 51, 69], "14,0": [48, 51, 69], "6,11": [120, 116, 112], "7,11": [120, 116, 112], "6,10": [100, 96, 92], "7,10": [100, 96, 92] }],
	// The restaurant's guests (tools/kitchen-shift.mjs: GUESTS, in its order), each somebody above in other clothes:
	// table one: a precise woman in sage green (the fourth officer), her sister in teal and silver (the second civilian),
	// her husband in an olive jacket over a pale blue shirt (the sixth officer); table two, the casino's own off shift:
	// a trainee in a red beanie and a navy waistcoat (the sixth civilian), a cashier in burgundy and black (the fifth
	// civilian), a dealer in a black shirt, greying (the first officer); table three: the man from upstairs, white-haired,
	// in charcoal with a dark red tie (the seventh officer); table five: an old lady in deep purple, white-haired (the
	// third civilian); table six: a young man in a white shirt with a rust jumper over his shoulders (the fourth
	// civilian) and a young woman as the first civilian comes, without her backpack.
	["Diner_01", "ModernPolice_04", ["8,10", "10,9>1.45", "0,4", "1,1", "2,1", "5,5", "5,6", "8,5>1.45", "8,9>1.2", "8,7", "8,8", "13,0", "14,0"],
		{ "9,11": [40, 44, 46], "8,9": [52, 82, 72], "6,11": [38, 32, 30], "6,10": [34, 28, 26], "7,10": [34, 28, 26], "0,3": [52, 82, 72], "0,1": [52, 82, 72], "0,2": [52, 82, 72], "0,0": [118, 150, 132], "1,0": [118, 150, 132], "2,0": [118, 150, 132], "1,2": [52, 82, 72], "2,2": [52, 82, 72] }],
	["Diner_02", "ModernCivilian_02", ["5,0", "5,1", "7,5", "7,6", "7,7", "7,8", "9,11", "15,4", "15,0", "15,5", "15,6", "15,10", "7,9", "8,5", "8,8", "1,3", "1,4"],
		{ "0,0": [36, 112, 128], "0,1": [214, 216, 222], "0,5": [30, 50, 68], "0,6": [214, 216, 222], "0,7": [214, 216, 222], "3,6": [30, 30, 34], "4,6": [30, 30, 34] }],
	["Diner_03", "ModernPolice_06", ["5,5", "15,5", "15,0", "8,9>1.5", "0,3", "5,0", "5,1", "5,2", "8,8", "8,5>1.4"],
		{ "12,0": [94, 88, 62], "12,1": [94, 88, 62], "12,2": [94, 88, 62], "12,3": [94, 88, 62], "13,0": [94, 88, 62], "13,1": [94, 88, 62], "13,2": [94, 88, 62], "0,6": [50, 52, 60], "8,9": [190, 206, 222], "8,11": [204, 218, 224], "0,0": [190, 206, 222], "1,0": [190, 206, 222], "2,0": [190, 206, 222], "0,1": [70, 80, 60], "0,5": [50, 52, 60], "1,5": [50, 52, 60], "2,5": [50, 52, 60], "6,11": [78, 58, 44], "7,11": [78, 58, 44], "6,10": [66, 50, 38], "7,10": [66, 50, 38] }],
	["Diner_04", "ModernCivilian_06", ["7,5", "7,6", "8,6", "7,8"],
		{ "5,6": [176, 48, 48], "5,5": [150, 40, 40], "0,1": [44, 60, 96], "0,0": [200, 200, 206], "1,0": [200, 200, 206], "2,0": [200, 200, 206], "0,2": [36, 48, 78], "0,5": [58, 60, 70], "1,5": [58, 60, 70], "2,5": [58, 60, 70], "0,7": [60, 60, 66], "8,11": [204, 218, 224] }],
	["Diner_05", "ModernCivilian_05", [],
		{ "6,11": [96, 52, 36], "6,14": [150, 30, 40], "6,10": [80, 44, 32], "7,10": [80, 44, 32], "0,0": [150, 30, 40], "1,0": [150, 30, 40], "2,0": [150, 30, 40], "0,3": [36, 36, 42], "0,1": [36, 36, 42], "0,2": [150, 30, 40], "0,6": [36, 36, 42], "0,5": [150, 30, 40], "0,7": [36, 36, 42], "1,5": [36, 36, 42], "2,5": [36, 36, 42] }],
	["Diner_06", "ModernPolice_01", ["5,0", "5,1", "5,2", "5,5", "5,6", "5,7", "8,9>1.6", "7,5", "7,6", "7,7", "7,8", "7,9", "15,0", "15,4", "15,5", "15,6", "15,7", "15,14", "11,10", "10,10", "12,0", "12,1", "12,2", "12,3", "13,0", "13,1", "13,2", "14,0"],
		{ "6,11": [70, 68, 70], "7,11": [96, 94, 96], "6,10": [60, 58, 60], "7,10": [60, 58, 60], "8,11": [204, 218, 224], "0,0": [34, 34, 40], "1,0": [34, 34, 40], "2,0": [34, 34, 40], "1,2": [34, 34, 40], "2,2": [34, 34, 40], "8,9": [34, 34, 40], "0,2": [150, 150, 160] }],
	["Diner_07", "ModernPolice_07", ["5,0", "5,1", "5,2", "10,9>1.5", "5,5", "5,6", "8,9", "8,10", "8,5", "12,0", "12,1", "12,2", "12,3"],
		{ "6,11": [228, 228, 232], "7,11": [236, 236, 240], "6,10": [190, 190, 196], "7,10": [190, 190, 196], "8,11": [204, 218, 224], "0,0": [58, 60, 68], "1,0": [58, 60, 68], "2,0": [58, 60, 68], "1,2": [58, 60, 68], "2,2": [58, 60, 68], "0,2": [120, 24, 30], "0,5": [30, 30, 36], "1,5": [30, 30, 36], "2,5": [30, 30, 36], "0,6": [24, 24, 28], "0,1": [120, 24, 30] }],
	["Diner_08", "ModernCivilian_03", ["5,5", "8,13", "5,7", "5,6", "7,5", "7,8", "7,6", "10,9", "7,7", "7,9", "15,7", "15,6", "15,5"],
		{ "6,11": [238, 238, 242], "6,10": [204, 204, 210], "7,10": [204, 204, 210], "8,11": [206, 222, 228], "0,0": [74, 38, 88], "0,5": [30, 30, 36], "0,6": [24, 24, 28] }],
	["Diner_09", "ModernCivilian_04", ["7,11"],
		{ "0,1": [156, 70, 48], "6,11": [124, 88, 54], "6,10": [104, 74, 46], "7,10": [104, 74, 46], "0,0": [228, 228, 222], "1,0": [228, 228, 222], "2,0": [228, 228, 222], "0,5": [62, 76, 104] }],
	["Diner_10", "ModernCivilian_01", ["7,5", "7,6", "7,7", "7,8", "6,0", "6,1", "6,2", "15,0", "8,5<-0.15"], {}],
	// The poker salon's weekly game (tools/poker-night.mjs): a retired dentist in a loud coral jacket over a cream shirt (the
	// sixth officer, grey), a retired pit boss in black with a wine-red waistcoat, her hair iron grey (the fourth
	// officer), and a ferry's master in navy under his hat (the fifth officer, his shirt navy).
	["Poker_01", "ModernPolice_06", ["5,5", "15,5", "15,0", "8,9>1.5", "0,3", "5,0", "5,1", "5,2", "8,8", "8,5>1.4"],
		{ "12,0": [214, 104, 84], "12,1": [214, 104, 84], "12,2": [214, 104, 84], "12,3": [214, 104, 84], "13,0": [214, 104, 84], "13,1": [214, 104, 84], "13,2": [214, 104, 84], "0,6": [84, 74, 60], "8,9": [214, 104, 84], "8,11": [204, 218, 224], "0,0": [214, 104, 84], "1,0": [214, 104, 84], "2,0": [214, 104, 84], "0,1": [236, 228, 204], "0,5": [84, 74, 60], "1,5": [84, 74, 60], "2,5": [84, 74, 60], "6,11": [214, 214, 220], "7,11": [224, 224, 230], "6,10": [184, 184, 190], "7,10": [184, 184, 190] }],
	["Poker_02", "ModernPolice_04", ["8,10", "10,9>1.45", "0,4", "1,1", "2,1", "5,5", "5,6", "8,5>1.45", "8,9>1.2", "8,7", "8,8", "13,0", "14,0"],
		{ "9,11": [30, 30, 34], "8,9": [60, 62, 70], "6,11": [168, 168, 176], "6,10": [140, 140, 148], "7,10": [140, 140, 148], "0,3": [112, 26, 44], "0,1": [112, 26, 44], "0,2": [112, 26, 44], "0,0": [34, 34, 38], "1,0": [34, 34, 38], "2,0": [34, 34, 38], "1,2": [112, 26, 44], "2,2": [112, 26, 44] }],
	["Poker_03", "ModernPolice_05", ["8,9", "12,0", "12,1", "12,2", "12,3", "13,0", "13,1", "13,2", "14,0", "8,8", "8,5"],
		{ "0,0": [36, 50, 84], "1,0": [36, 50, 84], "2,0": [36, 50, 84], "0,3": [28, 36, 60], "0,2": [214, 206, 180], "0,5": [44, 46, 54], "1,5": [44, 46, 54], "2,5": [44, 46, 54] }],
	// and the house's dealer at their table: the ninth officer as the second server has him, in a white shirt, black
	// where the server is navy, dark-haired
	["Poker_04", "ModernPolice_09", ["5,5", "5,6", "5,7", "8,9>1.6", "8,10", "7,5", "7,6", "7,7"],
		{ "0,0": [236, 234, 228], "1,0": [236, 234, 228], "2,0": [236, 234, 228], "0,2": [236, 234, 228], "0,1": [24, 24, 28], "1,1": [236, 234, 228], "2,1": [236, 234, 228], "8,9": [236, 234, 228],
			"12,0": [26, 26, 30], "12,1": [26, 26, 30], "12,2": [26, 26, 30], "12,3": [26, 26, 30], "13,0": [26, 26, 30], "13,1": [26, 26, 30], "13,2": [26, 26, 30], "14,0": [26, 26, 30], "6,11": [40, 34, 30], "7,11": [40, 34, 30], "6,10": [36, 30, 26], "7,10": [36, 30, 26] }],
	// an old man, his son's father: the fourth civilian gone grey (hair, moustache, brows), in a cream shirt, a maroon jumper over the shoulders and dark shorts
	["Elder_02", "ModernCivilian_04", [],
		{ "6,11": [206, 206, 212], "7,11": [216, 216, 222], "6,10": [172, 172, 178], "7,10": [172, 172, 178], "0,0": [214, 200, 162], "1,0": [214, 200, 162], "2,0": [214, 200, 162], "0,1": [122, 52, 54], "0,5": [70, 74, 70] }],
];
function derive([name, from, drop, paint]) {
	const b = fs.readFileSync(path.join(SRC, `SK_${from}.glb`)), n = b.readUInt32LE(12), J = JSON.parse(b.toString("utf8", 20, 20 + n)), bin = Buffer.from(b.subarray(20 + n + 8));
	const at = i => { const a = J.accessors[i], v = J.bufferViews[a.bufferView]; return { a, offset: (v.byteOffset || 0) + (a.byteOffset || 0), stride: v.byteStride }; };
	const prim = J.meshes[0].primitives[0], I = at(prim.indices), T = at(prim.attributes.TEXCOORD_0), P = at(prim.attributes.POSITION);
	// ("column,row": every triangle of the swatch; "column,row>height": only those above that height, metres (a hat
	// band of a swatch that is a belt too); "column,row<depth": only those behind that depth (a harness on the back);
	// "column,row>height<depth": both.
	// What is left out must lie over something: a body has no skin under its clothes, and a hole shows.)
	const out = new Map(drop.map(d => { const m = /^([0-9]+,[0-9]+)(?:>(-?[0-9.]+))?(?:<(-?[0-9.]+))?$/.exec(d); return [m[1], { above: m[2] !== undefined ? +m[2] : -Infinity, behind: m[3] !== undefined ? +m[3] : Infinity }]; }));
	const gone = v => {
		const o = T.offset + v * (T.stride || 8), rule = out.get(Math.floor(bin.readFloatLE(o) * 16) + "," + Math.floor(bin.readFloatLE(o + 4) * 16)), at = P.offset + v * (P.stride || 12);
		return rule !== undefined && bin.readFloatLE(at + 4) > rule.above && bin.readFloatLE(at + 8) < rule.behind;
	};
	let kept = 0;
	for (let t = 0; t < I.a.count; t += 3) {
		const tri = [0, 1, 2].map(k => bin.readUInt32LE(I.offset + (t + k) * 4));
		if (tri.every(gone)) continue;
		tri.forEach((v, k) => bin.writeUInt32LE(v, I.offset + (kept + k) * 4));
		kept += 3;
	}
	const left = (I.a.count - kept) / 3;
	I.a.count = kept;
	let json = Buffer.from(JSON.stringify(J));
	json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
	const head = Buffer.alloc(20), mid = Buffer.alloc(8);
	head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
	mid.writeUInt32LE(bin.length, 0); mid.writeUInt32LE(0x004e4942, 4);
	fs.writeFileSync(path.join(SRC, `SK_${name}.glb`), Buffer.concat([head, json, mid, bin]));
	fs.copyFileSync(path.join(SRC, `SK_${from}.face.bin`), path.join(SRC, `SK_${name}.face.bin`));
	fs.writeFileSync(path.join(SRC, `SK_${name}.json`), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(SRC, `SK_${from}.json`), "utf8")), placed: true }) + "\n");
	const map = pngDecode(fs.readFileSync(path.join(SRC, `SK_${from}.png`))), cell = map.w / 16;
	for (const [texel, rgb] of Object.entries(paint)) {
		const [c, r] = texel.split(",").map(Number);
		for (let y = r * cell; y < (r + 1) * cell; y++) for (let x = c * cell; x < (c + 1) * cell; x++) map.rgba.set(rgb, (y * map.w + x) * 4);
	}
	fs.writeFileSync(path.join(SRC, `SK_${name}.png`), pngEncode(map.w, map.h, map.rgba, 3));
	console.log(`${name}: ${from} less ${left} triangles, ${Object.keys(paint).length} swatches repainted`);
}

export function sidekickBodies() {
	const assets = new Map();
	for (const file of findPackages()) for (const [name, data] of readPackage(file)) if (!assets.has(name)) assets.set(name, data);
	const found = [];
	for (const p of assets.keys()) { const m = /^(Assets\/Synty\/SidekickCharacters\/Characters\/[^/]+\/([^/]+))\/\2\.prefab$/.exec(p); if (m) found.push({ dir: m[1], name: m[2] }); }
	found.sort((a, b) => a.name < b.name ? -1 : 1);
	return { assets, found };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { assets, found } = sidekickBodies();
	if (process.argv.includes("--list")) for (const f of found) console.log(f.name);
	else {
		if (!process.argv.includes("--derived")) for (const f of found) convert(assets, f.dir, f.name);
		DERIVED.forEach(derive);
	}
}
