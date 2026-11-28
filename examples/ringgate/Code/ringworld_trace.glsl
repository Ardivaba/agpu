// Ring world tracer: a Halo-style ring drawn from anywhere, near or far, inside or out. Shared by the Ringworld GPU
// component (Code/Ringworld.glsl) and the Shadertoy test harness (harness/). Ported from Ringgate's Buffer B
// (../shaders/Showcase/ringgate), which in turn is Ring World's (Showcase/ringworld).
//
// The world in the data is flat: a strip of land whose two ends meet, baked from Synty's Sci-Fi packs by bakering.js
// into one float texture (2048 texels wide). Its space: x across the ring (-width/2 .. width/2), y up from its floor,
// z along it (0 .. circumference, wrapping), all metres. A ray is followed in the ring's own space at the camera's
// "foot" (the point of the ring under or around it): x across, y up towards the axis, z along; the axis runs along x at
// height R through z = 0. Near the camera (inside the ring) the land is traced through its models along the ray, cut
// into pieces each mapped back into the flat world; further off, and from outside, the ring is worked out where the
// ray meets the cylinder of its floor, the planes of its walls and the cylinder of its hull, coloured from its map.
// Its air fills the ring (thick near the floor, thinning above).
//
// The includer defines, before including this file:
//   RW_TEXEL(i)          vec4: texel i of the ring's data (texelFetch(tex, ivec2(i & 2047, i >> 11), 0))
//   RW_ATLAS(uv, lod)    vec4: the atlas (sRGB-encoded colours, read as plain unorm), textureLod
// Everything here is prefixed rw / RW_ so it can share a shader with other components.

#define RW_PI 3.14159265
#define RW_TAU 6.28318531
#define RW_INCH 0.0254                // metres per inch (s&box units)
#define RW_SKY_T 1e28                 // hitT at or beyond this (inches) is the sky: SpaceSky draws at 1e29

vec4 rwW(int i) {
    return RW_TEXEL(i);
}

bool rwHaveWorld() {
    return rwW(0).x > 1.5;
}

float rwWater() {
    return rwW(1).w;
}

float rwL() {
    return rwW(2).x;
}

float rwWidth() {
    return rwW(2).y;
}

float rwWallH() {
    return rwW(2).z;
}

// Bent (a ring laying itself out flat, or rolling back up): its radius times gRwScale, only the strip within gRwArc of
// gRwAnchorU along it there (gRwAnchorU < 0: all of it, round), its air times gRwAirK
float gRwScale = 1.0;
float gRwAnchorU = -1.0;
float gRwArc = 1e9;
float gRwAirK = 1.0;
float gRwCamAlong = 0.0;               // (the camera's foot from gRwAnchorU along the strip)

float rwR() {
    return rwW(2).w * gRwScale;
}

// ---------------------------------------------------------------- small helpers

vec3 rwToLinear(vec3 c) {
    return pow(c, vec3(2.2));
}

float rwHashI(ivec2 c) {
    uint h = uint(c.x) * 1597334677u ^ uint(c.y) * 3812015801u;
    h = (h ^ (h >> 16)) * 2246822519u;
    h ^= h >> 13;
    h *= 3266489917u;
    h ^= h >> 16;
    return float(h & 0xffffffu) / 16777215.0;
}

// Value noise standing in for Shadertoy's 256x256 noise texture, sampled with texture(): repeats every 1 unit, 256 cells
float rwNoise2(vec2 p) {
    p = fract(p) * 256.0 - 0.5;
    vec2 fl = floor(p);
    vec2 f = p - fl;
    f = f * f * (3.0 - 2.0 * f);
    ivec2 i = ivec2(fl);
    float a = rwHashI(i & 255);
    float b = rwHashI((i + ivec2(1, 0)) & 255);
    float c = rwHashI((i + ivec2(0, 1)) & 255);
    float d = rwHashI((i + ivec2(1, 1)) & 255);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// ---------------------------------------------------------------- tracing the flat world (as Ring World's Common)

#define RW_K_SOLID 0
#define RW_K_FOLIAGE 2
#define RW_K_TERRAIN 3
#define RW_K_ROCK 5
#define RW_M_ALL 63
#define RW_M_SHADOW 45

float rwPixel = 0.0;                   // the pixel's angular size (radians), for texture mips; 0 for unseen traces

struct RwHit {
    float t;
    int tri;
    int inst;
    vec2 bc;
};

int rwTriKind(int tri) {
    return int(rwW(tri).w + 0.5) & 7;
}

vec2 rwTriUv(int tri, vec2 bc, out float density) {
    int p = int(rwW(tri).w + 0.5);
    density = exp2(float(p >> 4) * 0.25 - 32.0);
    vec4 b = rwW(tri + 1);
    vec4 c = rwW(tri + 2);
    vec4 d = rwW(tri + 3);
    vec2 uv0 = vec2(b.w, c.w);
    return uv0 * (1.0 - bc.x - bc.y) + d.xy * bc.x + d.zw * bc.y;
}

float rwAtlasLod(float density, float t) {
    return clamp(log2(max(density * t * rwPixel, 1e-6)), 0.0, 8.0);
}

vec3 rwTurnY(vec3 v, float c, float s) {
    return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

vec3 rwUnturnY(vec3 v, float c, float s) {
    return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
}

float rwBoxEnter(vec3 mn, vec3 mx, vec3 o, vec3 inv, float far) {
    vec3 ta = (mn - o) * inv;
    vec3 tb = (mx - o) * inv;
    vec3 tn3 = min(ta, tb);
    vec3 tf3 = max(ta, tb);
    float tn = max(max(tn3.x, tn3.y), max(tn3.z, 0.0));
    float tf = min(min(tf3.x, tf3.y), tf3.z);
    return tf >= tn && tn < far ? tn : 1e30;
}

bool rwLeafTriangles(int tri, int count, vec3 lo, vec3 ld, int mask, bool firstHit, int tag, inout RwHit hit) {
    bool found = false;
    for (int q = 0; q < 8; q++) {
        if (q >= count) break;
        int at = tri + 4 * q;
        vec4 T0 = rwW(at);
        int flags = int(T0.w + 0.5);
        if (((mask >> (flags & 7)) & 1) == 0) continue;
        vec3 e1 = rwW(at + 1).xyz;
        vec3 e2 = rwW(at + 2).xyz;
        vec3 pv = cross(ld, e2);
        float det = dot(e1, pv);
        if (abs(det) < 1e-12) continue;
        float id = 1.0 / det;
        vec3 tv = lo - T0.xyz;
        float u = dot(tv, pv) * id;
        if (u < 0.0 || u > 1.0) continue;
        vec3 qv = cross(tv, e1);
        float v = dot(ld, qv) * id;
        if (v < 0.0 || u + v > 1.0) continue;
        float t = dot(e2, qv) * id;
        if (t <= 1e-4 || t >= hit.t) continue;
        hit = RwHit(t, at, tag, vec2(u, v));
        found = true;
        if (firstHit) return true;
    }
    return found;
}

// A model's hierarchy (depth first: an inner node's children are the next node and that one's miss link), nearer
// child first, the other on a small stack with where the ray enters it
bool rwTraceModel(int model, vec3 lo, vec3 ld, int mask, bool firstHit, int tag, inout RwHit hit) {
    bool found = false;
    vec3 linv = 1.0 / vec3(abs(ld.x) > 1e-9 ? ld.x : 1e-9, abs(ld.y) > 1e-9 ? ld.y : 1e-9, abs(ld.z) > 1e-9 ? ld.z : 1e-9);
    vec4 M = rwW(int(rwW(1).x + 0.5) + model);
    int nodeStart = int(M.x + 0.5);
    int triStart = int(M.y + 0.5);
    int stackNode[24];
    float stackT[24];
    int sp = 0;
    vec4 NA = rwW(nodeStart);
    vec4 NB = rwW(nodeStart + 1);
    if (rwBoxEnter(NA.xyz, NB.xyz, lo, linv, hit.t) > 1e29) return false;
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
            NB = rwW(nodeStart + 2 * node + 1);
        }
        if (NB.w >= 0.0) {
            int lp = int(NB.w + 0.5);
            int lfirst = lp / 16;
            if (rwLeafTriangles(triStart + 4 * lfirst, lp - lfirst * 16, lo, ld, mask, firstHit, tag, hit)) {
                found = true;
                if (firstHit) return true;
            }
            node = -1;
            continue;
        }
        int left = node + 1;
        vec4 LA = rwW(nodeStart + 2 * left);
        vec4 LB = rwW(nodeStart + 2 * left + 1);
        int right = int(LA.w + 0.5);
        vec4 RA = rwW(nodeStart + 2 * right);
        vec4 RB = rwW(nodeStart + 2 * right + 1);
        float tl = rwBoxEnter(LA.xyz, LB.xyz, lo, linv, hit.t);
        float tr = rwBoxEnter(RA.xyz, RB.xyz, lo, linv, hit.t);
        if (tl > 1e29 && tr > 1e29) {
            node = -1;
        } else if (tr > 1e29) {
            node = left;
            NB = LB;
        } else if (tl > 1e29) {
            node = right;
            NB = RB;
        } else {
            bool leftFirst = tl <= tr;
            if (sp < 24) {
                stackNode[sp] = leftFirst ? right : left;
                stackT[sp] = leftFirst ? tr : tl;
                sp++;
            }
            node = leftFirst ? left : right;
            NB = leftFirst ? LB : RB;
        }
    }
    return found;
}

// A straight ray through the flat world: the nearest triangle of the kinds in mask nearer than tMax
bool rwTraceWorld(vec3 ro, vec3 rd, float tMax, int mask, bool firstHit, out RwHit hit) {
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
                int inst = instStart + 2 * (first + k);
                vec4 I0 = rwW(inst);
                vec4 I1 = rwW(inst + 1);
                vec3 lo = rwUnturnY(ro - I0.xyz, I1.x, I1.y) / I0.w;
                vec3 ld = rwUnturnY(rd, I1.x, I1.y) / I0.w;
                if (rwTraceModel(int(I1.z + 0.5), lo, ld, mask, firstHit, inst, hit) && firstHit) return true;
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

vec3 rwHitNormal(RwHit h) {
    vec3 n = normalize(cross(rwW(h.tri + 1).xyz, rwW(h.tri + 2).xyz));
    vec4 I1 = rwW(h.inst + 1);
    return normalize(rwTurnY(n, I1.x, I1.y));
}

// ---------------------------------------------------------------- the flat world <-> ring space at the foot

vec3 rwWorldToRing(vec3 w, float z0) {
    float r0 = rwR();
    float th = (w.z - z0) / r0;
    float r = r0 - w.y;
    return vec3(w.x, r0 - r * cos(th), r * sin(th));
}

vec3 rwRingToWorld(vec3 p, float z0) {
    float r0 = rwR();
    float th = atan(p.z, r0 - p.y);
    return vec3(p.x, r0 - length(vec2(p.z, r0 - p.y)), z0 + th * r0);
}

vec3 rwDirToRing(vec3 v, float th) {
    float c = cos(th);
    float s = sin(th);
    return vec3(v.x, v.y * c + v.z * s, -v.y * s + v.z * c);
}

vec3 rwDirToWorld(vec3 v, float th) {
    float c = cos(th);
    float s = sin(th);
    return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
}

float rwWrapZ(float z) {
    float l = rwL();
    return z - l * floor(z / l);
}

// The ring's map: colour (linear) and height at (x across, z along), level 0 (finest) to 2, filtered
vec4 rwMapTexel(int level, int i, int j) {
    vec4 m = rwW(3);
    int mw = int(m.y + 0.5);
    int mh = int(m.z + 0.5);
    int start = int(m.x + 0.5);
    for (int k = 0; k < 2; k++) {
        if (k >= level) break;
        start += mw * mh;
        mw = mw / 4;
        mh = max(mh / 4, 1);
    }
    i = i - mw * int(floor(float(i) / float(mw)));
    j = clamp(j, 0, mh - 1);
    return rwW(start + j * mw + i);
}

vec4 rwMapAt(int level, float x, float z) {
    vec4 m = rwW(3);
    float scale = level == 0 ? 1.0 : (level == 1 ? 0.25 : 0.0625);
    float mw = floor(m.y * scale + 0.5);
    float mh = max(floor(m.z * scale + 0.5), 1.0);
    vec2 p = vec2(rwWrapZ(z) / rwL() * mw, (x / rwWidth() + 0.5) * mh) - 0.5;
    vec2 f = fract(p);
    ivec2 i = ivec2(floor(p));
    return mix(mix(rwMapTexel(level, i.x, i.y), rwMapTexel(level, i.x + 1, i.y), f.x),
               mix(rwMapTexel(level, i.x, i.y + 1), rwMapTexel(level, i.x + 1, i.y + 1), f.x), f.y);
}

vec4 rwBiomeAt(float z) {
    vec4 hd = rwW(5);
    int start = int(hd.x + 0.5);
    int n = int(hd.y + 0.5);
    float blend = hd.z;
    float l = rwL();
    z = rwWrapZ(z);
    vec4 acc = vec4(0.0);
    float sum = 0.0;
    for (int i = 0; i < 16; i++) {
        if (i >= n) break;
        vec4 s = rwW(start + 2 * i);
        float a = z - s.x;
        float b = s.y - z;
        a -= l * floor(a / l + 0.5);
        b -= l * floor(b / l + 0.5);
        float w = smoothstep(-blend, blend, a) * smoothstep(-blend, blend, b);
        if (w > 0.0) {
            acc += w * vec4(rwW(start + 2 * i + 1).rgb, s.z);
            sum += w;
        }
    }
    return acc / max(sum, 1e-4);
}

vec2 rwInstanceLook(int inst) {
    float q = rwW(inst + 1).w;
    float snow = floor(q * 0.5);
    return vec2(snow / 7.0, q - 2.0 * snow);
}

// ---------------------------------------------------------------- drawing the ring (as Ringgate's Buffer B)

#define RW_NEAR_ARC 1950.0             // how far round the ring the land is traced; past it, the map
#define RW_SEAM 450.0                  // over the last this much, the traced land fades into the map's
#define RW_PIECE 130.0                 // the first straight piece of a bent ray (longer further off)
#define RW_LAND_TOP 200.0              // nothing stands higher than this over the floor
#define RW_AIR_H 1200.0                // the air's scale height
#define RW_AIR_K (1.0 / 4000.0)        // its density at the floor (per metre)
#define RW_HULL 40.0                   // the floor is this thick: the hull is underneath
#define RW_SNOW vec3(0.78, 0.8, 0.85)

float rwZ0;                            // where the camera's foot is along the ring
vec3 rwSun;                            // towards the sun, ring space at the foot
vec3 rwSunCol;                         // the sunlight (linear, intensity included)
vec3 rwSpaceCol;                       // what reflections see of space (cheap)

float rwCylinder(vec3 ro, vec3 rd, float r, bool second) {
    vec2 o = vec2(ro.z, rwR() - ro.y);
    vec2 d = vec2(rd.z, -rd.y);
    float a = dot(d, d);
    if (a < 1e-10) return -1.0;
    float b = dot(o, d);
    float c = dot(o, o) - r * r;
    float disc = b * b - a * c;
    if (disc < 0.0) return -1.0;
    float s = sqrt(disc);
    float t = second ? (-b + s) / a : (-b - s) / a;
    return t > 0.0 ? t : -1.0;
}

float rwHeight(vec3 p) {
    return rwR() - length(vec2(p.z, rwR() - p.y));
}

vec3 rwUp(vec3 p) {
    return normalize(vec3(0.0, rwR() - p.y, -p.z));
}

float rwAngle(vec3 p) {
    return atan(p.z, rwR() - p.y);
}

// Within the strip (bent: gRwArc of its anchor; else always): a point of ring space at the camera's foot
bool rwInArc(vec3 p) {
    return abs(gRwCamAlong + rwAngle(p) * rwR()) <= gRwArc;
}

// What the ring shows along a ray beyond nearArc (for the floor): 0 nothing, 1 floor, 2 wall, 3 hull
int rwRingHit(vec3 ro, vec3 rd, float nearArc, out float t, out float side) {
    t = 1e9;
    side = 0.0;
    int what = 0;
    float hw = rwWidth() * 0.5;
    float tf = rwCylinder(ro, rd, rwR(), true);
    if (tf > 0.0) {
        vec3 p = ro + rd * tf;
        if (abs(p.x) <= hw && abs(rwAngle(p)) * rwR() > nearArc && rwInArc(p)) {
            t = tf;
            what = 1;
        }
    }
    if (rwHeight(ro) < -RW_HULL) {
        float th = rwCylinder(ro, rd, rwR() + RW_HULL, false);
        if (th > 0.0 && th < t && abs(ro.x + rd.x * th) <= hw && rwInArc(ro + rd * th)) {
            t = th;
            what = 3;
        }
    }
    if (abs(rd.x) > 1e-6) {
        for (int k = 0; k < 2; k++) {
            float sd = k == 0 ? -1.0 : 1.0;
            float tw = (sd * hw - ro.x) / rd.x;
            if (tw > 0.0 && tw < t) {
                float h = rwHeight(ro + rd * tw);
                if (h <= rwWallH() && h >= -RW_HULL && rwInArc(ro + rd * tw)) {
                    t = tw;
                    side = rd.x > 0.0 ? 1.0 : -1.0;
                    what = 2;
                }
            }
        }
    }
    return what;
}

vec3 rwSkyLight(vec3 n, vec3 up) {
    float day = clamp(dot(up, rwSun) * 2.0 + 0.3, 0.0, 1.0);
    vec3 skyL = mix(vec3(0.07, 0.085, 0.13), vec3(0.22, 0.30, 0.42), day);
    return skyL * (0.6 + 0.4 * dot(n, up));
}

vec3 rwFarFloorLevel(int level, vec3 p, vec3 rd, float z, float th, out vec4 m) {
    m = rwMapAt(level, p.x, z);
    vec3 up = rwUp(p);
    float water = rwWater();
    float du = level == 0 ? 8.0 : (level == 1 ? 32.0 : 128.0);
    float dv = level == 0 ? 5.0 : (level == 1 ? 20.0 : 80.0);
    float hu = rwMapAt(level, p.x, z + du).a - m.a;
    float hv = rwMapAt(level, p.x + dv, z).a - m.a;
    vec3 along = rwDirToRing(vec3(0.0, 0.0, 1.0), th);
    vec3 n = normalize(up - along * (hu / du) * 0.7 - vec3(1.0, 0.0, 0.0) * (hv / dv) * 0.7);
    vec3 land = m.rgb * (rwSunCol * max(dot(n, rwSun), 0.0) + rwSkyLight(n, up));
    vec3 r = reflect(rd, up);
    vec3 wet = vec3(0.012, 0.03, 0.05) + rwSunCol * pow(max(dot(r, rwSun), 0.0), 300.0) * 2.0 * smoothstep(-0.05, 0.05, dot(up, rwSun))
        + rwSkyLight(up, up) * 0.3;
    return mix(land, wet, smoothstep(water + 0.25, water - 0.35, m.a));
}

vec3 rwFarFloor(vec3 ro, vec3 rd, float t) {
    vec3 p = ro + rd * t;
    float th = rwAngle(p);
    float z = rwZ0 + th * rwR();
    vec3 up = rwUp(p);
    float lv = smoothstep(1400.0, 2200.0, t) + smoothstep(4600.0, 6400.0, t);
    int l0 = int(floor(min(lv, 1.999)));
    vec4 m;
    vec3 col = rwFarFloorLevel(l0, p, rd, z, th, m);
    float f = lv - float(l0);
    if (f > 0.001 && l0 < 2) {
        vec4 m1;
        col = mix(col, rwFarFloorLevel(l0 + 1, p, rd, z, th, m1), f);
    }
    // at night the colony shows its lights (on its streets and roofs: the grey of the map there)
    float night = smoothstep(0.1, -0.15, dot(up, rwSun));
    vec4 lights = rwW(4);
    if (night > 0.0 && lights.y > lights.x) {
        float zc = rwWrapZ(z);
        float city = smoothstep(lights.x - 50.0, lights.x + 50.0, zc) * smoothstep(lights.y + 50.0, lights.y - 50.0, zc)
                   * smoothstep(lights.z + 10.0, lights.z - 10.0, abs(p.x));
        float grey = 1.0 - smoothstep(0.02, 0.06, max(m.r, max(m.g, m.b)) - min(m.r, min(m.g, m.b)));
        vec2 cell = floor(vec2(z, p.x) / vec2(14.0, 10.0));
        float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
        float each = mix(step(0.55, h), 0.45, smoothstep(250.0, 900.0, t));
        col += vec3(1.0, 0.7, 0.35) * city * grey * night * each * 0.6;
    }
    return col;
}

vec3 rwFarWall(vec3 ro, vec3 rd, float t, float side) {
    vec3 p = ro + rd * t;
    float h = rwHeight(p);
    float z = rwZ0 + rwAngle(p) * rwR();
    vec3 n = vec3(-side, 0.0, 0.0);
    vec3 up = rwUp(p);
    vec2 panel = vec2(z / 24.0, h / 8.0);
    vec2 f = abs(fract(panel) - 0.5);
    float seams = smoothstep(0.47, 0.5, max(f.x, f.y));
    float shade = 0.85 + 0.15 * fract(sin(dot(floor(panel), vec2(7.1, 3.7))) * 917.3);
    vec3 alb = vec3(0.13, 0.145, 0.16) * shade * (1.0 - seams * 0.6);
    vec3 col = alb * (rwSunCol * max(dot(n, rwSun), 0.0) + rwSkyLight(n, up) * (h > 0.0 ? 1.0 : 0.3));
    float lights = smoothstep(1.2, 0.0, abs(h - rwWallH() + 2.0)) * step(0.7, fract(z / 12.0));
    col += vec3(0.5, 0.8, 1.0) * lights * 1.5;
    return col;
}

vec3 rwFarHull(vec3 ro, vec3 rd, float t) {
    vec3 p = ro + rd * t;
    vec3 n = -rwUp(p);
    float z = rwZ0 + rwAngle(p) * rwR();
    vec2 panel = vec2(z / 60.0, p.x / 20.0);
    vec2 f = abs(fract(panel) - 0.5);
    float seams = smoothstep(0.46, 0.5, max(f.x, f.y));
    float shade = 0.8 + 0.25 * fract(sin(dot(floor(panel), vec2(7.1, 3.7))) * 917.3);
    vec3 alb = vec3(0.1, 0.105, 0.115) * shade * (1.0 - seams * 0.5);
    vec3 col = alb * (rwSunCol * max(dot(n, rwSun), 0.0) + vec3(0.015, 0.017, 0.022));
    float lights = step(0.85, fract(z / 40.0)) * smoothstep(3.0, 0.5, abs(abs(p.x) - rwWidth() * 0.5 + 10.0));
    col += vec3(1.0, 0.72, 0.4) * lights * 0.9;
    return col;
}

// The ring's air along the ray up to t: its glow, and in trans how much gets through. From inside the ring the air
// reaches some way over the walls (your sky); from outside it is a thin haze between them.
vec3 rwAirGlow(vec3 ro, vec3 rd, float t, out float trans) {
    float within = smoothstep(rwWidth() * 0.5 + 1500.0, rwWidth() * 0.5 + 50.0, abs(ro.x)) * smoothstep(-RW_HULL - 800.0, -RW_HULL, rwHeight(ro));
    float spill = mix(20.0, 400.0, within);
    float thick = mix(0.3, 1.0, within);
    trans = 1.0;
    float r = rwR();
    float t0 = 0.0;
    float t1 = min(t, 60000.0);
    vec2 o = vec2(ro.z, r - ro.y);
    vec2 dd = vec2(rd.z, -rd.y);
    float a = dot(dd, dd);
    float b = dot(o, dd);
    float c = dot(o, o) - (r + 20.0) * (r + 20.0);
    float disc = b * b - a * c;
    if (a < 1e-10 || disc < 0.0) return vec3(0.0);
    float s = sqrt(disc);
    t0 = max(t0, (-b - s) / a);
    t1 = min(t1, (-b + s) / a);
    float hw = rwWidth() * 0.5 + spill * 4.0;
    if (abs(rd.x) > 1e-6) {
        float ta = (-hw - ro.x) / rd.x;
        float tb = (hw - ro.x) / rd.x;
        t0 = max(t0, min(ta, tb));
        t1 = min(t1, max(ta, tb));
    } else if (abs(ro.x) > hw) {
        return vec3(0.0);
    }
    if (t1 <= t0) return vec3(0.0);
    vec3 glow = vec3(0.0);
    float dt = (t1 - t0) / 16.0;
    vec3 sunTint = normalize(rwSunCol + 0.5) * 1.5;
    for (int i = 0; i < 16; i++) {
        vec3 p = ro + rd * (t0 + dt * (float(i) + 0.5));
        float h = rwHeight(p);
        float dens = RW_AIR_K * gRwAirK * thick * exp(-max(h, 0.0) / RW_AIR_H) * dt * smoothstep(-20.0, 0.0, h)
                   * exp(-max(abs(p.x) - rwWidth() * 0.5, 0.0) / spill);
        vec3 up = rwUp(p);
        float day = clamp(dot(up, rwSun) * 2.5 + 0.25, 0.0, 1.0);
        float toward = pow(max(dot(rd, rwSun), 0.0), 8.0);
        vec3 lit = mix(vec3(0.012, 0.018, 0.035), vec3(0.36, 0.56, 0.95) * sunTint + vec3(0.9, 0.7, 0.45) * toward, day);
        float al = 1.0 - exp(-dens);
        glow += trans * al * lit;
        trans *= 1.0 - al;
    }
    return glow;
}

// What reflections see: the ring from its map, or space (dark, the sun's glint)
vec3 rwFarView(vec3 ro, vec3 rd, float nearArc) {
    float t;
    float side;
    int what = rwRingHit(ro, rd, nearArc, t, side);
    vec3 col;
    if (what == 1) col = rwFarFloor(ro, rd, t);
    else if (what == 2) col = rwFarWall(ro, rd, t, side);
    else if (what == 3) col = rwFarHull(ro, rd, t);
    else {
        col = rwSpaceCol + rwSunCol * pow(max(dot(rd, rwSun), 0.0), 2000.0) * 8.0;
        t = 1e9;
    }
    float tr;
    vec3 glow = rwAirGlow(ro, rd, t, tr);
    return col * tr + glow;
}

vec3 rwSunAt(float z) {
    return rwDirToWorld(rwSun, (z - rwZ0) / rwR());
}

vec3 rwNearSurface(vec3 wo, vec3 wd, RwHit h, float tView) {
    vec3 p = wo + wd * h.t;
    int kind = rwTriKind(h.tri);
    vec3 n = rwHitNormal(h);
    if (dot(n, wd) > 0.0) n = -n;
    vec4 biome = rwBiomeAt(p.z);
    vec4 m = rwMapAt(0, p.x, p.z);
    float fine = 1.0 - smoothstep(60.0, 220.0, tView);
    float detail = mix(0.92, 0.72 + 0.5 * rwNoise2(p.xz * 0.19) * rwNoise2(p.zx * 0.047 + 0.4), fine);
    vec3 albedo;
    vec3 emit = vec3(0.0);
    float occl = 1.0;
    if (kind == RW_K_TERRAIN) {
        float g1 = rwNoise2(p.xz * 0.013 + 0.17);
        float g2 = rwNoise2(p.zx * 0.061 + 0.53);
        vec3 tint = mix(vec3(1.08, 1.0, 0.84), vec3(0.82, 0.98, 1.08), smoothstep(0.3, 0.7, g1));
        albedo = m.rgb * mix(vec3(1.0), tint * (0.82 + 0.36 * g2), fine * 0.9 + 0.1) * detail;
        albedo = mix(albedo, biome.rgb * detail, smoothstep(0.8, 0.66, n.y));
        albedo *= mix(1.0, 0.7, smoothstep(rwWater() + 0.6, rwWater() + 0.05, p.y));
    } else if (kind == RW_K_ROCK) {
        float strata = rwNoise2(vec2(p.y * 0.21, (p.x + p.z) * 0.004));
        albedo = biome.rgb * (0.72 + 0.5 * strata) * detail;
        float top = smoothstep(0.72, 0.92, n.y);
        albedo = mix(albedo, m.rgb * 0.85, top * 0.55 * (1.0 - biome.a));
        albedo = mix(albedo, RW_SNOW, top * biome.a);
        occl = mix(0.6, 1.0, smoothstep(-0.5, 3.0, p.y - m.a));
    } else {
        float dens;
        vec2 uv = rwTriUv(h.tri, h.bc, dens);
        albedo = rwToLinear(RW_ATLAS(uv, rwAtlasLod(dens, tView)).rgb);
        vec2 look = rwInstanceLook(h.inst);
        albedo *= 0.86 + 0.28 * look.y;
        albedo = mix(albedo, m.rgb, kind == RW_K_FOLIAGE ? smoothstep(80.0, 300.0, tView) : smoothstep(700.0, 1600.0, tView) * 0.7);
        albedo = mix(albedo, RW_SNOW, look.x * smoothstep(0.45, 0.8, n.y));
        // the Forerunners' lines of light (the teal of the alien ruins), brighter at night
        if (albedo.g > 0.3 && albedo.b > 0.26 && albedo.r < 0.09) emit = albedo * 1.6;
        occl = mix(0.55, 1.0, smoothstep(0.0, 2.5, p.y - m.a));
    }
    vec3 sun = rwSunAt(p.z);
    float ndl = dot(n, sun);
    float sh = 1.0;
    float shadowFar = smoothstep(240.0, 170.0, tView);
    if (ndl > 0.0 && shadowFar > 0.0) {
        RwHit hs;
        if (rwTraceWorld(p + n * 0.03, sun, 90.0, RW_M_SHADOW, true, hs)) sh = 1.0 - shadowFar;
    }
    float day = clamp(sun.y * 2.0 + 0.3, 0.0, 1.0);
    vec3 skyL = mix(vec3(0.07, 0.085, 0.13), vec3(0.2, 0.29, 0.44), day) * (0.55 + 0.45 * n.y);
    skyL += m.rgb * vec3(0.9, 1.0, 0.8) * 0.35 * day * clamp(-n.y * 0.5 + 0.5, 0.0, 1.0) * 0.6;
    float night = 1.0 - day;
    return albedo * (rwSunCol * max(ndl, 0.0) * sh + skyL * occl) + emit * (0.4 + 2.5 * night);
}

vec3 rwNearWater(vec3 pWorld, vec3 rdView, float tView, float time) {
    vec2 q = pWorld.xz;
    float h0 = rwNoise2(q * 0.05 + time * 0.004) + rwNoise2(q * 0.13 - time * 0.006) * 0.5;
    float hx = rwNoise2((q + vec2(0.1, 0.0)) * 0.05 + time * 0.004) + rwNoise2((q + vec2(0.1, 0.0)) * 0.13 - time * 0.006) * 0.5;
    float hz = rwNoise2((q + vec2(0.0, 0.1)) * 0.05 + time * 0.004) + rwNoise2((q + vec2(0.0, 0.1)) * 0.13 - time * 0.006) * 0.5;
    float fade = 1.0 / (1.0 + tView * 0.03);
    vec3 nW = normalize(vec3(-(hx - h0) * 2.0 * fade, 1.0, -(hz - h0) * 2.0 * fade));
    float th = (pWorld.z - rwZ0) / rwR();
    vec3 nV = rwDirToRing(nW, th);
    vec3 pV = rwWorldToRing(pWorld, rwZ0);
    vec3 rr = reflect(rdView, nV);
    vec3 refl = rwFarView(pV + nV * 0.05, rr, 0.0);
    float cosi = max(dot(-rdView, nV), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - cosi, 5.0);
    return mix(vec3(0.01, 0.025, 0.035), refl, fres * 0.9 + 0.08);
}

// The land near the camera along the bent ray, up to tMax: 0 nothing, 1 a surface, 2 water
int rwTraceNear(vec3 ro, vec3 rd, float tMax, out RwHit h, out vec3 wo, out vec3 wd, out float tView) {
    h = RwHit(1e9, -1, -1, vec2(0.0));
    wo = vec3(0.0);
    wd = vec3(0.0, 0.0, 1.0);
    tView = tMax;
    float water = rwWater();
    float t = 0.0;
    if (rwHeight(ro) > RW_LAND_TOP) {
        t = rwCylinder(ro, rd, rwR() - RW_LAND_TOP, true);
        if (t < 0.0) return 0;
    }
    for (int k = 0; k < 24; k++) {
        if (t >= tMax) break;
        float t1 = min(t + RW_PIECE + t * 0.06, tMax);
        vec3 w0 = rwRingToWorld(ro + rd * t, rwZ0);
        vec3 w1 = rwRingToWorld(ro + rd * t1, rwZ0);
        if (abs(gRwCamAlong + w0.z - rwZ0) > gRwArc) break;
        vec3 d = w1 - w0;
        float len = length(d);
        if (len > 1e-4) {
            d /= len;
            RwHit hh;
            bool hit = rwTraceWorld(w0, d, len, RW_M_ALL, false, hh);
            float tw = d.y < -1e-5 && w0.y > water ? (water - w0.y) / d.y : 1e9;
            if (tw < 1e8 && abs(w0.x + d.x * tw) > rwWidth() * 0.5) tw = 1e9;
            if (tw < (hit ? hh.t : len)) {
                wo = w0 + d * tw;
                wd = d;
                tView = t + tw / len * (t1 - t);
                return 2;
            }
            if (hit) {
                h = hh;
                wo = w0;
                wd = d;
                tView = t + hh.t / len * (t1 - t);
                return 1;
            }
            if ((w1.y > RW_LAND_TOP && d.y > 0.0) || abs(w1.z - rwZ0) > RW_NEAR_ARC) break;
            if (abs(w1.x) > rwWidth() * 0.5 + 5.0 && d.x * w1.x > 0.0) break;
        }
        t = t1;
    }
    return 0;
}

// The ring along a ray from the camera at ring coordinates c (x across, height, along; metres), direction rd in ring
// space at its foot, up to tMax metres: the light it adds (the ring if hit, through its air; else its air's glow), in
// trans how much of what's behind shows (0 if hit), in tHit how far (metres)
vec3 rwLook(vec3 c, vec3 rd, float tMax, float time, out float trans, out float tHit) {
    trans = 1.0;
    tHit = 1e9;
    vec3 ro = vec3(c.x, c.y, 0.0);
    bool doNear = c.y > -RW_HULL && c.y < rwR() - 1.0 && abs(c.x) < rwWidth() * 0.5 + 2500.0;
    float tFar;
    float wside;
    int farKind = rwRingHit(ro, rd, doNear ? RW_NEAR_ARC : 0.0, tFar, wside);
    if (farKind > 0 && tFar > tMax) farKind = 0;
    vec3 col = vec3(0.0);
    float tSurf = 1e9;
    int nearKind = 0;
    if (doNear) {
        RwHit h;
        vec3 wo;
        vec3 wd;
        float tView;
        nearKind = rwTraceNear(ro, rd, min(farKind > 0 ? tFar : 3.0 * RW_NEAR_ARC, tMax), h, wo, wd, tView);
        if (nearKind > 0) {
            col = nearKind == 1 ? rwNearSurface(wo, wd, h, tView) : rwNearWater(wo, rd, tView, time);
            float arc = abs((nearKind == 1 ? wo.z + wd.z * h.t : wo.z) - rwZ0);
            float toFar = smoothstep(RW_NEAR_ARC - RW_SEAM, RW_NEAR_ARC, arc);
            if (toFar > 0.0) {
                float tf = rwCylinder(ro, rd, rwR(), true);
                if (tf > 0.0 && abs(ro.x + rd.x * tf) <= rwWidth() * 0.5) col = mix(col, rwFarFloor(ro, rd, tf), toFar);
            }
            tSurf = tView;
        }
    }
    if (nearKind == 0 && farKind > 0) {
        col = farKind == 1 ? rwFarFloor(ro, rd, tFar) : (farKind == 2 ? rwFarWall(ro, rd, tFar, wside) : rwFarHull(ro, rd, tFar));
        tSurf = tFar;
    }
    float tr;
    vec3 glow = rwAirGlow(ro, rd, min(tSurf, tMax), tr);
    if (tSurf < 1e8) {
        trans = 0.0;
        tHit = tSurf;
        return col * tr + glow;
    }
    trans = tr;
    return glow;
}

// ---------------------------------------------------------------- the entry point, in s&box space
//
// The ring's placement (s&box conventions: inches, X forward, Y left, Z up), from its GameObject:
//   centre   = pos (the ring's axis passes through it)
//   axis     = the GameObject's local Y (left/right): the ring stands up like a wheel facing local Y
//   bottom   = local -Z: with an unrotated GameObject the land at the ring's lowest point faces up (+Z), and walking
//              along the ring there goes forward (+X), across it is right/left (-Y/+Y)
//   size     = the data's own (radius ~2546 m, 320 m wide, 100 m walls) times scale
// The flat world's (x across, y up, z along) at the ring's lowest point maps to s&box (-Y, +Z, +X) = (right, up,
// forward). The ring turns about its axis once every dayLength seconds (0: it stands still), against a fixed sun.
//
// ro, rd: the view ray (inches, rd normalised). hitT: in, the nearest distance drawn so far (inches); color: in, what is
// drawn so far. Returns true if it changed the pixel; if hitT changed too, the ring's surface is there.

vec3 rwQuatRotate(vec4 q, vec3 v) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}

bool rwRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color,
                   vec3 pos, vec4 rot, float scale, float dayLength, float time,
                   vec3 sunDir, vec3 sunCol, float pixelAngle) {
    if (!rwHaveWorld()) return false;
    float k = RW_INCH / max(scale, 1e-6);          // metres of the data per inch of the scene
    vec3 A = rwQuatRotate(rot, vec3(0.0, -1.0, 0.0));   // across (+x of the data)
    vec3 E0 = rwQuatRotate(rot, vec3(0.0, 0.0, -1.0));  // out from the axis to the ring's lowest point
    vec3 E1 = rwQuatRotate(rot, vec3(1.0, 0.0, 0.0));   // along the ring there (+z of the data)
    // the camera in the ring's terms: across, height over the floor, along the ring; and the angle round the axis
    vec3 q = (ro - pos) * k;
    // nowhere near the ring (its floor, hull and the air past its walls): nothing to draw
    {
        float rb = length(vec2(rwR() + RW_HULL + 20.0, rwWidth() * 0.5 + 1700.0));
        float b = dot(q, rd);
        float c = dot(q, q) - rb * rb;
        if (c > 0.0 && (b > 0.0 || b * b < c)) return false;
    }
    float xa = dot(q, A);
    vec3 rad = q - A * xa;
    float theta = atan(dot(rad, E1), dot(rad, E0));
    float R = rwR();
    float spin = dayLength > 0.0 ? time * RW_TAU / dayLength : 0.0;
    float u = (theta - spin) * R;
    u -= rwL() * floor(u / rwL());
    vec3 c = vec3(xa, R - length(rad), u);
    // the frame at the foot: across, up (towards the axis), along
    vec3 rho = cos(theta) * E0 + sin(theta) * E1;
    vec3 X = A;
    vec3 U = -rho;
    vec3 F = -sin(theta) * E0 + cos(theta) * E1;
    vec3 rdR = vec3(dot(rd, X), dot(rd, U), dot(rd, F));
    vec3 L = normalize(sunDir);
    rwZ0 = c.z;
    if (gRwAnchorU >= 0.0) {
        gRwCamAlong = c.z - gRwAnchorU;
        gRwCamAlong -= rwL() * floor(gRwCamAlong / rwL() + 0.5);
    }
    rwSun = vec3(dot(L, X), dot(L, U), dot(L, F));
    rwSunCol = sunCol;
    rwSpaceCol = vec3(0.002, 0.0025, 0.004);
    rwPixel = pixelAngle;
    float trans;
    float tHit;
    float tMax = min(hitT * k, 1e9);
    vec3 col = rwLook(c, rdR, tMax, time, trans, tHit);
    if (trans < 0.001) {
        color = col;
        hitT = tHit / k;
        return true;
    }
    if (dot(col, vec3(1.0)) < 1e-6) return false;
    // only the air: over what is behind. Over the sky (drawn at RW_SKY_T or further) a daylit sky hides the stars,
    // not the sun.
    vec3 behind = color;
    if (hitT >= RW_SKY_T) {
        float dim = exp(-dot(col, vec3(0.3, 0.5, 0.2)) * 30.0);
        vec3 bright = max(behind - 1.5, 0.0);
        behind = bright + (behind - bright) * dim;
    }
    color = behind * trans + col;
#ifdef SG_RENDER_PIXEL
    sgAttenuateBehind(vec3(trans));       // and what a lens behind the air lets through
#endif
    return true;
}
