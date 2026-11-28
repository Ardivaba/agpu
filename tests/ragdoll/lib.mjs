// The ragdoll harness: a scenario (plain object / JSON file) becomes a project folder with a probe pass, the driver
// (ragdoll_probe.c) runs it headless, and the probe's GPU events become rows per tick: per ragdoll, per joint, per part.
//
// A scenario:
//   { name, ticks, model: "<path to .glb>" | "fixture",
//     entity: { position: [x,y,z], rotation: [x,y,z,w], scale: 1, animation: { clip, time, speed, loop }, ragdoll: {...} | "key" | undefined },
//     clips: ["locomotion"],                  clip files next to the soldier models (models/clips/<name>.glb)
//     ragdolls: { ... },                       scene-level "ragdolls" library (by mesh name "character" or by key)
//     physics: { substeps, ... },              project physics block (maxBodies 512, maxRagdolls 8 by default)
//     statics: [ { position, size, rotation } ],                  boxes besides the ground (stairs, walls): size = full extents
//     props:   [ { id, position, size, mass } ],                  dynamic boxes (crates), entity ids from 100
//     actions: [ { tick, op: "start", impulse, point, pointLocal } | { tick, op: "stop", fade } | { tick, op: "blend", weight }
//              | { tick, op: "impulse", part, impulse, pointLocal } | { tick, op: "throw", prop, position, velocity, spin }
//              | { tick, op: "pin", part, local } | { tick, op: "unpin" } ],
//     shots: [ { tick, camera: "front" | "side" | "top" | "threeq" | { position, target } , distance } ],
//     bones: ["pelvis", "thigh_l", ...],       bones of the RENDERED skeleton to report per tick (names absent from the rig are skipped)
//     entities: [ {...}, ... ] }               several characters instead of `entity` (ids 10, 11, ...); actions take `entity: k`
// Every row carries `entity` (the index in that list). The camera follows entity 0.
// Points and impulses are in metres, kg m/s, +Y up. "pointLocal" is relative to the entity's position at the action.
//
// Events the probe emits (type - 1124): 0 ragdoll (a parts, b tick, c bit0 active bit1 non-finite; kinetic J, potential J,
// max speed, max angular speed), 1 ragdoll2 (instance xyz, root body y; a = owner capsule flags), 2 part (a part, b tick,
// c shape; xyz, speed), 3 part2 (a part, b tick, c deepest own part; angular speed, depth in the world's boxes, depth in
// own non-adjacent parts, mass), 4 joint (a joint, b tick, c partA | partB << 8 | twistOn << 16; swing Y, swing Z, twist
// (rad), anchor gap m), 5 joint limits (a joint, b tick; swing limit, twist min, twist max (rad), last linear impulse), 6 bone rotation (a index in `bones`, b tick;
// model-space quaternion xyzw of the skin's joint matrix), 7 bone position (model space xyz, w = column scale).
// b = tick | entity index << 24 in every event.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..", "..");
export const OUT = path.join(HERE, "out");
// RAGDOLL_ENGINE=<folder>: run against a frozen engine instead of build/ (a folder with libsgpu.dylib and
// shaders/physics/physics.hlsl, e.g. build/ragdoll-before = the engine before the ragdoll rework), for before / after.
export const ENGINE = process.env.RAGDOLL_ENGINE ? path.resolve(ROOT, process.env.RAGDOLL_ENGINE) : path.join(ROOT, "build");
const FROZEN = !!process.env.RAGDOLL_ENGINE;
export const DRIVER = path.join(OUT, FROZEN ? `ragdoll_probe_${path.basename(ENGINE)}` : "ragdoll_probe");
export const SOLDIER = path.join(ROOT, "examples", "animation-playground", "models", "soldiers", "ScifiSoldier_01.glb");
export const FIXTURE = path.join(HERE, "fixture", "humanoid.glb");
const E0 = 1124;

const v3 = (a, d = [0, 0, 0]) => `vec3(${(a ?? d).map(x => Number(x).toFixed(6)).join(", ")})`;
const v4 = (a, d = [0, 0, 0, 1]) => `vec4(${(a ?? d).map(x => Number(x).toFixed(6)).join(", ")})`;

/** Builds the driver when it is older than its source or libsgpu. A light compile (one file against the dylib). */
export function buildDriver() {
	fs.mkdirSync(OUT, { recursive: true });
	const src = path.join(HERE, "ragdoll_probe.c"), lib = path.join(ENGINE, "libsgpu.dylib");
	if (process.platform !== "darwin") throw new Error("tests/ragdoll: the driver is built on macOS only so far (link it against sgpu.dll the same way)");
	if (!fs.existsSync(lib)) throw new Error(`${lib} is missing (node build.mjs)`);
	const m = f => fs.statSync(f).mtimeMs;
	if (fs.existsSync(DRIVER) && m(DRIVER) > m(src) && m(DRIVER) > m(lib)) return;
	const r = spawnSync("cc", ["-std=gnu11", "-O1", "-g", "-I" + path.join(ROOT, "include"), src, "-o", DRIVER, "-L" + ENGINE, "-lsgpu",
		"-Wl,-rpath," + ENGINE, "-lm"], { stdio: "inherit" });
	if (r.status !== 0) throw new Error("tests/ragdoll: building ragdoll_probe failed");
}

function cameraGlsl(shots) {
	// the camera of the next shot, following the ragdoll's root (or the entity before it is limp)
	if (!shots?.length) return "";
	let s = "";
	const sorted = [...shots].sort((a, b) => a.tick - b.tick);
	sorted.forEach((sh, k) => {
		const cond = k === sorted.length - 1 ? "" : `if (iTick <= ${sh.tick}) `;
		const d = sh.distance ?? 2.6;
		let eye, tgt;
		if (typeof sh.camera === "object" && sh.camera) { eye = v3(sh.camera.position); tgt = v3(sh.camera.target); }
		else {
			const off = { front: [0, 0.35, d], side: [d, 0.35, 0], top: [0.01, d * 1.3, 0.02], threeq: [d * 0.62, d * 0.4, d * 0.7], back: [0, 0.35, -d] }[sh.camera ?? "threeq"] ?? [d * 0.62, d * 0.4, d * 0.7];
			eye = `(focus + ${v3(off)})`; tgt = "focus";
		}
		s += `    ${k ? "else " : ""}${cond}{ vec3 eye = ${eye}; sgSetCamera(eye, sgQuatLookAt(eye, ${tgt}), 50.0, 0.05, 200.0); }\n`;
	});
	return s;
}

function actionsGlsl(sc) {
	let s = "";
	for (const a of sc.actions ?? []) {
		const at = `    if (k == ${a.entity ?? 0}u && iTick == ${a.tick}) `;
		if (a.op === "start") {
			if (!a.impulse) s += at + "sgRagdollStart(slot);\n";
			else if (a.point) s += at + `sgRagdollStart(slot, ${v3(a.impulse)}, ${v3(a.point)});\n`;
			else if (a.pointLocal) s += at + `sgRagdollStart(slot, ${v3(a.impulse)}, ipos + ${v3(a.pointLocal)});\n`;
			else s += at + `sgRagdollStart(slot, ${v3(a.impulse)});\n`;
		} else if (a.op === "stop") s += at + `sgRagdollStop(slot, ${Number(a.fade ?? 0).toFixed(4)});\n`;
		else if (a.op === "blend") s += at + `sgRagdollBlend(slot, ${Number(a.weight ?? 1).toFixed(4)});\n`;
		else if (a.op === "impulse") s += at + `if (body0 != SG_NONE) { uint b = body0 + ${a.part ?? 0}u; sgApplyImpulse(b, ${v3(a.impulse)}, sgBodyToWorld(b, ${v3(a.pointLocal)})); }\n`;
		else if (a.op === "throw") s += at + `{ uint b = sgFindBody(${a.prop}u); if (b != SG_NONE) { sgSetTransform(b, ${v3(a.position)}, ${v4(a.rotation)}); sgSetVelocity(b, ${v3(a.velocity)}, ${v3(a.spin)}); sgWakeBody(b); } }\n`;
		else if (a.op === "pin") s += at + `if (body0 != SG_NONE) { uint b = body0 + ${a.part ?? 0}u; uint g = sgFindBody(1u); if (g != SG_NONE) sgCreateJointEx(SG_NONE, g, b, sgBodyToWorld(b, ${v3(a.local)}), vec4(0.0, 0.0, 0.0, 1.0), 0.0, false, 0.0, 0.0, 0.0, 0x7E57u); }\n`;
		else if (a.op === "unpin") s += at + `{ uint nj = sg_phys_counters[43]; for (uint j = 0u; j < nj; j++) if (sg_joints[j * SG_JOINT_FLOATS + SG_JOINT_ACTIVE] > 0.5 && floatBitsToUint(sg_joints[j * SG_JOINT_FLOATS + 25u]) == 0x7E57u) sgDestroyJoint(j); }\n`;
		else throw new Error(`scenario ${sc.name}: unknown action op "${a.op}"`);
	}
	return s;
}

/** The probe pass: actions, camera, and the measurements of the ragdoll of entity 10. */
export function probeGlsl(sc, boneIndex = []) {
	const nEnt = entityList(sc).length, bi = boneIndex.length ? boneIndex : [0xFFFFFFFF];
	const boxes = [{ position: [0, -0.5, 0], size: [200, 1, 200] }, ...(sc.statics ?? [])];
	return `// generated by tests/ragdoll/lib.mjs for scenario "${sc.name}"
const uint ENT = 10u;
const uint E0 = ${E0}u;
const int NBONE = ${boneIndex.length};
const uint BONES[${bi.length}] = uint[${bi.length}](${bi.map(x => `${x >>> 0}u`).join(", ")});
const int NBOX = ${boxes.length};
const vec3 BOXC[${boxes.length}] = vec3[${boxes.length}](${boxes.map(b => v3(b.position)).join(", ")});
const vec3 BOXH[${boxes.length}] = vec3[${boxes.length}](${boxes.map(b => v3(b.size.map(x => x / 2))).join(", ")});
const vec4 BOXQ[${boxes.length}] = vec4[${boxes.length}](${boxes.map(b => v4(b.rotation)).join(", ")});

vec4 pq(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
vec4 pconj(vec4 q) { return vec4(-q.xyz, q.w); }

// a part as a segment + radius (sphere: a point; capsule: local Y; box: its longest axis)
void partSeg(uint b, out vec3 a, out vec3 c, out float r)
{
    uint sh = sgBodyShape(b);
    vec3 d = sgBodyDims(b), p = sgBodyPosition(b);
    vec4 q = sgBodyRotation(b);
    if (sh == SG_SHAPE_CAPSULE) { vec3 ax = sgPhysRotate(q, vec3(0.0, d.y, 0.0)); a = p - ax; c = p + ax; r = d.x; }
    else if (sh == SG_SHAPE_BOX) {
        vec3 ax = d.x >= d.y && d.x >= d.z ? vec3(1.0, 0.0, 0.0) : (d.y >= d.z ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
        float hmax = max(d.x, max(d.y, d.z)), hmin = min(d.x, min(d.y, d.z)), hmid = d.x + d.y + d.z - hmax - hmin;
        r = 0.5 * (hmin + hmid);
        vec3 w = sgPhysRotate(q, ax * max(hmax - r, 0.0)); a = p - w; c = p + w;
    }
    else { a = p; c = p; r = sh == SG_SHAPE_SPHERE ? d.x : 0.05; }
}

float segDist(vec3 p1, vec3 q1, vec3 p2, vec3 q2)
{
    vec3 d1 = q1 - p1, d2 = q2 - p2, r = p1 - p2;
    float a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), s = 0.0, t = 0.0;
    if (a <= 1e-9 && e <= 1e-9) return length(r);
    if (a <= 1e-9) t = clamp(f / e, 0.0, 1.0);
    else {
        float c = dot(d1, r);
        if (e <= 1e-9) s = clamp(-c / a, 0.0, 1.0);
        else {
            float b = dot(d1, d2), den = a * e - b * b;
            s = den > 1e-9 ? clamp((b * f - c * e) / den, 0.0, 1.0) : 0.0;
            t = (b * s + f) / e;
            if (t < 0.0) { t = 0.0; s = clamp(-c / a, 0.0, 1.0); }
            else if (t > 1.0) { t = 1.0; s = clamp((b - c) / a, 0.0, 1.0); }
        }
    }
    return length((p1 + d1 * s) - (p2 + d2 * t));
}

float boxDepth(vec3 p, float r)
{
    float depth = 0.0;
    for (int k = 0; k < NBOX; k++) {
        vec3 l = sgPhysInvRotate(BOXQ[k], p - BOXC[k]);
        vec3 q = abs(l) - BOXH[k];
        float sd = length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
        depth = max(depth, r - sd);
    }
    return depth;
}

vec4 matQuat(mat3 m)
{
    vec3 x = normalize(m[0]), y = normalize(m[1] - x * dot(x, m[1])), z = cross(x, y);
    float tr = x.x + y.y + z.z;
    vec4 q;
    if (tr > 0.0) { float s = sqrt(tr + 1.0) * 2.0; q = vec4((y.z - z.y) / s, (z.x - x.z) / s, (x.y - y.x) / s, 0.25 * s); }
    else if (x.x > y.y && x.x > z.z) { float s = sqrt(1.0 + x.x - y.y - z.z) * 2.0; q = vec4(0.25 * s, (y.x + x.y) / s, (z.x + x.z) / s, (y.z - z.y) / s); }
    else if (y.y > z.z) { float s = sqrt(1.0 + y.y - x.x - z.z) * 2.0; q = vec4((y.x + x.y) / s, 0.25 * s, (z.y + y.z) / s, (z.x - x.z) / s); }
    else { float s = sqrt(1.0 + z.z - x.x - y.y) * 2.0; q = vec4((z.x + x.z) / s, (z.y + y.z) / s, 0.25 * s, (x.y - y.x) / s); }
    return normalize(q);
}

// the ragdoll's bodies: a block of consecutive pool slots, part p at body0 + p
void findBodies(uint slot, out uint body0, out uint n)
{
    body0 = SG_NONE; n = 0u;
    for (uint b = sgRagdollBodyBase(); b < sgRagdollBodyBase() + sgRagdollBodyCount(); b++) {
        if (!sgBodyAlive(b) || sgBodyUser(b) != slot || sgBodyType(b) != SG_BODY_DYNAMIC) continue;
        if (body0 == SG_NONE) body0 = b;
        n = b - body0 + 1u;
    }
}

void probe(uint k)
{
    uint ent = ENT + k;
    uint slot = sgSceneFindEntity(ent);
    if (slot == SG_NONE) return;
    uint tk = uint(iTick) | (k << 24);
    vec3 ipos = sg_instances[slot].position.xyz;
    uint body0, n;
    findBodies(slot, body0, n);
${actionsGlsl(sc)}
    for (uint i = 0u; i < uint(NBONE); i++) {
        if (BONES[i] >= sgJointCount(slot)) continue;
        mat4 m = sgJointModel(slot, BONES[i]);
        sgEmit(E0 + 6u, i, tk, 0u, matQuat(mat3(m)));
        sgEmit(E0 + 7u, i, tk, 0u, vec4(m[3].xyz, length(m[0].xyz)));
    }
    uint owner = sgFindBody(ent);
    sgEmit(E0 + 1u, owner != SG_NONE ? sgBodyFlags(owner) : 0u, tk, 0u, vec4(ipos, body0 != SG_NONE ? sgBodyPosition(body0).y : -1.0));
    if (body0 == SG_NONE) { sgEmit(E0, 0u, tk, sgRagdollActive(slot) ? 1u : 0u, vec4(0.0)); return; }
    n = min(n, 32u);

    // joints of this ragdoll (user = slot), adjacency for the self-penetration test
    uint adj[32];
    for (uint p = 0u; p < 32u; p++) adj[p] = 1u << p;
    uint nj = sg_phys_counters[43], j0 = SG_NONE;
    for (uint j = 0u; j < nj; j++) {
        uint o = j * SG_JOINT_FLOATS;
        if (sg_joints[o + SG_JOINT_ACTIVE] < 0.5 || floatBitsToUint(sg_joints[o + 25u]) != slot) continue;
        uint A = floatBitsToUint(sg_joints[o]), B = floatBitsToUint(sg_joints[o + 1u]);
        if (A < body0 || B < body0 || A - body0 >= n || B - body0 >= n) continue;
        if (j0 == SG_NONE) j0 = j;
        uint pa = A - body0, pb = B - body0;
        adj[pa] |= 1u << pb; adj[pb] |= 1u << pa;
        vec3 wa = sgBodyToWorld(A, vec3(sg_joints[o + 2u], sg_joints[o + 3u], sg_joints[o + 4u]));
        vec3 wb = sgBodyToWorld(B, vec3(sg_joints[o + 5u], sg_joints[o + 6u], sg_joints[o + 7u]));
        vec4 fa = pq(sgBodyRotation(A), vec4(sg_joints[o + 8u], sg_joints[o + 9u], sg_joints[o + 10u], sg_joints[o + 11u]));
        vec4 fb = pq(sgBodyRotation(B), vec4(sg_joints[o + 12u], sg_joints[o + 13u], sg_joints[o + 14u], sg_joints[o + 15u]));
        vec4 rel = pq(pconj(fa), fb);
        if (rel.w < 0.0) rel = -rel;
        // swing-twist about X: rel = swing * twist
        vec4 tw = vec4(rel.x, 0.0, 0.0, rel.w);
        float tl = length(tw);
        tw = tl > 1e-6 ? tw / tl : vec4(0.0, 0.0, 0.0, 1.0);
        vec4 sw = pq(rel, pconj(tw));
        float sl = length(sw.yz), sang = 2.0 * atan(sl, sw.w);
        vec2 sv = sl > 1e-6 ? sw.yz / sl * sang : vec2(0.0);
        float twist = 2.0 * atan(tw.x, tw.w);
        sgEmit(E0 + 4u, j - j0, tk, pa | (pb << 8) | (sg_joints[o + 19u] > 0.5 ? 0x10000u : 0u), vec4(sv, twist, length(wa - wb)));
        if ((iTick % 30) == 0) sgEmit(E0 + 5u, j - j0, tk, SG_JOINT_FLOATS >= 64 ? floatBitsToUint(sg_joints[o + 27u]) : 0u, vec4(sg_joints[o + 16u], sg_joints[o + 17u], sg_joints[o + 18u], SG_JOINT_FLOATS >= 64 ? sg_joints[o + 28u] : 0.0));
    }

    float ke = 0.0, pe = 0.0, vmax = 0.0, wmax = 0.0;
    bool bad = false;
    for (uint p = 0u; p < n; p++) {
        uint b = body0 + p;
        if (!sgBodyAlive(b)) continue;
        vec3 pos = sgBodyPosition(b), v = sgBodyVelocity(b), w = sgBodyAngularVelocity(b);
        float m = sgBodyMass(b);
        if (any(isnan(pos)) || any(isinf(pos)) || any(isnan(v)) || any(isnan(w)) || any(isnan(sgBodyRotation(b)))) bad = true;
        ke += 0.5 * m * dot(v, v); pe += m * 9.81 * pos.y;
        vmax = max(vmax, length(v)); wmax = max(wmax, length(w));
        vec3 a, c; float r;
        partSeg(b, a, c, r);
        float wd = max(boxDepth(a, r), max(boxDepth(c, r), boxDepth(0.5 * (a + c), r)));
        float sd = 0.0; uint deepest = 255u;
        for (uint q = 0u; q < n; q++) {
            if ((adj[p] & (1u << q)) != 0u || !sgBodyAlive(body0 + q)) continue;
            vec3 a2, c2; float r2;
            partSeg(body0 + q, a2, c2, r2);
            float d = r + r2 - segDist(a, c, a2, c2);
            if (d > sd) { sd = d; deepest = q; }
        }
        sgEmit(E0 + 2u, p, tk, sgBodyShape(b), vec4(pos, length(v)));
        sgEmit(E0 + 3u, p, tk, deepest, vec4(length(w), max(wd, 0.0), sd, m));
    }
    sgEmit(E0, n, tk, (sgRagdollActive(slot) ? 1u : 0u) | (bad ? 2u : 0u), vec4(ke, pe, vmax, wmax));
}

void mainCompute(uvec3 id)
{
    if (id.x != 0u || iEditor != 0) return;
    for (uint k = 0u; k < ${nEnt}u; k++) probe(k);
    uint slot = sgSceneFindEntity(ENT);
    if (slot == SG_NONE) return;
    uint body0, n;
    findBodies(slot, body0, n);
    vec3 focus = (body0 != SG_NONE ? sgBodyPosition(body0) : sg_instances[slot].position.xyz + vec3(0.0, 0.9, 0.0));
    focus.y = max(focus.y * 0.6 + 0.3, 0.45);
${cameraGlsl(sc.shots)}
}
`;
}

const entityList = sc => (sc.entities?.length ? sc.entities : [sc.entity ?? {}]);

/** Joint names of a .glb's first skin, in skin order (the engine's joint indices). */
export function glbJointNames(file) {
	const d = fs.readFileSync(file);
	const len = d.readUInt32LE(12);
	const js = JSON.parse(d.subarray(20, 20 + len).toString("utf8"));
	const skin = js.skins?.[0];
	return skin ? skin.joints.map(n => js.nodes[n].name ?? "") : [];
}

/** Writes the scenario's project folder (tests/ragdoll/out/<name>) and returns its path. */
export function writeProject(sc) {
	const dir = path.join(OUT, sc.name);
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dir, { recursive: true });
	const model = !sc.model || sc.model === "fixture" ? FIXTURE : sc.model === "soldier" ? SOLDIER : path.resolve(ROOT, sc.model);
	if (!fs.existsSync(model)) throw new Error(`scenario ${sc.name}: model ${model} is missing`);
	// a link, not a copy: licensed models never land in a second place
	fs.symlinkSync(model, path.join(dir, "character.glb"));
	const tex = model.replace(/\.glb$/, ".png");
	const entities = [
		{ id: 1, name: "Ground", mesh: "cube", material: "ground", position: [0, -0.5, 0], scale: [200, 1, 200], body: { type: "static", shape: "box", size: [1, 1, 1] } },
		...entityList(sc).map((e, k) => ({ id: 10 + k, name: `Character${k}`, mesh: "character", position: e.position ?? [k * 1.2, 0, 0], ...(e.rotation ? { rotation: e.rotation } : {}),
			...(e.scale ? { scale: [e.scale, e.scale, e.scale] } : {}), ...(e.animation ? { animation: e.animation } : {}),
			...(e.ragdoll !== undefined ? { ragdoll: e.ragdoll } : {}), ...(e.body ? { body: e.body } : {}), ...(e.material ? { material: e.material } : {}) })),
	];
	(sc.statics ?? []).forEach((b, k) => entities.push({ id: 200 + k, name: `Static${k}`, mesh: "cube", material: "block", position: b.position, scale: b.size,
		...(b.rotation ? { rotation: b.rotation } : {}), body: { type: "static", shape: "box", size: [1, 1, 1] } }));
	(sc.props ?? []).forEach((b, k) => entities.push({ id: b.id ?? 100 + k, name: `Prop${k}`, mesh: "cube", material: "crate", position: b.position, scale: b.size,
		body: { type: "dynamic", shape: "box", size: [1, 1, 1], mass: b.mass ?? 20 } }));
	const materials = [{ name: "ground", color: [0.36, 0.38, 0.35, 1], roughness: 0.9 }, { name: "block", color: [0.5, 0.48, 0.45, 1], roughness: 0.8 },
		{ name: "crate", color: [0.7, 0.45, 0.2, 1], roughness: 0.7 }];
	// clips in other files (the soldiers' animation packs): "clips": ["locomotion", ...] = models/clips/<name>.glb next to the model
	const clipDir = path.join(path.dirname(path.dirname(model)), "clips");
	const clips = (sc.clips ?? []).filter(c => fs.existsSync(path.join(clipDir, `${c}.glb`)));
	if (clips.length) fs.symlinkSync(clipDir, path.join(dir, "clips"));
	const scene = { schema: 1, camera: { position: [2, 1.5, 3.2], target: [0, 0.8, 0], fov: 50 },
		environment: { sun: { direction: [-0.4, -0.8, -0.45], intensity: 3 }, ambient: [0.32, 0.32, 0.36] },
		materials, meshes: [{ name: "cube", primitive: "box", size: [1, 1, 1] }, { name: "character", gltf: "character.glb", ...(clips.length ? { clips: clips.map(c => `clips/${c}.glb`) } : {}) }],
		...(sc.ragdolls ? { ragdolls: sc.ragdolls } : {}), entities };
	const project = { info: { name: `ragdoll ${sc.name}` },
		renderpass: [{ type: "compute", name: "Probe", file: "probe.glsl", sgpu: { rate: "tick", dispatch: [1, 1, 1], local: [1, 1, 1] } },
			{ type: "image", file: "image.glsl", inputs: [{ channel: 0, type: "scene" }] }],
		sgpu: { tickRate: 60, events: { capacity: 8192 * Math.max(1, Math.ceil(entityList(sc).length / 4)) }, physics: { maxBodies: 512, maxJoints: 64, maxRagdolls: Math.max(8, entityList(sc).length), ...(sc.physics ?? {}) }, scene: "scene.json" } };
	fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(project, null, "\t"));
	fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(scene, null, "\t"));
	fs.writeFileSync(path.join(dir, "image.glsl"), "void mainImage(out vec4 c, in vec2 p) { c = vec4(texture(iChannel0, p / iResolution.xy).rgb, 1.0); }\n");
	const names = glbJointNames(model);
	const bones = (sc.bones ?? []).map(b => names.indexOf(b));
	fs.writeFileSync(path.join(dir, "probe.glsl"), probeGlsl(sc, bones.map(i => (i < 0 ? 0xFFFFFFFF : i))));
	fs.writeFileSync(path.join(dir, "bones.json"), JSON.stringify({ bones: sc.bones ?? [], joint: bones }));
	return dir;
}

/** Parses the driver's event file into per-tick records. */
export function parseEvents(file) {
	const rag = [], rag2 = [], parts = [], joints = [], bones = [], limits = new Map();
	const lines = fs.readFileSync(file, "utf8").split("\n");
	for (let i = 1; i < lines.length; i++) {
		if (!lines[i]) continue;
		const f = lines[i].split(","), t = +f[0] - E0, a = +f[1], tick = +f[2] & 0xFFFFFF, entity = +f[2] >>> 24, c = +f[3], x = +f[4], y = +f[5], z = +f[6], w = +f[7];
		if (t === 0) rag.push({ tick, entity, parts: a, active: c & 1, bad: (c >> 1) & 1, kinetic: x, potential: y, maxSpeed: z, maxAngular: w });
		else if (t === 1) rag2.push({ tick, entity, ownerFlags: a, instance: [x, y, z], rootY: w });
		else if (t === 2) parts.push({ tick, entity, part: a, shape: c, pos: [x, y, z], speed: w });
		else if (t === 3) { const p = parts.length && parts[parts.length - 1].tick === tick && parts[parts.length - 1].part === a ? parts[parts.length - 1] : null; if (p) Object.assign(p, { deepest: c, angular: x, worldDepth: y, selfDepth: z, mass: w }); }
		else if (t === 4) joints.push({ tick, entity, joint: a, partA: c & 255, partB: (c >> 8) & 255, twistOn: (c >> 16) & 1, swingY: x, swingZ: y, twist: z, gap: w });
		else if (t === 5) limits.set(entity * 256 + a, { swing: x, twistMin: y, twistMax: z, hinge: c & 1, swingZ: w > 0 ? w : x });
		else if (t === 6) bones.push({ tick, entity, bone: a, rot: [x, y, z, w] });
		else if (t === 7) { const b = bones.length && bones[bones.length - 1].tick === tick && bones[bones.length - 1].bone === a ? bones[bones.length - 1] : null; if (b) { b.pos = [x, y, z]; b.scale = w; } }
	}
	// limit violation per joint row, degrees (the solver's current joint: a cone about X + a twist range)
	const DEG = 180 / Math.PI;
	for (const j of joints) {
		const l = limits.get(j.entity * 256 + j.joint);
		const swing = Math.hypot(j.swingY, j.swingZ);
		j.swing = swing * DEG; j.twistDeg = j.twist * DEG;
		// a hinge's swing is locked (all of it is violation); a cone is an ellipse with half angles about Y and Z
		if (l?.hinge) j.swingOver = swing * DEG;
		else if (l && l.swing > 0) { const g = Math.hypot(j.swingY / l.swing, j.swingZ / l.swingZ); j.swingOver = g > 1 ? swing * (1 - 1 / g) * DEG : 0; }
		else j.swingOver = 0;
		j.hinge = l?.hinge ?? 0;
		j.twistOver = l && j.twistOn ? Math.max(0, j.twist - l.twistMax, l.twistMin - j.twist) * DEG : 0;
		j.violation = Math.max(j.swingOver, j.twistOver);
	}
	return { rag, rag2, parts, joints, bones, limits };
}

/** Reduces a run to the numbers of the regression bounds. `from`: first tick counted (the tick the ragdoll starts). */
export function summarize(ev, from = 0, entity = 0) {
	const r = ev.rag.filter(x => x.entity === entity && x.tick >= from && x.parts > 0), j = ev.joints.filter(x => x.entity === entity && x.tick >= from), p = ev.parts.filter(x => x.entity === entity && x.tick >= from);
	const max = (a, f) => a.reduce((m, x) => Math.max(m, f(x) ?? 0), 0);
	const arg = (a, f) => a.reduce((m, x) => (m === null || (f(x) ?? 0) > (f(m) ?? 0) ? x : m), null);
	const last = r.length ? r[r.length - 1].tick : from;
	// time to rest: the first tick after which the fastest part stays under 0.15 m/s
	let rest = null;
	for (let i = r.length - 1; i >= 0; i--) { if (r[i].maxSpeed > 0.15) { rest = i + 1 < r.length ? r[i + 1].tick : null; break; } if (i === 0) rest = r[0].tick; }
	const e0 = r.length ? r[0].kinetic + r[0].potential : 0;
	const worstJ = arg(j, x => x.violation), worstGap = arg(j, x => x.gap), worstSelf = arg(p, x => x.selfDepth), worstWorld = arg(p, x => x.worldDepth);
	const tail = j.filter(x => x.tick > last - 30);
	return {
		parts: r.length ? r[0].parts : 0, joints: new Set(j.map(x => x.joint)).size, ticks: r.length, nonFinite: r.some(x => x.bad),
		maxViolationDeg: +max(j, x => x.violation).toFixed(2), worstJoint: worstJ ? `${worstJ.partA}->${worstJ.partB} @${worstJ.tick}` : "",
		restViolationDeg: +max(tail, x => x.violation).toFixed(2),
		maxGap: +max(j, x => x.gap).toFixed(4), worstGap: worstGap ? `${worstGap.partA}->${worstGap.partB} @${worstGap.tick}` : "", restGap: +max(tail, x => x.gap).toFixed(4),
		maxSelfDepth: +max(p, x => x.selfDepth).toFixed(3), worstSelf: worstSelf ? `${worstSelf.part}/${worstSelf.deepest} @${worstSelf.tick}` : "",
		maxWorldDepth: +max(p, x => x.worldDepth).toFixed(3), worstWorld: worstWorld ? `${worstWorld.part} @${worstWorld.tick}` : "",
		maxSpeed: +max(r, x => x.maxSpeed).toFixed(2), maxAngular: +max(r, x => x.maxAngular).toFixed(1),
		energyStart: +e0.toFixed(1), energyMax: +max(r, x => x.kinetic + x.potential).toFixed(1),
		restTick: rest, restSeconds: rest === null ? null : +((rest - from) / 60).toFixed(2),
	};
}

/** Runs one scenario. The caller holds the machine's build lock. Returns { dir, log, result, events, summary }. */
export function runScenario(sc, { validation = false, timeoutMs = 240000, frameRate = 60 } = {}) {
	buildDriver();
	const dir = writeProject(sc);
	const events = path.join(dir, "events.csv");
	const shots = (sc.shots ?? []).map((s, k) => `${s.tick}:${path.join(dir, `shot-${String(k).padStart(2, "0")}-${String(s.tick).padStart(4, "0")}.png`)}`).join(",");
	const tools = process.env.SGPU_TOOL_DIR || path.join(ROOT, ".toolchain");
	const args = [dir, "--ticks", String(sc.ticks ?? 300), "--events", events, "--tools", tools, "--frame-rate", String(frameRate)];
	if (shots) args.push("--shots", shots);
	if (validation) args.push("--validation");
	const brew = ["/opt/homebrew", "/usr/local"].find(p => fs.existsSync(p)) ?? "/opt/homebrew";
	const frozenHlsl = path.join(ENGINE, "shaders", "physics", "physics.hlsl");
	if (FROZEN && fs.existsSync(frozenHlsl)) process.env.SGPU_PHYSICS_HLSL = frozenHlsl;
	const env = { ...process.env, DYLD_FALLBACK_LIBRARY_PATH: [process.env.DYLD_FALLBACK_LIBRARY_PATH, path.join(brew, "lib"), "/usr/local/lib", "/usr/lib"].filter(Boolean).join(":") };
	const r = spawnSync(DRIVER, args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 << 20, env });
	const log = (r.stdout || "") + (r.stderr || "");
	fs.writeFileSync(path.join(dir, "log.txt"), log);
	const m = /SUMMARY (\{.*\})/.exec(log);
	const result = m ? JSON.parse(m[1]) : null;
	const ev = fs.existsSync(events) ? parseEvents(events) : null;
	const start = (sc.actions ?? []).find(a => a.op === "start" && !(a.entity > 0))?.tick ?? 0;
	const summary = ev ? summarize(ev, start) : null;
	if (ev) writeCsv(dir, ev);
	return { dir, log, status: r.status, result, events: ev, summary };
}

function writeCsv(dir, ev) {
	const f = x => (typeof x === "number" ? +x.toFixed(5) : x);
	fs.writeFileSync(path.join(dir, "ragdoll.csv"), "tick,entity,parts,active,nonFinite,kinetic,potential,maxSpeed,maxAngular\n" +
		ev.rag.map(r => [r.tick, r.entity, r.parts, r.active, r.bad, r.kinetic, r.potential, r.maxSpeed, r.maxAngular].map(f).join(",")).join("\n") + "\n");
	fs.writeFileSync(path.join(dir, "instance.csv"), "tick,entity,ownerFlags,x,y,z,rootY\n" + ev.rag2.map(r => [r.tick, r.entity, r.ownerFlags, ...r.instance, r.rootY].map(f).join(",")).join("\n") + "\n");
	fs.writeFileSync(path.join(dir, "joints.csv"), "tick,entity,joint,partA,partB,swingY,swingZ,swingDeg,twistDeg,violationDeg,gap\n" +
		ev.joints.map(j => [j.tick, j.entity, j.joint, j.partA, j.partB, j.swingY, j.swingZ, j.swing, j.twistDeg, j.violation, j.gap].map(f).join(",")).join("\n") + "\n");
	fs.writeFileSync(path.join(dir, "parts.csv"), "tick,entity,part,shape,x,y,z,speed,angular,worldDepth,selfDepth,deepest,mass\n" +
		ev.parts.map(p => [p.tick, p.entity, p.part, p.shape, ...p.pos, p.speed, p.angular, p.worldDepth, p.selfDepth, p.deepest, p.mass].map(f).join(",")).join("\n") + "\n");
	if (ev.bones.length) fs.writeFileSync(path.join(dir, "bones.csv"), "tick,entity,bone,qx,qy,qz,qw,x,y,z,scale\n" +
		ev.bones.map(b => [b.tick, b.entity, b.bone, ...b.rot, ...(b.pos ?? [0, 0, 0]), b.scale ?? 1].map(f).join(",")).join("\n") + "\n");
}
