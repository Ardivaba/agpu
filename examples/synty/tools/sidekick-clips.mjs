// sidekick-clips.mjs — Synty's animation packs for the Sidekick characters (tools/synty-character.mjs --pack sidekick
// appends them to the citizen's clips in models/synty-chr/sidekick.glb).
//
// The packs (ANIMATION_Idles, ANIMATION_Emotes_And_Taunts and ANIMATION_Base_Locomotion _SourceFiles_v*.zip in Downloads, read in
// place) hold one clip per FBX, made on the Sidekick skeleton itself, a masculine and a feminine take of each:
// SourceFiles/Animations/Sidekick/<Masculine|Feminine>/.../A_MOD_<IDL|EMOT|BL>_<name>_<Masc|Femn>.fbx. The ones listed in
// ACTS are unpacked into models/synty-chr/.src/clips, turned into glbs by Blender (tools/blender-clip.py), and sampled
// here onto the characters' rig: the pack's bones stand exactly as the characters' do at rest, so a clip's bone
// directions are taken as they are (no retargeting). Clip 2 * n is ACTS[n]'s masculine take, 2 * n + 1 the feminine.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { v3, q, m4, readGlb, readAccessor } from "../../island-gs/tools/ragdoll-lib.mjs";
import { mixamoClips } from "./mixamo-clips.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..");
const CACHE = path.join(root, "models/synty-chr/.src/clips");
const TAR = path.join(process.env.SystemRoot || "C:/Windows", "System32", "tar.exe");   // bsdtar: it reads zips

// [the name the game knows it by, the pack, the clip's name in the pack, it loops]
// Stances first (what somebody stands in), then what they do once (gestures, a second or three each).
//
// Pack "MIXAMO" is a clip downloaded from mixamo.com (FBX, without skin): the name is the file's, without ".fbx", looked
// for in MIXAMO_DIRS, retargeted by tools/mixamo-clips.mjs (preview it first: mixamo-clips.mjs --preview <file>), and
// the one take serves men and women alike. To add one: a line here, then node tools/rebuild-people.mjs.
export const ACTS = [
	["stand", "IDL", "Base", true],
	["arms_folded", "IDL", "ArmsFolded_Casual_Loop", true],
	["hands_on_hips", "IDL", "HandsOnHips_Base_Loop", true],
	["shy", "IDL", "Posture_Shy_Loop", true],
	["slumped", "IDL", "Posture_Slumped_Loop", true],
	["walk", "BL", "Walk_F", true],
	["run", "BL", "Run_F", true],
	["crouch", "BL", "Idle_Crouching", true],
	["nod_small", "IDL", "HeadNod_Small", false],
	["nod_large", "IDL", "HeadNod_Large", false],
	["headshake_small", "IDL", "HeadShake_Small", false],
	["headshake_disappointed", "IDL", "HeadShake_Disappointed", false],
	["point_small", "IDL", "PointHand_Index_F_Small", false],
	["point_thumb", "IDL", "PointHand_Thumb_L", false],
	["chin_scratch", "IDL", "Thoughtful_L_ChinScratch", false],
	["plead", "IDL", "Plead_F", false],
	["scared_left", "IDL", "Look_L_Scared", false],
	["scared_right", "IDL", "Look_R_Scared", false],
	["shrug", "EMOT", "Sad_Shrug", false],
	["facepalm", "EMOT", "Sad_Facepalm", false],
	["crying", "EMOT", "Sad_Crying", false],
	["wave_away", "EMOT", "Reproach_WaveAway", false],
	["calm_down", "EMOT", "Reproach_CalmDown", false],
	["shake_finger", "EMOT", "Reproach_ShakeFinger", false],
	["head_tap", "EMOT", "Reproach_HeadTap_YouCrazy", false],
	["thumbs_up", "EMOT", "Happy_ThumbsUp", false],
	["wave", "EMOT", "Greet_Wave", false],
	["laugh_point", "EMOT", "Taunt_LaughAndPoint", false],
	["hand_on_heart", "EMOT", "Celebrate_HandOnHeart", false],
	["air_guitar", "EMOT", "Celebrate_AirGuitar", false],
	["sit_laugh", "MIXAMO", "Sitting Laughing", false],
	// small things done on a round of a kitchen (tools/kitchen-shift.mjs: ROUNDS)
	["sip", "IDL", "Drink_Sip", false],
	["inspect_hands", "IDL", "Inspect_Hands", false],
	["check_watch", "IDL", "CheckWatch", false],
	["yawn", "IDL", "Yawn", false],
];
export const MIXAMO_DIRS = ["D:/Mixamo/clips", "D:/Mixamo", path.join(os.homedir(), "Downloads")];
// How fast the walk and the run cover ground at their own pace, metres a second: what the pack's root-motion takes of
// the same clips travel (Walk_F_RM 1.50 m in 1.10 s, Run_F_RM 1.81 m in 0.77 s; the run is a jog, Sprint_F is 6.5).
// The planted foot's speed under the hips, measured below for any other clip, agrees for the walk and reads low for a
// run, where the foot is in the air most of the time.
export const PACE = { walk: 1.364, run: 2.36 };
export const STANCES = ACTS.filter(a => a[3]).length;

function zipOf(downloads, pack) {
	const name = pack === "IDL" ? "ANIMATION_Idles" : pack === "BL" ? "ANIMATION_Base_Locomotion" : "ANIMATION_Emotes_And_Taunts";
	const found = fs.readdirSync(downloads).filter(f => f.toLowerCase().startsWith(name.toLowerCase() + "_sourcefiles") && f.toLowerCase().endsWith(".zip")).sort();
	if (!found.length) throw new Error(`Owned pack missing: ${name}_SourceFiles_*.zip in ${downloads}`);
	return path.join(downloads, found[found.length - 1]);
}

/** The glbs of every listed clip (both takes), made where missing: [{ act, feminine, file }]. */
function clipFiles(downloads, blender) {
	fs.mkdirSync(CACHE, { recursive: true });
	const wanted = [], listings = {};
	for (const [act, pack, name] of ACTS) for (const feminine of [false, true]) {
		if (pack === "MIXAMO") { wanted.push({ act, pack, feminine, mixamo: name }); continue; }
		const base = `A_MOD_${pack}_${name}_${feminine ? "Femn" : "Masc"}`;
		wanted.push({ act, pack, feminine, base, file: path.join(CACHE, base + ".glb") });
	}
	const missing = wanted.filter(w => !w.mixamo && !fs.existsSync(w.file));
	if (missing.length) {
		const fbx = [];
		for (const w of missing) {
			const zip = zipOf(downloads, w.pack);
			listings[zip] ??= execFileSync(TAR, ["-tf", zip], { maxBuffer: 64 << 20 }).toString().split(/\r?\n/);
			const member = listings[zip].find(m => m.includes("/Sidekick/") && m.endsWith("/" + w.base + ".fbx"));
			if (!member) throw new Error(`${w.base}.fbx is not in ${path.basename(zip)}`);
			execFileSync(TAR, ["-xf", zip, "-C", CACHE, member]);
			fbx.push(path.join(CACHE, member));
		}
		console.log(`blender: ${fbx.length} clips`);
		for (let i = 0; i < fbx.length; i += 12) execFileSync(blender, ["-b", "--python", path.join(here, "blender-clip.py"), "--", CACHE, ...fbx.slice(i, i + 12)], { stdio: "ignore" });
		fs.rmSync(path.join(CACHE, "SourceFiles"), { recursive: true, force: true });
		for (const w of missing) if (!fs.existsSync(w.file)) throw new Error(`Blender did not write ${w.file}`);
	}
	return wanted;
}

function sample(track, t, n) {
	const { times, values } = track, k = times.length;
	if (k === 1 || t <= times[0]) return Array.from(values.subarray(0, n));
	if (t >= times[k - 1]) return Array.from(values.subarray((k - 1) * n, k * n));
	let i = 0;
	while (i < k - 2 && times[i + 1] <= t) i++;
	const a = values.subarray(i * n, (i + 1) * n), b = values.subarray((i + 1) * n, (i + 2) * n), w = (t - times[i]) / (times[i + 1] - times[i]);
	if (n === 4) { const flip = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return q.norm([0, 1, 2, 3].map(c => a[c] + (flip * b[c] - a[c]) * w)); }
	return [0, 1, 2].map(c => a[c] + (b[c] - a[c]) * w);
}

/**
 * The listed clips on a rig (synty-character.mjs's: joints with src, the pack's bone name, parent, localT, localR;
 * order parents first), at rate keys a second, as its clip records: { name, frames, dur, times, rots, pelvisT, driven }.
 */
export function packClips(rig, rate, { downloads = path.join(os.homedir(), "Downloads"), blender } = {}) {
	const pelvis = rig.byName.get("pelvis"), clips = [];
	const wanted = clipFiles(downloads, blender);
	const described = { name: rig.joints.map(jt => jt.name), parentOf: rig.joints.map(jt => jt.parent), rest: rig.joints.map(jt => ({ r: jt.rot, p: jt.pos })) };
	const mixamo = mixamoClips(described, [...new Set(wanted.filter(w => w.mixamo).map(w => w.mixamo))], rate, { dirs: MIXAMO_DIRS, cache: path.join(CACHE, "mixamo"), blender });
	for (const w of wanted) {
		if (w.mixamo) { clips.push({ ...mixamo.get(w.mixamo), name: `sk_${w.act}_${w.feminine ? "f" : "m"}` }); continue; }
		const glb = readGlb(w.file), J = glb.json, anim = J.animations[0];
		const tracks = new Map();
		let dur = 0;
		for (const ch of anim.channels) {
			if (ch.target.path !== "translation" && ch.target.path !== "rotation") continue;
			const s = anim.samplers[ch.sampler], times = readAccessor(glb, s.input).array, values = readAccessor(glb, s.output).array;
			dur = Math.max(dur, times[times.length - 1]);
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
				const local = m4.trs(tr?.translation ? sample(tr.translation, t, 3) : n.translation || [0, 0, 0], tr?.rotation ? sample(tr.rotation, t, 4) : n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]);
				return W[i] = parent.has(i) ? m4.mul(at(parent.get(i)), local) : local;
			};
			return at;
		};
		const frames = Math.ceil(dur * rate - 1e-6) + 1, times = new Float32Array(frames);
		const rots = rig.joints.map(() => new Float32Array(frames * 4)), pelvisT = new Float32Array(frames * 3);
		const has = rig.joints.map(jt => byName.has(jt.src));
		const feet = ["ankle_L", "ankle_R"].map(n => rig.byName.get(n).j), steps = [];
		for (let f = 0; f < frames; f++) {
			const t = Math.min(f / rate, dur); times[f] = t;
			const at = world(t), wr = new Array(rig.joints.length), wp = new Array(rig.joints.length);
			for (const j of rig.order) {
				const jt = rig.joints[j], par = jt.parent;
				if (has[j]) { const W = at(byName.get(jt.src)); wr[j] = q.fromMat(W); wp[j] = [W[12], W[13], W[14]]; }
				else { wr[j] = par < 0 ? jt.rot : q.norm(q.mul(wr[par], jt.localR)); wp[j] = par < 0 ? jt.pos : v3.add(wp[par], q.rotate(wr[par], jt.localT)); }
				rots[j].set(q.canon(par < 0 ? wr[j] : q.norm(q.mul(q.conj(wr[par]), wr[j]))), f * 4);
				if (jt === pelvis) pelvisT.set(par < 0 ? wp[j] : q.rotate(q.conj(wr[par]), v3.sub(wp[j], wp[par])), f * 3);
			}
			steps.push(feet.map(j => wp[j]));
		}
		// a clip that walks on the spot has its speed in the planted foot: the lower one, going back under the hips
		let speed = 0, counted = 0;
		for (let f = 1; f < frames; f++) {
			const low = steps[f][0][1] < steps[f][1][1] ? 0 : 1, was = steps[f - 1][0][1] < steps[f - 1][1][1] ? 0 : 1;
			if (low !== was) continue;
			const back = (steps[f - 1][low][2] - steps[f][low][2]) * rate;
			// as it passes under the hips: there the foot is flat on the ground and goes back at the body's own speed
			if (back > 0.05 && Math.abs(steps[f][low][2]) < 0.12) { speed += back; counted++; }
		}
		speed = PACE[w.act] ?? (counted ? speed / counted : 0);
		for (const r of rots) for (let f = 1; f < frames; f++) { const a = f * 4 - 4, b = f * 4; if (r[a] * r[b] + r[a + 1] * r[b + 1] + r[a + 2] * r[b + 2] + r[a + 3] * r[b + 3] < 0) for (let c = 0; c < 4; c++) r[b + c] = -r[b + c]; }
		clips.push({ name: `sk_${w.act}_${w.feminine ? "f" : "m"}`, frames, dur, times, rots, pelvisT, driven: has, speed });
	}
	console.log(`pack clips: ${clips.length} (${ACTS.length} acts, two takes each), ${clips.reduce((s, c) => s + c.frames, 0)} frames at ${rate} Hz; ${clips[0].driven.filter(Boolean).length} of ${rig.joints.length} joints driven`);
	return clips;
}
