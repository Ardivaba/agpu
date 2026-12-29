/* acoustics_common.glsl — the acoustic simulation's buffers and its ray traversal (docs/audio-design.md).
 * Owner: acoustics. Engine space: metres, +Y up. Included by shaders/engine/acoustics_*.comp; the C side is
 * src/audio/acoustics_module.c (bindings AC_B_*, the push block AcPush). */
#ifndef ACOUSTICS_COMMON_GLSL
#define ACOUSTICS_COMMON_GLSL 1

#define AC_BANDS        8
#define AC_MAX_SOURCES  64u
#define AC_LISTENER     64u          /* the listener's own slot (the room's response) */
#define AC_SLOTS        65u
#define AC_TAPS         32u
#define AC_NONE         0xFFFFFFFFu
#define AC_MAT_NONE     0xFFFFu
#define AC_SPEED        343.0
#define AC_FIX          67108864.0   /* 2^26 */
#define AC_PI           3.14159265358979
#define AC_SHELL        0.5          /* what is within this of a source is its own shell (a marker, its cabinet): it hides nothing */

struct SgEventRec { uvec4 head; vec4 data; };
struct SgInstanceRec { vec4 position; vec4 rotation; vec4 scale; uint mesh; uint material; uint entityId; uint flags; };
struct AcMesh { uvec4 info; vec4 bmin; vec4 bmax; };          /* info: root node, node count, first tri, tri count */
struct AcNode { vec4 mn; vec4 mx; };                           /* mn.w = left child / first tri, mx.w = tri count (0: inner) */
struct AcTri { vec4 v0; vec4 e1; vec4 e2; };                   /* v0.w = material (uint bits, AC_MAT_NONE = the instance's) */
struct AcLeaf { vec4 r0; vec4 r1; vec4 r2; uvec4 info; };      /* world -> local rows; info: slot, mesh, override, fallback */
struct AcMaterial { vec4 a0; vec4 a1; vec4 s0; vec4 s1; vec4 t0; vec4 t1; };
/* a source: pos.xyz world (m), pos.w radius (m); orient = rotation (engine quaternion); params = volume, directivity,
   sharpness, range (m); state = flags (1 active, 2 do not simulate, 4 slot, 8 loop), gen, last record time (float
   bits), first record time (float bits) */
struct AcSource { vec4 pos; vec4 orient; vec4 params; uvec4 state; };
struct AcTap { uvec4 key; vec4 geo; vec4 g0; vec4 g1; };       /* key: x hash (0 empty), y hits, z order, w valid; geo: length, dir */
/* an opening path: amplitude per band, x length (m, 0 = none) yzw arrival direction, the first two corners (c0.w =
   corners, c1.w = chain length) */
struct AcPathOut { vec4 g0; vec4 g1; vec4 info; vec4 c0; vec4 c1; };
struct AcOut {
    vec4 direct0; vec4 direct1;   /* amplitude per band through what is crossed */
    vec4 info;                    /* x visible fraction, y distance (m), z 1 = simulated this update, w gen (float) */
    AcPathOut paths[3];           /* opening paths, shortest first (acoustics_paths.comp) */
    AcTap taps[AC_TAPS];
};

layout(push_constant) uniform AcPush {
    uint frame, seed, rays, bounces;
    uint rain, bins, voices, flags;      /* flags: 1 = reflections this update, 2 = paths this update */
    float binS, unit, range, time;
    uint instCap, meshCount, directSamples, hold;   /* hold: seconds a one-shot stays simulated (float bits) */
    uint eventCap, rayBase, budget, pad2;   /* budget: sources simulated per update; pad2: probe slices */
    uint updateIndex, pad3, pad4, pad5;
} pc;

#define AC_B_EVENTS   0
#define AC_B_CAMERA   1
#define AC_B_INST     2
#define AC_B_MESHES   3
#define AC_B_NODES    4
#define AC_B_TRIS     5
#define AC_B_TLAS     6
#define AC_B_LEAVES   7
#define AC_B_SOURCES  8
#define AC_B_HIST     9
#define AC_B_OUT      10
#define AC_B_INSTMAT  11
#define AC_B_INSTGPU  12
#define AC_B_MATS     13
#define AC_B_SCRATCH  14
#define AC_B_STATS    15
#define AC_B_RECORDS  16
#define AC_B_RAYS     17

layout(std430, set = 0, binding = AC_B_EVENTS) buffer AcEvents { uint evCount; uint evCapacity; uint evDropped; uint evPad; SgEventRec events[]; };
layout(std430, set = 0, binding = AC_B_CAMERA) readonly buffer AcCamera { vec4 camPosition; vec4 camRotation; vec4 camParams; };
layout(std430, set = 0, binding = AC_B_INST) readonly buffer AcInstances { SgInstanceRec instances[]; };
layout(std430, set = 0, binding = AC_B_MESHES) readonly buffer AcMeshes { AcMesh meshes[]; };
layout(std430, set = 0, binding = AC_B_NODES) readonly buffer AcNodes { AcNode nodes[]; };
layout(std430, set = 0, binding = AC_B_TRIS) readonly buffer AcTris { AcTri tris[]; };
layout(std430, set = 0, binding = AC_B_TLAS) buffer AcTlas { AcNode tlas[]; };          /* [0].mn.x = N (uint), .y = count */
layout(std430, set = 0, binding = AC_B_LEAVES) buffer AcLeaves { AcLeaf leaves[]; };
layout(std430, set = 0, binding = AC_B_SOURCES) buffer AcSources { AcSource sources[]; }; /* [AC_SLOTS].state.x = one-shot ring */
layout(std430, set = 0, binding = AC_B_HIST) buffer AcHist { int hist[]; };             /* [slot][bin][band][4] */
layout(std430, set = 0, binding = AC_B_OUT) buffer AcOuts { AcOut outs[]; };
layout(std430, set = 0, binding = AC_B_INSTMAT) readonly buffer AcInstMat { uvec2 instMat[]; };   /* CPU: override, fallback */
layout(std430, set = 0, binding = AC_B_INSTGPU) buffer AcInstGpu { uint instMatGpu[]; };          /* GPU# SetMaterial */
layout(std430, set = 0, binding = AC_B_MATS) readonly buffer AcMats { AcMaterial mats[]; };
layout(std430, set = 0, binding = AC_B_SCRATCH) buffer AcScratch { uint scratch[]; };
layout(std430, set = 0, binding = AC_B_STATS) buffer AcStats { int stats[]; };
/* reflections, wavefront: one record per segment of every listener ray (ray r, segment k at r * (bounces + 1) + k).
   o.xyz = where the segment starts, o.w = flags (AC_REC_*, order in bits 8..15); p.xyz = where it ends (the hit, or
   range along it when it escaped), p.w = path length at p; n.xyz = surface normal facing the ray (hit) or the
   direction (escape), n.w = material; t0/t1 = throughput x ray weight along it; g0/g1 = the deterministic specular
   product (1-a)(1-s) of the reflections before it. */
struct AcRec { vec4 o; vec4 p; vec4 n; vec4 t0; vec4 t1; vec4 g0; vec4 g1; };
#define AC_REC_VALID    1u
#define AC_REC_HIT      2u
#define AC_REC_SPEC     4u     /* began with a specular reflection */
#define AC_REC_SPECONLY 8u     /* every reflection before it was specular */
layout(std430, set = 0, binding = AC_B_RECORDS) buffer AcRecords { AcRec recs[]; };
/* per ray: x = first direction (xyz), then up to three reflection planes (n, n.p) while all were specular */
struct AcRayRec { vec4 dir0; vec4 plane[3]; };
layout(std430, set = 0, binding = AC_B_RAYS) buffer AcRayRecs { AcRayRec rayRecs[]; };

/* the live sources of this update (written by acoustics_tlas.comp): scratch[AC_LIVE] = count (listener included, last),
   then the indices */
#define AC_LIVE 40960u

/* stats words */
#define AC_ST_RAYS      0
#define AC_ST_ESCAPES   1      /* rays that met nothing after their first bounce */
#define AC_ST_SEGMENTS  2      /* bounce-to-bounce segments that met a surface (first segment excluded) */
#define AC_ST_LENGTH    3      /* their summed length (cm) */
#define AC_ST_LNABS     4      /* .. 11: sum over all hits of -ln(1 - absorption) per band (x 1e4) */
#define AC_ST_HITS      12
#define AC_ST_FIRSTESC  13     /* rays that met nothing at all */
#define AC_ST_TRACES    14     /* closest-hit traces (reflect) */
#define AC_ST_SHADOWS   15     /* any-hit shadow rays (reflect) */
#define AC_ST_DIR       16     /* .. 19: late arrival direction moments (x 1e3) */
#define AC_ST_FIRSTLEN  20     /* summed first-hit distance (cm) */
#define AC_ST_WORDS     32

/* ------------------------------------------------------------------ math */
vec3 acRotate(vec4 q, vec3 v) { vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }

uint acHash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float acRand(inout uint s) { s = s * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; w = (w >> 22u) ^ w; return float(w >> 8) * (1.0 / 16777216.0); }

/* ISO 9613-1, 20 C, 50 % RH: dB/km per band -> energy loss per metre (nepers of energy) */
const float AC_AIR_DBKM[8] = float[8](0.1, 0.4, 1.0, 1.9, 3.7, 9.7, 32.8, 117.0);
float acAir(int b, float metres) { return exp(-AC_AIR_DBKM[b] * 0.001 * 0.2302585 * metres); }

float acBand(vec4 lo, vec4 hi, int b) { return b < 4 ? lo[b] : hi[b - 4]; }

/* source directivity (energy) towards unit direction w leaving the source */
float acDirectivity(uint s, vec3 w)
{
    if (s == AC_LISTENER) return 1.0;   /* (its params hold where it was, not a pattern: read as one, an ear at y 1.6, z 8 had echoes 400 times too strong) */
    vec4 p = sources[s].params;
    if (p.y <= 0.0) return 1.0;
    vec3 fwd = acRotate(sources[s].orient, vec3(0.0, 0.0, -1.0));
    float g = abs((1.0 - p.y) + p.y * dot(fwd, w));
    g = pow(g, max(p.z, 0.01));
    return g * g;
}

/* ------------------------------------------------------------------ traversal */
struct AcHit { float t; vec3 n; uint mat; bool front; };

vec3 acInvDir(vec3 d) { return vec3(1.0) / vec3(abs(d.x) > 1e-20 ? d.x : 1e-20, abs(d.y) > 1e-20 ? d.y : 1e-20, abs(d.z) > 1e-20 ? d.z : 1e-20); }

bool acBox(vec3 mn, vec3 mx, vec3 o, vec3 id, float tmax)
{
    vec3 a = (mn - o) * id, b = (mx - o) * id;
    vec3 lo = min(a, b), hi = max(a, b);
    float tn = max(max(lo.x, lo.y), max(lo.z, 0.0));
    float tf = min(min(hi.x, hi.y), min(hi.z, tmax));
    return tn <= tf;
}

bool acBoxT(vec3 mn, vec3 mx, vec3 o, vec3 id, float tmax, out float tn)
{
    vec3 a = (mn - o) * id, b = (mx - o) * id;
    vec3 lo = min(a, b), hi = max(a, b);
    tn = max(max(lo.x, lo.y), max(lo.z, 0.0));
    float tf = min(min(hi.x, hi.y), min(hi.z, tmax));
    return tn <= tf;
}

/* bottom level of leaf li, in its local space (ld not unit: t is the world t). Ordered traversal: the nearer child
   first, the farther pushed and re-tested against the closest hit when popped. */
bool acBlas(uint li, vec3 o, vec3 d, inout AcHit h, bool anyHit)
{
    AcLeaf L = leaves[li];
    AcMesh m = meshes[L.info.y];
    if (m.info.x == AC_NONE) return false;
    vec3 id = acInvDir(d);
    uint stack[24];
    int sp = 0;
    bool found = false;
    uint hitTri = 0u;
    uint idx = m.info.x;
    float tn;
    AcNode n = nodes[idx];
    if (!acBoxT(n.mn.xyz, n.mx.xyz, o, id, h.t, tn)) return false;
    while (true) {
        uint cnt = floatBitsToUint(n.mx.w), first = floatBitsToUint(n.mn.w);
        if (cnt != 0u) {
            for (uint i = first; i < first + cnt; i++) {
                AcTri tr = tris[i];
                vec3 p = cross(d, tr.e2.xyz);
                float det = dot(tr.e1.xyz, p);
                if (abs(det) < 1e-20) continue;
                float inv = 1.0 / det;
                vec3 s = o - tr.v0.xyz;
                float u = dot(s, p) * inv;
                if (u < 0.0 || u > 1.0) continue;
                vec3 q = cross(s, tr.e1.xyz);
                float v = dot(d, q) * inv;
                if (v < 0.0 || u + v > 1.0) continue;
                float t = dot(tr.e2.xyz, q) * inv;
                if (t > 1e-4 && t < h.t) {
                    h.t = t; found = true; hitTri = i;
                    if (anyHit) { sp = 0; break; }
                }
            }
            if (anyHit && found) break;
        } else {
            AcNode c0 = nodes[first], c1 = nodes[first + 1u];
            float t0, t1;
            bool h0 = acBoxT(c0.mn.xyz, c0.mx.xyz, o, id, h.t, t0), h1 = acBoxT(c1.mn.xyz, c1.mx.xyz, o, id, h.t, t1);
            if (h0 && h1) {
                bool near0 = t0 <= t1;
                if (sp < 24) stack[sp++] = near0 ? first + 1u : first;
                n = near0 ? c0 : c1;
                continue;
            }
            if (h0) { n = c0; continue; }
            if (h1) { n = c1; continue; }
        }
        bool next = false;
        while (sp > 0) {
            n = nodes[stack[--sp]];
            if (acBoxT(n.mn.xyz, n.mx.xyz, o, id, h.t, tn)) { next = true; break; }
        }
        if (!next) break;
    }
    if (found) {
        AcTri tr = tris[hitTri];
        vec3 nl = cross(tr.e1.xyz, tr.e2.xyz);
        vec3 nw = nl.x * L.r0.xyz + nl.y * L.r1.xyz + nl.z * L.r2.xyz;
        h.n = nw;   /* normalised and oriented by acTrace */
        uint tm = floatBitsToUint(tr.v0.w) & 0xFFFFu;
        uint mat = L.info.z != AC_MAT_NONE ? L.info.z : tm != AC_MAT_NONE ? tm : L.info.w != AC_MAT_NONE ? L.info.w : 0u;
        h.mat = mat;
    }
    return found;
}

/* closest (or any) hit along unit d from o within tmax; the top level ordered like the bottom */
bool acTrace(vec3 o, vec3 d, float tmax, bool anyHit, out AcHit h)
{
    h.t = tmax; h.n = vec3(0.0, 1.0, 0.0); h.mat = 0u; h.front = true;
    uint N = floatBitsToUint(tlas[0].mn.x), count = floatBitsToUint(tlas[0].mn.y);
    if (count == 0u) return false;
    vec3 id = acInvDir(d);
    uint stack[16];
    int sp = 0;
    bool found = false;
    uint k = 1u;
    float tn;
    if (!acBoxT(tlas[1].mn.xyz, tlas[1].mx.xyz, o, id, h.t, tn)) return false;
    while (true) {
        if (k >= N) {
            uint li = k - N;
            if (li < count) {
                AcLeaf L = leaves[li];
                vec3 lo = vec3(dot(L.r0, vec4(o, 1.0)), dot(L.r1, vec4(o, 1.0)), dot(L.r2, vec4(o, 1.0)));
                vec3 ld = vec3(dot(L.r0.xyz, d), dot(L.r1.xyz, d), dot(L.r2.xyz, d));
                if (acBlas(li, lo, ld, h, anyHit)) { found = true; if (anyHit) break; }
            }
        } else {
            uint a = 2u * k, b = a + 1u;
            float t0, t1;
            bool h0 = acBoxT(tlas[a].mn.xyz, tlas[a].mx.xyz, o, id, h.t, t0), h1 = acBoxT(tlas[b].mn.xyz, tlas[b].mx.xyz, o, id, h.t, t1);
            if (h0 && h1) {
                bool near0 = t0 <= t1;
                if (sp < 16) stack[sp++] = near0 ? b : a;
                k = near0 ? a : b;
                continue;
            }
            if (h0) { k = a; continue; }
            if (h1) { k = b; continue; }
        }
        bool next = false;
        while (sp > 0) {
            k = stack[--sp];
            if (acBoxT(tlas[k].mn.xyz, tlas[k].mx.xyz, o, id, h.t, tn)) { next = true; break; }
        }
        if (!next) break;
    }
    if (found) {
        vec3 n = dot(h.n, h.n) > 1e-30 ? normalize(h.n) : -d;
        h.front = dot(n, d) < 0.0;
        h.n = h.front ? n : -n;   /* facing the ray */
    }
    return found;
}

/* fixed-point histogram add: energy e (relative), direction d (from the listener towards the arrival) */
void acHistAdd(uint slot, uint bin, int band, float e, vec3 d)
{
    uint base = ((slot * pc.bins + bin) * 8u + uint(band)) * 4u;
    float s = clamp(e, 0.0, 30.0) * AC_FIX;
    atomicAdd(hist[base + 0u], int(s));
    atomicAdd(hist[base + 1u], int(s * d.y));
    atomicAdd(hist[base + 2u], int(s * d.z));
    atomicAdd(hist[base + 3u], int(s * d.x));
}

bool acSourceAlive(uint s)
{
    AcSource src = sources[s];
    if ((src.state.x & 1u) == 0u || (src.state.x & 2u) != 0u) return false;
    return pc.time - uintBitsToFloat(src.state.z) <= uintBitsToFloat(pc.hold);
}
/* how much a source matters: priority first, then volume over distance squared */
float acImportance(uint s)
{
    AcSource src = sources[s];
    vec3 v = src.pos.xyz - sources[AC_LISTENER].pos.xyz;
    return float((src.state.x >> 8) & 0xFFu) * 1e6 + src.params.x / max(dot(v, v), 1.0);
}
/* simulated this update: every alive source when they fit the budget; else the most important half of the budget
   always, and the rest of it taking turns over the others (round robin by update), so no source is ever dropped:
   each keeps its last results between its turns */
bool acSourceLive(uint s)
{
    if (!acSourceAlive(s)) return false;
    if (pc.budget >= AC_MAX_SOURCES) return true;
    float me = acImportance(s);
    uint above = 0u, alive = 0u;
    for (uint k = 0u; k < AC_MAX_SOURCES; k++) {
        if (!acSourceAlive(k)) continue;
        alive++;
        if (k == s) continue;
        float o = acImportance(k);
        if (o > me || (o == me && k < s)) above++;
    }
    if (alive <= pc.budget) return true;
    uint fixedN = pc.budget / 2u, turns = pc.budget - fixedN;
    if (above < fixedN) return true;
    uint rest = alive - fixedN, r = above - fixedN;
    return (r + rest - (pc.updateIndex * turns) % rest) % rest < turns;
}

#endif
