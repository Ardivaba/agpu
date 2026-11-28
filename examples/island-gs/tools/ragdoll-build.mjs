// ragdoll-build.mjs — the citizen as a GPU ragdoll character: the asset, the skin map and the physics build file.
//
//   node examples/island-gs/tools/ragdoll-build.mjs [--source C:/w/citizen-fbx/citizen_full.glb]
//        [--clips C:/w/citizen-anim] [--no-asset] [--no-clips]
//
// 1. The asset. From the merged citizen glb (tools/citizen-merge.mjs: one skin of 95 joints, body LOD0..3, the head
//    meshes) it writes models/citizen/citizen.glb (skeleton + LOD0 meshes + the clips below) and
//    models/citizen/citizen_lods.glb (the same skeleton + LOD1..3, grouped under nodes "LOD1".."LOD3" so one scene
//    mesh per LOD can point at them with "node"), with the textures beside them (1024², the skin's roughness and
//    occlusion packed into one ORM map). The two files share the skin's joint order, so the GPU can switch an
//    instance between the LOD meshes without touching its bone palette.
// 2. The clips. Blender-exported clip glbs (one animation each, bone-local channels under an Armature root in
//    centimetres) are merged into citizen.glb as named animations (CLIPS below: the engine's clip names).
// 3. ragdoll/citizen-skin.bin (+ .json): how every joint of the skeleton hangs on the 21 physics parts (rigid, twist,
//    helper or free), in the engine's internal joint order, read by Code/RagdollSkin.gs as a DataTexture.
// 4. ragdoll/citizen-build.bin (+ .json): the solver's build file (the fixed contract in the header comment of
//    writeBuild), derived from the skeleton's bind pose: capsules, masses, joint pivots, limits and rest rotations.
//
// Another humanoid with the same bone naming scheme works too (the Synty characters: examples/synty/tools/
// synty-character.mjs); the tables and writers live in ragdoll-lib.mjs. Pure Node, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLIPS, v3, q, m4, readGlb, readAccessor, nodeWorlds, GlbWriter, pngDecode, pngEncode, fitTexture, skeletonOf, lodOf, buildParts, writeBuild, writeSkin, writeJoints, bindSpacePositions } from "./ragdoll-lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..");
const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const flag = name => process.argv.includes(name);
const SOURCE = path.resolve(option("--source", "C:/w/citizen-fbx/citizen_full.glb"));
const CLIP_DIR = path.resolve(option("--clips", "C:/w/citizen-anim"));
const OUT_MODELS = path.join(root, "models/citizen"), OUT_RAGDOLL = path.join(root, "ragdoll");

// ---------------------------------------------------------------- 1. the asset
const AO_MESH = /AO$/;   // the eyelid / eye occlusion shells are translucent overlays in s&box: not opaque geometry
function writeCharacter(src, skel, clipDir) {
	fs.mkdirSync(path.join(OUT_MODELS, "textures"), { recursive: true });
	const json = src.json;
	const meshNodes = json.nodes.map((n, i) => n.mesh !== undefined ? i : -1).filter(i => i >= 0);
	const groups = { 0: [], 1: [], 2: [], 3: [] };
	for (const ni of meshNodes) { const name = json.meshes[json.nodes[ni].mesh].name || json.nodes[ni].name; if (AO_MESH.test(name)) continue; groups[lodOf(name)].push(ni); }
	// LOD1 has no head of its own: it borrows the LOD2 head
	const head2 = groups[2].find(ni => /Head/.test(json.meshes[json.nodes[ni].mesh].name));
	if (head2 !== undefined && !groups[1].some(ni => /Head/.test(json.meshes[json.nodes[ni].mesh].name))) groups[1].push(head2);
	for (const k of Object.keys(groups)) console.log(`LOD${k}: ${groups[k].map(ni => json.meshes[json.nodes[ni].mesh].name).join(", ")}`);

	// textures: decoded once, written at 1024 (the engine samples them at that size), the skin's ORM packed
	const texDir = path.dirname(src.file);
	const images = new Map();
	const image = uri => { if (!images.has(uri)) images.set(uri, pngDecode(fs.readFileSync(path.join(texDir, decodeURIComponent(uri))))); return images.get(uri); };
	const written = new Map();
	const writeTexture = (name, img) => { if (!written.has(name)) { const out = fitTexture(img, 1024); fs.writeFileSync(path.join(OUT_MODELS, "textures", name), pngEncode(out.w, out.h, out.rgba, 3)); written.set(name, `textures/${name}`); } return written.get(name); };
	const textureIndex = new Map();
	const materials = json.materials.map(m => {
		const out = { name: m.name, pbrMetallicRoughness: { baseColorFactor: m.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: m.pbrMetallicRoughness?.roughnessFactor ?? 0.8 } };
		const tex = (ref, kind) => { if (!ref) return undefined; const img = json.images[json.textures[ref.index].source]; const key = `${kind}:${img.uri}`; if (!textureIndex.has(key)) { const name = path.basename(img.uri); textureIndex.set(key, { name, uri: writeTexture(name, image(img.uri)) }); } return textureIndex.get(key); };
		const base = tex(m.pbrMetallicRoughness?.baseColorTexture, "base"), normal = tex(m.normalTexture, "normal"), mr = tex(m.pbrMetallicRoughness?.metallicRoughnessTexture, "orm");
		out.base = base; out.normal = normal; out.orm = mr;
		return out;
	});
	// the skin: roughness + occlusion from the addon's maps into one ORM (R occlusion, G roughness, B metal = 0)
	const skinMat = materials.find(m => /skin/i.test(m.name));
	const roughFile = path.join(texDir, "textures/citizen_skin_rough.png"), aoFile = path.join(texDir, "textures/citizen_skin_ao.png");
	const addonSkin = path.resolve(root, "../../../game/addons/citizen/Assets/models/citizen/skin");
	const roughSrc = fs.existsSync(roughFile) ? roughFile : path.join(addonSkin, "citizen_skin_rough.png"), aoSrc = fs.existsSync(aoFile) ? aoFile : path.join(addonSkin, "citizen_skin_young_ao.png");
	if (skinMat && fs.existsSync(roughSrc) && fs.existsSync(aoSrc)) {
		const rough = fitTexture(pngDecode(fs.readFileSync(roughSrc)), 1024), ao = fitTexture(pngDecode(fs.readFileSync(aoSrc)), 1024);
		const orm = Buffer.alloc(rough.w * rough.h * 4);
		for (let i = 0; i < rough.w * rough.h; i++) { orm[i * 4] = ao.rgba[i * 4]; orm[i * 4 + 1] = rough.rgba[i * 4]; orm[i * 4 + 2] = 0; orm[i * 4 + 3] = 255; }
		fs.writeFileSync(path.join(OUT_MODELS, "textures/citizen_skin_orm.png"), pngEncode(rough.w, rough.h, orm, 3));
		skinMat.orm = { name: "citizen_skin_orm.png", uri: "textures/citizen_skin_orm.png" };
		skinMat.pbrMetallicRoughness.roughnessFactor = 1;
	}

	// Skinned glTF vertices are in the skin's bind space, but a merged mesh may still be in its FBX node's frame (FBX2glTF
	// folds the node rotation into its inverse bind matrices; a rebuilt skin doesn't). Per mesh: the rigid frame from a
	// small set of axis rotations that puts the vertices weighted to one joint nearest that joint wins, and the mesh's
	// positions and normals are rotated into bind space.
	const CANDIDATES = [["identity", [0, 0, 0, 1]], ["x-90", [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]], ["x+90", [Math.SQRT1_2, 0, 0, Math.SQRT1_2]], ["z-90", [0, 0, -Math.SQRT1_2, Math.SQRT1_2]], ["z+90", [0, 0, Math.SQRT1_2, Math.SQRT1_2]], ["y180", [0, 1, 0, 0]], ["x-90 y180", q.mul([0, 1, 0, 0], [-Math.SQRT1_2, 0, 0, Math.SQRT1_2])], ["x+90 y180", q.mul([0, 1, 0, 0], [Math.SQRT1_2, 0, 0, Math.SQRT1_2])]];
	const meshFrame = new Map();
	for (const mi of json.meshes.keys()) {
		const m = json.meshes[mi]; let best = null;
		for (const [label, rot] of CANDIDATES) {
			let err = 0, n = 0;
			for (const p of m.primitives) {
				const pos = readAccessor(src, p.attributes.POSITION).array, J = readAccessor(src, p.attributes.JOINTS_0), W = readAccessor(src, p.attributes.WEIGHTS_0);
				const wmax = W.accessor.normalized ? (W.accessor.componentType === 5121 ? 255 : 65535) : 1;
				for (let v = 0; v < pos.length / 3; v++) {
					const pv = q.rotate(rot, [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]); let blend = [0, 0, 0], wsum = 0;
					for (let c = 0; c < 4; c++) { const w = W.array[v * 4 + c] / wmax; if (w <= 0) continue; blend = v3.add(blend, v3.scale(m4.point(skel.joints[J.array[v * 4 + c]].world, [0, 0, 0]), w)); wsum += w; }
					if (wsum <= 0) continue;
					err += v3.len(v3.sub(pv, v3.scale(blend, 1 / wsum))); n++;
				}
			}
			const mean = n ? err / n : 0;
			if (!best || mean < best.mean) best = { label, rot, mean, n };
		}
		meshFrame.set(mi, best);
		console.log(`mesh ${m.name}: ${best.label === "identity" ? "in bind space" : `in its FBX node frame (${best.label}), rotated into bind space`} (${best.n} vertices, mean ${(best.mean * 100).toFixed(1)} cm from their joint blend)`);
	}
	const rotated = (mi, index) => {
		const fr = meshFrame.get(mi); const r = readAccessor(src, index);
		if (fr.label === "identity" || r.ncomp < 3) return null;
		const out = new Float32Array(r.array.length);
		for (let i = 0; i < r.array.length; i += r.ncomp) { const v = q.rotate(fr.rot, [r.array[i], r.array[i + 1], r.array[i + 2]]); out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]; if (r.ncomp === 4) out[i + 3] = r.array[i + 3]; }
		return { out, type: r.accessor.type };
	};

	// the two files: the skeleton + LOD0 (+ clips) and the skeleton + LOD1..3
	const build = (file, lods, withClips) => {
		const g = new GlbWriter(), J = g.json;
		J.images = []; J.textures = []; J.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
		const texIndex = new Map();
		const texture = t => { if (!t) return undefined; if (!texIndex.has(t.uri)) { J.images.push({ uri: t.uri }); J.textures.push({ sampler: 0, source: J.images.length - 1 }); texIndex.set(t.uri, J.textures.length - 1); } return { index: texIndex.get(t.uri) }; };
		J.materials = materials.map(m => { const o = { name: m.name, pbrMetallicRoughness: { ...m.pbrMetallicRoughness }, doubleSided: false }; if (m.base) o.pbrMetallicRoughness.baseColorTexture = texture(m.base); if (m.orm) o.pbrMetallicRoughness.metallicRoughnessTexture = texture(m.orm); if (m.normal) o.normalTexture = texture(m.normal); return o; });
		// nodes: every skeleton node (the skin's joints and whatever sits above them), then one group per LOD with its mesh nodes
		const keep = new Set(); const jointNodes = new Set(json.skins[0].joints);
		for (const n of jointNodes) for (let p = n; p !== undefined; p = skel.parents.get(p)) keep.add(p);
		const map = new Map(); const nodes = [];
		for (const i of [...keep].sort((a, b) => a - b)) { map.set(i, nodes.length); const n = json.nodes[i]; const o = { name: n.name }; if (n.translation) o.translation = n.translation; if (n.rotation) o.rotation = n.rotation; if (n.scale) o.scale = n.scale; if (n.matrix) o.matrix = n.matrix; nodes.push(o); }
		for (const i of keep) { const n = json.nodes[i]; const ch = (n.children || []).filter(c => keep.has(c)).map(c => map.get(c)); if (ch.length) nodes[map.get(i)].children = ch; }
		const roots = [...keep].filter(i => !keep.has(skel.parents.get(i))).map(i => map.get(i));
		J.meshes = [];
		const meshIndex = new Map();
		const copyMesh = mi => {
			if (meshIndex.has(mi)) return meshIndex.get(mi);
			const m = json.meshes[mi]; const o = { name: m.name, primitives: [] };
			for (const p of m.primitives) {
				const attrs = {};
				for (const [k, v] of Object.entries(p.attributes)) {
					if (k === "TANGENT") continue;
					const rr = k === "POSITION" || k === "NORMAL" ? rotated(mi, v) : null;
					attrs[k] = rr ? g.accessor(rr.out, rr.type, 5126, { target: 34962, minmax: k === "POSITION" }) : g.copyAccessor(src, v, { target: 34962 });
				}
				const prim = { attributes: attrs, mode: p.mode ?? 4 };
				if (p.indices !== undefined) prim.indices = g.copyAccessor(src, p.indices, { target: 34963 });
				if (p.material !== undefined) prim.material = p.material;
				o.primitives.push(prim);
			}
			J.meshes.push(o); meshIndex.set(mi, J.meshes.length - 1); return J.meshes.length - 1;
		};
		for (const lod of lods) {
			const group = { name: `LOD${lod}`, children: [] };
			for (const ni of groups[lod]) { nodes.push({ name: json.nodes[ni].name, mesh: copyMesh(json.nodes[ni].mesh), skin: 0 }); group.children.push(nodes.length - 1); }
			nodes.push(group); roots.push(nodes.length - 1);
		}
		J.nodes = nodes;
		J.scenes = [{ name: "citizen", nodes: roots }]; J.scene = 0;
		const ibm = new Float32Array(skel.ibm); // as the source has them
		J.skins = [{ name: "citizen", joints: json.skins[0].joints.map(i => map.get(i)), skeleton: map.get(json.skins[0].skeleton ?? json.skins[0].joints[0]), inverseBindMatrices: g.accessor(ibm, "MAT4", 5126) }];
		if (withClips) J.animations = mergeClips(g, src, skel, map, clipDir);
		g.write(file);
		console.log(`wrote ${path.relative(root, file)}: ${J.nodes.length} nodes, ${J.meshes.length} meshes, ${J.animations?.length || 0} clips, ${(fs.statSync(file).size / 1048576).toFixed(2)} MB`);
	};
	build(path.join(OUT_MODELS, "citizen.glb"), [0], true);
	build(path.join(OUT_MODELS, "citizen_lods.glb"), [1, 2, 3], false);
}

// ---------------------------------------------------------------- 2. the clips: Blender clip glbs -> named animations on the character's joints
function mergeClips(g, src, skel, nodeMap, clipDir) {
	const animations = [];
	if (flag("--no-clips") || !fs.existsSync(clipDir)) { console.log(`clips: none (${clipDir} missing or --no-clips)`); return animations; }
	// the character's transform above its root joints (what the clip's armature transform must land in)
	const rootJoint = skel.joints.find(j => j.parent < 0);
	const aboveRoot = skel.parents.get(rootJoint.node) === undefined ? m4.identity() : skel.worlds[skel.parents.get(rootJoint.node)];
	const aboveRootInv = m4.invert(aboveRoot);
	let missing = new Set();
	// The clip's bones may be rolled about their own axis relative to the character's (Blender / FBX2glTF put a bone's
	// local X along it, another exporter rolls the other two axes): a uniform frame change D with W_char(j) = W_clip(j) D
	// for every bone, so a child-relative rotation converts as D^-1 L D and a parent-relative translation turns by D^-1.
	// D is found once, from the first clip: the axis roll that brings its first frame's unmoved joints onto the rest pose.
	const S = Math.SQRT1_2;
	const ROLLS = [["none", [0, 0, 0, 1]], ["x+90", [S, 0, 0, S]], ["x-90", [-S, 0, 0, S]], ["y+90", [0, S, 0, S]], ["y-90", [0, -S, 0, S]], ["z+90", [0, 0, S, S]], ["z-90", [0, 0, -S, S]]];
	const qAngle = (a, b) => { const d = q.mul(q.conj(a), b); return 2 * Math.acos(Math.min(1, Math.abs(d[3]))) * 180 / Math.PI; };
	let roll = null;
	for (const [clipName, file] of Object.entries(CLIPS)) {
		const f = path.join(clipDir, `${file}.glb`);
		if (!fs.existsSync(f)) { console.log(`clip ${clipName}: ${file}.glb not found`); continue; }
		const c = readGlb(f), cj = c.json, anim = cj.animations?.[0];
		if (!anim) { console.log(`clip ${clipName}: no animation in ${file}.glb`); continue; }
		const { worlds: cw, parents: cp } = nodeWorlds(cj);
		const cjoints = new Set(cj.skins?.[0]?.joints || cj.nodes.map((_, i) => i));
		const rootOf = node => { for (let p = cp.get(node); p !== undefined; p = cp.get(p)) if (cjoints.has(p)) return false; return true; };
		if (!roll) {
			let best = null;
			for (const [label, D] of ROLLS) {
				let sum = 0, n = 0;
				for (const ch of anim.channels) {
					if (ch.target.path !== "rotation" || rootOf(ch.target.node)) continue;
					const target = skel.byName.get(cj.nodes[ch.target.node].name); if (!target) continue;
					const v = readAccessor(c, anim.samplers[ch.sampler].output).array;
					const conv = q.mul(q.mul(q.conj(D), [v[0], v[1], v[2], v[3]]), D);
					sum += Math.min(qAngle(conv, q.fromMat(target.local)), 60); n++;   // moved joints cap at 60°: the roll is decided by the unmoved ones
				}
				const mean = n ? sum / n : 1e9;
				if (!best || mean < best.mean) best = { label, D, mean };
			}
			roll = best;
			console.log(`clip bone roll vs the character: ${roll.label} (mean ${roll.mean.toFixed(1)}° from the rest pose on ${file}'s first frame)`);
		}
		const D = roll.D, Dinv = q.conj(D);
		const out = { name: clipName, channels: [], samplers: [] };
		const inputs = new Map();
		let unmapped = 0;
		for (const ch of anim.channels) {
			const node = cj.nodes[ch.target.node], target = skel.byName.get(node.name);
			if (!target) { unmapped++; missing.add(node.name); continue; }
			if (ch.target.path === "scale" || ch.target.path === "weights") continue;
			const s = anim.samplers[ch.sampler], values = readAccessor(c, s.output).array;
			// a root joint's channels are in its armature's space: bring them into the character's space above its root
			const isRoot = rootOf(ch.target.node);
			const armature = isRoot && cp.get(ch.target.node) !== undefined ? m4.mul(aboveRootInv, cw[cp.get(ch.target.node)]) : null;
			const armQ = armature ? q.fromMat(armature) : null;
			const n = s.output !== undefined ? values.length : 0;
			let conv;
			if (ch.target.path === "translation") {
				conv = new Float32Array(n);
				for (let i = 0; i < n; i += 3) { const t = [values[i], values[i + 1], values[i + 2]]; const o = armature ? m4.point(armature, t) : (isRoot ? t : q.rotate(Dinv, v3.scale(t, unitScale(cj)))); conv[i] = o[0]; conv[i + 1] = o[1]; conv[i + 2] = o[2]; }
			} else if (ch.target.path === "rotation") {
				conv = new Float32Array(n);
				for (let i = 0; i < n; i += 4) { let r = [values[i], values[i + 1], values[i + 2], values[i + 3]]; r = isRoot ? q.mul(armQ || [0, 0, 0, 1], q.mul(r, D)) : q.mul(q.mul(Dinv, r), D); r = q.norm(r); conv[i] = r[0]; conv[i + 1] = r[1]; conv[i + 2] = r[2]; conv[i + 3] = r[3]; }
			} else continue;
			if (!inputs.has(s.input)) inputs.set(s.input, g.copyAccessor(c, s.input, { minmax: true }));
			out.samplers.push({ input: inputs.get(s.input), output: g.accessor(conv, ch.target.path === "rotation" ? "VEC4" : "VEC3", 5126), interpolation: s.interpolation || "LINEAR" });
			out.channels.push({ sampler: out.samplers.length - 1, target: { node: nodeMap.get(target.node), path: ch.target.path } });
		}
		animations.push(out);
		console.log(`clip ${clipName} <- ${file}: ${out.channels.length} channels${unmapped ? `, ${unmapped} on bones the character lacks` : ""}`);
	}
	if (missing.size) console.log(`clip bones not in the character (ignored): ${[...missing].join(" ")}`);
	return animations;
}
// bone-local translations of a Blender clip are in the armature's unit (centimetres when its root scales by 0.01)
function unitScale(cj) { const arm = cj.nodes.find(n => n.scale && Math.abs(n.scale[0] - 1) > 1e-6 && (n.children || []).length); return arm ? arm.scale[0] : 1; }

// ---------------------------------------------------------------- main
const src = readGlb(SOURCE);
console.log(`source ${SOURCE}: ${src.json.nodes.length} nodes, ${src.json.meshes.length} meshes, ${src.json.skins?.length || 0} skins`);
if (!src.json.skins?.length) throw new Error("the source glb has no skin");
const skel = skeletonOf(src);
// the character's height and head top from the LOD0 geometry in bind space
let minY = Infinity, maxY = -Infinity, headTop = -Infinity, floorY = Infinity;
for (const node of src.json.nodes) {
	if (node.mesh === undefined) continue;
	const m = src.json.meshes[node.mesh]; if (lodOf(m.name) !== 0) continue;
	for (const p of m.primitives) { const pos = bindSpacePositions(src, skel, m, p); for (let i = 1; i < pos.length; i += 3) { if (pos[i] < minY) minY = pos[i]; if (pos[i] > maxY) maxY = pos[i]; if (/Head/.test(m.name) && pos[i] > headTop) headTop = pos[i]; if (/Feet/.test(m.name) && pos[i] < floorY) floorY = pos[i]; } }
}
if (headTop === -Infinity) headTop = maxY;
if (floorY === Infinity) floorY = minY;
const height = headTop - floorY;
console.log(`LOD0 geometry: y ${minY.toFixed(3)}..${maxY.toFixed(3)}, the feet's sole ${floorY.toFixed(3)}, head top ${headTop.toFixed(3)}: height ${height.toFixed(3)} m`);
const parts = buildParts(skel, height, headTop);
if (!flag("--no-asset")) writeCharacter(src, skel, CLIP_DIR);
const out = { dir: OUT_RAGDOLL, prefix: "citizen" };
writeBuild(parts, height, out);
writeSkin(skel, parts, out);
writeJoints(parts, out);
