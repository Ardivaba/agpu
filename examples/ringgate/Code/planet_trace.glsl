// The walkable planet's data (bakeplanet.js, planet.bin), from Ringgate's Common: a real sphere 1.3 km in radius in its
// own frame (metres, centre at the origin, spin axis +y). Its surface is a cube map of colour and height (six faces,
// equal-angle, a border of one sample round each): the ground is the samples joined into flat triangles, two to a cell.
// Its things (trees, rocks, buildings) are instances of models traced as the rings' are.
//
// Include after ringworld_trace.glsl, with RW_TEXEL reading the planet's data (the model tracing is shared).
//   texel 1: (model table, instances, top BVH)   texel 2: (radius, face samples, map start / 2, levels)
//   texel 3: (lowest, highest ground, lit places)   texels 4..: lit places (direction, radius)

#ifndef RG_PLANET_GLSL
#define RG_PLANET_GLSL 1

#define PL_CUBE_Q 0.785398163

float plR() {
    return rwW(2).x;
}

// The cube face a direction is on, and its axes (as the bake has them)
void plCubeFace(vec3 d, out int f, out vec3 N, out vec3 U, out vec3 V) {
    vec3 a = abs(d);
    if (a.x >= a.y && a.x >= a.z) {
        f = d.x > 0.0 ? 0 : 1;
        N = vec3(sign(d.x), 0.0, 0.0);
        U = vec3(0.0, 0.0, -sign(d.x));
        V = vec3(0.0, 1.0, 0.0);
    } else if (a.y >= a.z) {
        f = d.y > 0.0 ? 2 : 3;
        N = vec3(0.0, sign(d.y), 0.0);
        U = vec3(1.0, 0.0, 0.0);
        V = vec3(0.0, 0.0, -sign(d.y));
    } else {
        f = d.z > 0.0 ? 4 : 5;
        N = vec3(0.0, 0.0, sign(d.z));
        U = vec3(sign(d.z), 0.0, 0.0);
        V = vec3(0.0, 1.0, 0.0);
    }
}

// One map sample (packed colour, height) of a level: face f, sample (i, j) counting the border
vec2 plSample(int level, int f, int i, int j) {
    int n = int(rwW(2).y + 0.5);
    int start = int(rwW(2).z + 0.5) * 2;
    for (int l = 0; l < 2; l++) {
        if (l >= level) break;
        int m = n + 2;
        start += ((6 * m * m + 1) / 2) * 2;
        n = n / 4;
    }
    int m = n + 2;
    i = clamp(i, 0, m - 1);
    j = clamp(j, 0, m - 1);
    int s = start + (f * m + j) * m + i;
    vec4 t = rwW(s >> 1);
    return (s & 1) == 1 ? t.zw : t.xy;
}

vec3 plUnpackColour(float v) {
    vec3 c = vec3(floor(v / 65536.0), mod(floor(v / 256.0), 256.0), mod(v, 256.0)) / 255.0;
    return c * c;
}

vec2 plGrid(int level, vec3 d, out int f) {
    vec3 N, U, V;
    plCubeFace(d, f, N, U, V);
    float k = dot(d, N);
    vec2 ab = vec2(atan(dot(d, U) / k), atan(dot(d, V) / k)) / PL_CUBE_Q;
    float n = floor(rwW(2).y / (level == 0 ? 1.0 : (level == 1 ? 4.0 : 16.0)) + 0.5);
    return (ab + 1.0) * 0.5 * n + 0.5;
}

// The ground's height over the radius at direction d (metres; the cell's two flat triangles)
float plGround(vec3 d) {
    int f;
    vec2 x = plGrid(0, d, f);
    ivec2 i0 = ivec2(floor(x));
    vec2 fr = x - vec2(i0);
    float h00 = plSample(0, f, i0.x, i0.y).y;
    float h10 = plSample(0, f, i0.x + 1, i0.y).y;
    float h01 = plSample(0, f, i0.x, i0.y + 1).y;
    float h11 = plSample(0, f, i0.x + 1, i0.y + 1).y;
    if (fr.x + fr.y < 1.0) return h00 + (h10 - h00) * fr.x + (h01 - h00) * fr.y;
    return h11 + (h01 - h11) * (1.0 - fr.x) + (h10 - h11) * (1.0 - fr.y);
}

// The map at d, a level (0 finest), smoothly: colour (linear) and height
vec4 plMap(int level, vec3 d) {
    int f;
    vec2 x = plGrid(level, d, f);
    ivec2 i0 = ivec2(floor(x));
    vec2 fr = x - vec2(i0);
    vec2 s00 = plSample(level, f, i0.x, i0.y);
    vec2 s10 = plSample(level, f, i0.x + 1, i0.y);
    vec2 s01 = plSample(level, f, i0.x, i0.y + 1);
    vec2 s11 = plSample(level, f, i0.x + 1, i0.y + 1);
    vec3 c = mix(mix(plUnpackColour(s00.x), plUnpackColour(s10.x), fr.x), mix(plUnpackColour(s01.x), plUnpackColour(s11.x), fr.x), fr.y);
    float h = mix(mix(s00.y, s10.y, fr.x), mix(s01.y, s11.y, fr.x), fr.y);
    return vec4(c, h);
}

// The ground's own (flat triangle's) normal at d
vec3 plGroundNormal(vec3 d) {
    int f;
    vec3 N, U, V;
    plCubeFace(d, f, N, U, V);
    vec2 x = plGrid(0, d, f);
    ivec2 i0 = ivec2(floor(x));
    vec2 fr = x - vec2(i0);
    float n = rwW(2).y;
    float R = plR();
    ivec2 a = fr.x + fr.y < 1.0 ? i0 : i0 + ivec2(1, 1);
    ivec2 b = fr.x + fr.y < 1.0 ? i0 + ivec2(1, 0) : i0 + ivec2(0, 1);
    ivec2 c = fr.x + fr.y < 1.0 ? i0 + ivec2(0, 1) : i0 + ivec2(1, 0);
    vec2 aa = (vec2(a) - 0.5) / n * 2.0 - 1.0;
    vec2 bb = (vec2(b) - 0.5) / n * 2.0 - 1.0;
    vec2 cc = (vec2(c) - 0.5) / n * 2.0 - 1.0;
    vec3 pa = normalize(N + U * tan(aa.x * PL_CUBE_Q) + V * tan(aa.y * PL_CUBE_Q)) * (R + plSample(0, f, a.x, a.y).y);
    vec3 pb = normalize(N + U * tan(bb.x * PL_CUBE_Q) + V * tan(bb.y * PL_CUBE_Q)) * (R + plSample(0, f, b.x, b.y).y);
    vec3 pc = normalize(N + U * tan(cc.x * PL_CUBE_Q) + V * tan(cc.y * PL_CUBE_Q)) * (R + plSample(0, f, c.x, c.y).y);
    vec3 nn = normalize(cross(pb - pa, pc - pa));
    return dot(nn, d) < 0.0 ? -nn : nn;
}

vec3 plQuatRotate(vec4 q, vec3 v) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}

// A ray through the planet's things (its frame, metres): the nearest triangle of the kinds in mask before tMax.
// Each thing: (position, scale) (rotation) (model, look).
bool plTraceThings(vec3 ro, vec3 rd, float tMax, int mask, bool firstHit, out RwHit hit) {
    hit = RwHit(tMax, -1, -1, vec2(0.0));
    vec4 h1 = rwW(1);
    int instStart = int(h1.y + 0.5);
    int topStart = int(h1.z + 0.5);
    vec3 inv = 1.0 / vec3(abs(rd.x) > 1e-8 ? rd.x : 1e-8, abs(rd.y) > 1e-8 ? rd.y : 1e-8, abs(rd.z) > 1e-8 ? rd.z : 1e-8);
    int stackNode[24];
    float stackT[24];
    int sp = 0;
    vec4 A = rwW(topStart);
    vec4 B = rwW(topStart + 1);
    if (rwBoxEnter(A.xyz, B.xyz, ro, inv, hit.t) > 1e29) return false;
    int node = 0;
    for (int steps = 0; steps < 2048; steps++) {
        if (node < 0) {
            for (int k = 0; k < 24; k++) {
                if (sp == 0) break;
                sp--;
                if (stackT[sp] < hit.t) {
                    node = stackNode[sp];
                    break;
                }
            }
            if (node < 0) break;
            B = rwW(topStart + 2 * node + 1);
        }
        if (B.w >= 0.0) {
            int packed = int(B.w + 0.5);
            int first = packed / 16;
            int count = packed - first * 16;
            for (int k = 0; k < 4; k++) {
                if (k >= count) break;
                int inst = instStart + 3 * (first + k);
                vec4 I0 = rwW(inst);
                vec4 q = rwW(inst + 1);
                vec4 conj = vec4(-q.xyz, q.w);
                vec3 lo = plQuatRotate(conj, ro - I0.xyz) / I0.w;
                vec3 ld = plQuatRotate(conj, rd) / I0.w;
                if (rwTraceModel(int(rwW(inst + 2).x + 0.5), lo, ld, mask, firstHit, inst, hit) && firstHit) return true;
            }
            node = -1;
            continue;
        }
        int left = node + 1;
        vec4 LA = rwW(topStart + 2 * left);
        vec4 LB = rwW(topStart + 2 * left + 1);
        int right = int(LA.w + 0.5);
        vec4 RA = rwW(topStart + 2 * right);
        vec4 RB = rwW(topStart + 2 * right + 1);
        float tl = rwBoxEnter(LA.xyz, LB.xyz, ro, inv, hit.t);
        float tr = rwBoxEnter(RA.xyz, RB.xyz, ro, inv, hit.t);
        if (tl > 1e29 && tr > 1e29) {
            node = -1;
        } else if (tr > 1e29) {
            node = left;
            B = LB;
        } else if (tl > 1e29) {
            node = right;
            B = RB;
        } else {
            bool leftFirst = tl <= tr;
            if (sp < 24) {
                stackNode[sp] = leftFirst ? right : left;
                stackT[sp] = leftFirst ? tr : tl;
                sp++;
            }
            node = leftFirst ? left : right;
            B = leftFirst ? LB : RB;
        }
    }
    return hit.tri >= 0;
}

vec3 plThingNormal(RwHit h) {
    vec3 n = normalize(cross(rwW(h.tri + 1).xyz, rwW(h.tri + 2).xyz));
    return normalize(plQuatRotate(rwW(h.inst + 1), n));
}

vec2 plThingLook(int inst) {
    float q = rwW(inst + 2).y;
    float snow = floor(q * 0.5);
    return vec2(snow / 7.0, q - 2.0 * snow);
}

// A point / direction of the scene in the planet's turning frame (metres), and back: the GameObject's frame (as
// Ringgate's axes: its local Z is the spin axis, y) turned by the spin
vec3 plFrameIn(vec3 p, vec3 pos, vec4 rot, float scale, float spin) {
    return transpose(rgRotY(spin)) * rgPointIn(p, pos, rot, 39.3700787 * scale);
}

vec3 plDirIn(vec3 d, vec4 rot, float spin) {
    return transpose(rgRotY(spin)) * rgDirIn(d, rot);
}

vec3 plFrameOut(vec3 p, vec3 pos, vec4 rot, float scale, float spin) {
    return rgPointOut(rgRotY(spin) * p, pos, rot, 39.3700787 * scale);
}

vec3 plDirOut(vec3 d, vec4 rot, float spin) {
    return rgDirOut(rgRotY(spin) * d, rot);
}

// ---------------------------------------------------------------- unrolled: the planet flattened round a point
//
// An azimuthal equidistant map centred on u0 (a direction of the planet's frame), e1 and e2 the tangent axes there: a
// flat point (x, h, z) (metres; h the height over the sea, x and z along e1 and e2) is the sphere point s = |(x, z)|
// round the sphere from u0 towards (x e1 + z e2), at radius R + h. Distances from u0 and directions round it are kept,
// so the ground under u0 is exactly where it was and straight lines out from it are the sphere's great circles; it
// stretches across further off, and ends at the antipode (s = pi R).

struct PlFlat {
    vec3 u0;
    vec3 e1;
    vec3 e2;
};

vec3 plFlatDir(PlFlat m, float R, vec2 xz) {
    float s = length(xz);
    if (s < 1e-6) return m.u0;
    float a = s / R;
    return cos(a) * m.u0 + sin(a) * (m.e1 * xz.x + m.e2 * xz.y) / s;
}

vec3 plFlatToSphere(PlFlat m, float R, vec3 f) {
    return plFlatDir(m, R, f.xz) * (R + f.y);
}

vec3 plSphereToFlat(PlFlat m, float R, vec3 p) {
    float r = length(p);
    vec3 d = p / max(r, 1e-6);
    float c = clamp(dot(d, m.u0), -1.0, 1.0);
    vec3 w = d - m.u0 * c;
    float sw = length(w);
    if (sw < 1e-7) return vec3(0.0, r - R, 0.0);
    w /= sw;
    float s = acos(c) * R;
    return vec3(s * dot(w, m.e1), r - R, s * dot(w, m.e2));
}

// The local frames that match at a sphere point d: on the sphere along the great circle from u0 (tr) and across it (ta),
// on the map out from the centre (rf) and round it (af); up is d there and y on the map
void plFlatBasis(PlFlat m, vec3 d, out vec3 tr, out vec3 ta, out vec3 rf, out vec3 af) {
    float c = clamp(dot(d, m.u0), -1.0, 1.0);
    vec3 w = d - m.u0 * c;
    float sw = length(w);
    if (sw < 1e-6) {
        tr = m.e1;
        ta = m.e2;
        rf = vec3(1.0, 0.0, 0.0);
        af = vec3(0.0, 0.0, 1.0);
        return;
    }
    w /= sw;
    tr = -sw * m.u0 + c * w;
    float cp = dot(w, m.e1);
    float sp = dot(w, m.e2);
    ta = -sp * m.e1 + cp * m.e2;
    rf = vec3(cp, 0.0, sp);
    af = vec3(-sp, 0.0, cp);
}

// A vector of the sphere at sphere point p as one of the map at the matching flat point, and back
vec3 plVecToFlat(PlFlat m, vec3 p, vec3 v) {
    vec3 d = normalize(p);
    vec3 tr, ta, rf, af;
    plFlatBasis(m, d, tr, ta, rf, af);
    return rf * dot(v, tr) + af * dot(v, ta) + vec3(0.0, dot(v, d), 0.0);
}

vec3 plVecToSphere(PlFlat m, vec3 p, vec3 vf) {
    vec3 d = normalize(p);
    vec3 tr, ta, rf, af;
    plFlatBasis(m, d, tr, ta, rf, af);
    return tr * dot(vf, rf) + ta * dot(vf, af) + d * vf.y;
}

// ---------------------------------------------------------------- the planet in pieces (Planet Chunks)
//
// While gPlCut is a Planet Chunk instance (the Starfighter walking on one, or landing), the ground there is only where
// the chunk is: plOnCut(d) tells whether the land at direction d (at the surface) is inside the chunk's cell, and
// plFloor(d) is the floor there (the ground or the sea, as max(plGround(d), 0.0)), or deep down where there is none.

int gPlCut = -1;

bool plInCut(uint c, vec3 p);

bool plOnCut(vec3 d)
{
    return gPlCut < 0 || plInCut(uint(gPlCut), d * plR());
}

// Is a point of the planet's frame inside chunk c's cell?
bool plInCut(uint c, vec3 p)
{
    int n = PlanetChunk_Get_PlaneCount(c);
    for (int k = 0; k < 24; k++) {
        if (k >= n) break;
        vec4 q = k < 16 ? PlanetChunk_Get_Planes(c)[k] : PlanetChunk_Get_Planes2(c)[k - 16];
        if (dot(q.xyz, p) > q.w) return false;
    }
    return true;
}

float plFloor(vec3 d)
{
    return plOnCut(d) ? max(plGround(d), 0.0) : -1e6;
}

#endif
