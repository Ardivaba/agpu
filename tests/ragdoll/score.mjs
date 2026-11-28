#!/usr/bin/env node
// score.mjs — runs the scenario set on one ragdoll and prints the score table of docs/ragdolls.md ("Acceptance").
//
//   editor-rs/tools/slot perl -e 'alarm 420; exec @ARGV' node tests/ragdoll/score.mjs [--generated | --authored <ragdoll.json>] [--fixture]
//        [--label name] [--substeps n] [--no-run] [scenario ...]
//
//   --generated   the engine's generated ragdoll (default)        --authored f   the description in f (entity "ragdoll")
//   --fixture     the self-made humanoid instead of the soldier (also what runs when the licensed models are absent)
//   --label       results go to tests/ragdoll/out/<label>/: <scenario>/ (CSV, shots), <scenario>.png (contact sheet),
//                 scores.json, scores.md. Default label: "generated" / "authored".
//   --no-run      score the events already in the label's folder again (after changing the checks)
//
// The anatomical columns are measured on the RENDERED skeleton (the probe's bone rotations) against the reference
// table of tools/ragdoll/humanoid-ragdoll.mjs, whatever description the ragdoll itself uses.
import fs from "node:fs";
import path from "node:path";
import { runScenario, parseEvents, summarize, OUT, SOLDIER, FIXTURE, ROOT } from "./lib.mjs";
import { scenarios, BONES, START } from "./scenarios.mjs";
import { sheet, pngEncode } from "./sheet.mjs";
import { build, readCharacter, findBone, v } from "../../tools/ragdoll/humanoid-ragdoll.mjs";

const args = process.argv.slice(2), only = [];
const opt = { authored: null, fixture: false, label: null, substeps: 0, run: true };
for (let i = 0; i < args.length; i++) {
	const a = args[i];
	if (a === "--generated") opt.authored = null; else if (a === "--authored") opt.authored = args[++i]; else if (a === "--fixture") opt.fixture = true;
	else if (a === "--label") opt.label = args[++i]; else if (a === "--substeps") opt.substeps = +args[++i]; else if (a === "--no-run") opt.run = false; else only.push(a);
}
if (!opt.fixture && !fs.existsSync(SOLDIER)) { console.log("ragdoll score: the soldier models are absent, using the fixture humanoid"); opt.fixture = true; }
const modelFile = opt.fixture ? FIXTURE : SOLDIER;
if (!fs.existsSync(modelFile)) { console.log(`ragdoll score: SKIPPED, ${path.relative(ROOT, modelFile)} is missing`); process.exit(0); }
const label = opt.label ?? ((opt.authored ? "authored" : "generated") + (opt.fixture ? "-fixture" : ""));
const ragdoll = opt.authored ? JSON.parse(fs.readFileSync(opt.authored, "utf8")) : undefined;

// ---------------------------------------------------------------- the anatomical reference on the rendered skeleton
const qmul = (a, b) => [a[3] * b[0] + b[3] * a[0] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] + b[3] * a[1] + a[2] * b[0] - a[0] * b[2], a[3] * b[2] + b[3] * a[2] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qconj = q => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q, p) => { const t = v.mul(v.cross(q, p), 2); return v.add(v.add(p, v.mul(t, q[3])), v.cross(q, t)); };
const DEG = 180 / Math.PI;
const rig = readCharacter(modelFile), ref = build([modelFile], { pad: 0.01, mass: 80, percentile: 0.75, legacy: false, scale: 1 }).desc;
const boneOfRole = name => rig.names.indexOf(name);
// the probe's bone list by this rig's names (the fixture uses the same names)
const bindRot = BONES.map(b => { const k = boneOfRole(b); return k < 0 ? null : rig.rot[k]; });
const refJoints = ref.joints.map(j => {
	const pb = ref.parts[j.parent].bone, cb = ref.parts[j.child].bone;
	return { ...j, ip: BONES.indexOf(pb), ic: BONES.indexOf(cb), f1: j.frame1.rotation, f2: j.frame2.rotation };
}).filter(j => j.ip >= 0 && j.ic >= 0 && bindRot[j.ip] && bindRot[j.ic]);
const TORSO = ["pelvis", "spine_01", "spine_03", "neck_01"].map(b => BONES.indexOf(b)), LIMB_ENDS = ["lowerarm_l", "hand_l", "lowerarm_r", "hand_r", "calf_l", "foot_l", "calf_r", "foot_r"].map(b => BONES.indexOf(b));
const torsoRadius = 0.6 * Math.min(...[1, 2].map(i => ref.parts[i].shapes[0].radius));

/** per tick of one entity: the reference joints' angles and how far each is outside its range (degrees) */
function anatomy(bonesOfTick) {
	const out = [];
	for (const j of refJoints) {
		const P = bonesOfTick[j.ip], C = bonesOfTick[j.ic];
		if (!P || !C) continue;
		// model-space rotation of each bone since the bind pose, the child's relative to the parent's, in the joint's frames
		const dp = qmul(P.rot, qconj(bindRot[j.ip])), dc = qmul(C.rot, qconj(bindRot[j.ic]));
		let R = qmul(qconj(j.f1), qmul(qmul(qconj(dp), dc), j.f2));
		if (R[3] < 0) R = R.map(c => -c);
		const x = qrot(R, [1, 0, 0]), z = qrot(R, [0, 0, 1]);
		if (j.type === "hinge") {
			const angle = Math.atan2(x[1], x[0]) * DEG, off = Math.asin(Math.min(1, Math.abs(x[2]))) * DEG;   // about Z; how far the bone has left the hinge's plane (a twist about the bone is not a sideways bend)
			out.push({ name: j.name, hinge: true, angle, off, under: Math.max(0, j.min - angle), over: Math.max(0, angle - j.max) });
		} else {
			const twist = 2 * Math.atan2(R[0], R[3]) * DEG, tw = [Math.sin(twist / DEG / 2), 0, 0, Math.cos(twist / DEG / 2)];
			let S = qmul(R, qconj(tw));
			if (S[3] < 0) S = S.map(c => -c);
			const sl = Math.hypot(S[1], S[2]), th = 2 * Math.atan2(sl, S[3]) * DEG, sy = sl > 1e-9 ? th * S[1] / sl : 0, sz = sl > 1e-9 ? th * S[2] / sl : 0;
			const e = Math.hypot(sy / j.swingY, sz / j.swingZ), swingOver = e > 1 ? th * (1 - 1 / e) : 0;
			const tn = twist > 180 ? twist - 360 : twist < -180 ? twist + 360 : twist;
			out.push({ name: j.name, hinge: false, swingY: sy, swingZ: sz, twist: tn, swingOver, twistOver: Math.max(0, tn - j.twistMax, j.twistMin - tn) });
		}
	}
	// limbs inside the torso: the elbow / wrist / knee / ankle joints against the pelvis-spine-chest-neck line
	let inTorso = 0, which = "";
	for (const li of LIMB_ENDS) {
		const L = bonesOfTick[li];
		if (!L?.pos) continue;
		for (let s = 0; s + 1 < TORSO.length; s++) {
			const A = bonesOfTick[TORSO[s]], B = bonesOfTick[TORSO[s + 1]];
			if (!A?.pos || !B?.pos) continue;
			const ab = v.sub(B.pos, A.pos), t = Math.max(0, Math.min(1, v.dot(v.sub(L.pos, A.pos), ab) / Math.max(v.dot(ab, ab), 1e-9)));
			const d = v.len(v.sub(L.pos, v.add(A.pos, v.mul(ab, t)))) / (L.scale || 1);
			if (torsoRadius - d > inTorso) { inTorso = torsoRadius - d; which = BONES[li]; }
		}
	}
	return { joints: out, inTorso, which };
}

function score(sc, ev, summary) {
	const start = (sc.actions.find(a => a.op === "start") ?? { tick: 0 }).tick, last = Math.max(...ev.rag.map(r => r.tick), 0);
	const nEnt = sc.entities?.length ?? 1;
	const byTick = new Map();   // entity * 100000 + tick -> [bone rows by index]
	for (const b of ev.bones) { const key = b.entity * 100000 + b.tick; if (!byTick.has(key)) byTick.set(key, []); byTick.get(key)[b.bone] = b; }
	const m = { hyper: 0, hyperAt: "", hingeOver: 0, hingeOff: 0, hingeOffAt: "", cone: 0, coneAt: "", twist: 0, twistAt: "", inTorso: 0, inTorsoAt: "", restHyper: 0, restCone: 0, restInTorso: 0, restOff: 0 };
	for (const [key, rows] of byTick) {
		const tick = key % 100000, e = Math.floor(key / 100000);
		if (process.env.RAG_DEBUG_TICK && +process.env.RAG_DEBUG_TICK === tick && e === 0)
			console.log(`${sc.name} tick ${tick}: ` + anatomy(rows).joints.map(j => j.hinge ? `${j.name} ${j.angle.toFixed(0)} (off ${j.off.toFixed(0)})` : `${j.name} y${j.swingY.toFixed(0)} z${j.swingZ.toFixed(0)} t${j.twist.toFixed(0)}`).join(", "));
		if (tick <= start + 1) continue;   // limp only
		const a = anatomy(rows), rest = tick > last - 30, tag = `${nEnt > 1 ? `e${e} ` : ""}@${tick}`;
		for (const j of a.joints) {
			if (j.hinge) {
				if (j.under > m.hyper) { m.hyper = j.under; m.hyperAt = `${j.name} ${tag}`; }
				m.hingeOver = Math.max(m.hingeOver, j.over);
				if (j.off > m.hingeOff) { m.hingeOff = j.off; m.hingeOffAt = `${j.name} ${tag}`; }
				if (rest) { m.restHyper = Math.max(m.restHyper, j.under); m.restOff = Math.max(m.restOff, j.off); }
			} else {
				if (j.swingOver > m.cone) { m.cone = j.swingOver; m.coneAt = `${j.name} ${tag}`; }
				if (j.twistOver > m.twist) { m.twist = j.twistOver; m.twistAt = `${j.name} ${tag}`; }
				if (rest) m.restCone = Math.max(m.restCone, j.swingOver, j.twistOver);
			}
		}
		if (a.inTorso > m.inTorso) { m.inTorso = a.inTorso; m.inTorsoAt = `${a.which} ${tag}`; }
		if (rest) m.restInTorso = Math.max(m.restInTorso, a.inTorso);
	}
	// energy: the highest total after the hit has been delivered, against the total just after it (crates bring their own in)
	const r = ev.rag.filter(x => x.entity === undefined || x.entity === 0).filter(x => x.tick >= start + 3 && x.parts > 0);
	const e0 = r.length ? r[0].kinetic + r[0].potential : 0, eMax = r.reduce((a, x) => Math.max(a, x.kinetic + x.potential), 0);
	const external = !!sc.props?.length || nEnt > 1 || sc.actions.some(a => a.op === "pin");
	const gain = external || e0 <= 0 ? null : (eMax - e0) / Math.max(Math.abs(e0), 50) * 100;
	const partsLast = ev.parts.filter(p => p.tick > last - 30);
	const row = {
		scenario: sc.name, parts: summary.parts, simulated: summary.parts >= 15,
		hyperDeg: +m.hyper.toFixed(1), hyperAt: m.hyperAt, hingeOverDeg: +m.hingeOver.toFixed(1), sidewaysDeg: +m.hingeOff.toFixed(1), sidewaysAt: m.hingeOffAt,
		coneDeg: +m.cone.toFixed(1), coneAt: m.coneAt, twistDeg: +m.twist.toFixed(1), twistAt: m.twistAt,
		restDeg: +Math.max(m.restHyper, m.restCone).toFixed(1), restSidewaysDeg: +m.restOff.toFixed(1),
		gapCm: +(summary.maxGap * 100).toFixed(1), restGapCm: +(summary.restGap * 100).toFixed(2),
		selfCm: +(summary.maxSelfDepth * 100).toFixed(1), restSelfCm: +(partsLast.reduce((a, p) => Math.max(a, p.selfDepth ?? 0), 0) * 100).toFixed(1),
		worldCm: +(summary.maxWorldDepth * 100).toFixed(1), restWorldCm: +(partsLast.reduce((a, p) => Math.max(a, p.worldDepth ?? 0), 0) * 100).toFixed(1),
		limbInTorsoCm: +(m.inTorso * 100).toFixed(1), limbInTorsoAt: m.inTorsoAt, restLimbInTorsoCm: +(m.restInTorso * 100).toFixed(1),
		maxSpeed: summary.maxSpeed, maxAngular: summary.maxAngular, energyGainPct: gain === null ? null : +gain.toFixed(1), nonFinite: summary.nonFinite,
		restSeconds: summary.restSeconds,
	};
	// the acceptance list (docs/ragdolls.md, section 7)
	const restLimit = /stairs/.test(sc.name) ? 6 : /pile/.test(sc.name) ? 8 : 4, hang = /hang/.test(sc.name);
	const fails = [];
	if (!row.simulated) fails.push("parts");
	if (row.hyperDeg > 5 || row.sidewaysDeg > 8) fails.push("hinge");
	if (row.coneDeg > 10 || row.twistDeg > 10 || row.hingeOverDeg > 10) fails.push("range");
	if (row.restDeg > 2 || row.restSidewaysDeg > 8) fails.push("rest-pose");
	if (row.gapCm > 2 || row.restGapCm > 0.5) fails.push("gap");
	if (row.selfCm > 3 || row.restSelfCm > 1.5 || row.limbInTorsoCm > 3) fails.push("self");
	if (row.worldCm > 3 || row.restWorldCm > 1) fails.push("world");
	if (row.nonFinite || (row.energyGainPct ?? 0) > 2) fails.push("energy");
	if (row.maxSpeed > 15 || row.maxAngular > 40) fails.push("speed");
	if (!hang && (row.restSeconds === null || row.restSeconds > restLimit)) fails.push("rest-time");
	row.fails = fails;
	return row;
}

// ---------------------------------------------------------------- run
const outDir = path.join(OUT, label);
fs.mkdirSync(outDir, { recursive: true });
const handPart = ragdoll ? Math.max(0, ragdoll.parts.findIndex(p => /hand_r$|righthand$/i.test(p.bone))) : 4;
const list = scenarios({ model: opt.fixture ? "fixture" : "soldier", ragdoll, clips: !opt.fixture, handPart, substeps: opt.substeps || undefined }).filter(s => !only.length || only.includes(s.name));
const scoresFile = path.join(outDir, "scores.json");
const scores = fs.existsSync(scoresFile) ? JSON.parse(fs.readFileSync(scoresFile, "utf8")) : {};
for (const sc0 of list) {
	const sc = { ...sc0, name: `${label}/${sc0.name}` }, dir = path.join(OUT, sc.name);
	let ev, summary;
	if (opt.run) {
		const t0 = Date.now(), r = runScenario(sc);
		if (!r.events || !r.summary) { console.log(`${sc0.name}: FAILED to run (exit ${r.status})\n${r.log.split("\n").slice(-12).join("\n")}`); scores[sc0.name] = { scenario: sc0.name, fails: ["did-not-run"] }; continue; }
		ev = r.events; summary = r.summary;
		const shots = fs.readdirSync(dir).filter(f => /^shot-.*\.png$/.test(f)).sort().map(f => path.join(dir, f));
		const cams = sc.shots.slice().sort((a, b) => a.tick - b.tick), main = shots.filter((_, k) => cams[k]?.camera !== "side"), side = shots.filter((_, k) => cams[k]?.camera === "side");
		if (shots.length) { const s = sheet([...main, ...side], { cols: 6, width: 300 }); fs.writeFileSync(path.join(outDir, `${sc0.name}.png`), pngEncode(s.w, s.h, s.rgb)); }
		console.log(`${sc0.name}: ran in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${shots.length} shots`);
	} else {
		const f = path.join(dir, "events.csv");
		if (!fs.existsSync(f)) continue;
		ev = parseEvents(f); summary = summarize(ev, START);
	}
	scores[sc0.name] = score({ ...sc0, actions: sc0.actions }, ev, summary);
}
fs.writeFileSync(scoresFile, JSON.stringify(scores, null, "\t"));

const cols = [["scenario", "scenario"], ["parts", "parts"], ["hyperDeg", "hyper°"], ["sidewaysDeg", "side°"], ["coneDeg", "cone°"], ["twistDeg", "twist°"], ["restDeg", "rest°"], ["gapCm", "gap cm"], ["selfCm", "self cm"],
	["limbInTorsoCm", "limb in torso cm"], ["worldCm", "world cm"], ["maxSpeed", "v max"], ["maxAngular", "w max"], ["energyGainPct", "E gain %"], ["restSeconds", "rest s"], ["fails", "fails"]];
const rows = Object.values(scores), cell = x => x === null || x === undefined ? "-" : Array.isArray(x) ? (x.length ? x.join(" ") : "ok") : String(x);
const failed = rows.reduce((a, r) => a + (r.fails?.length ?? 0), 0);
const md = `Ragdoll scores: ${label} (${path.basename(modelFile)}${opt.authored ? ", " + path.basename(opt.authored) : ", generated ragdoll"})\n\n| ${cols.map(c => c[1]).join(" | ")} |\n|${cols.map(() => "---").join("|")}|\n` +
	rows.map(r => `| ${cols.map(c => cell(r[c[0]])).join(" | ")} |`).join("\n") + `\n\nfailed checks: ${failed} over ${rows.length} scenarios (${rows.filter(r => !r.fails?.length).length} clean)\n` +
	"\nhyper = knee / elbow / ankle past its lower limit; side = how far a hinge's bone has left the hinge plane (sideways bend); cone / twist = past the range of a hip, shoulder, spine, neck or wrist; rest = the worst of those over the last 0.5 s; all on the rendered skeleton against docs/ragdolls.md.\n";
fs.writeFileSync(path.join(outDir, "scores.md"), md);
console.log("\n" + md);
