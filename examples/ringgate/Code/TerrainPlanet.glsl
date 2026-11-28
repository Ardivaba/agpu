//@ title "Terrain Planet"
//@ category "Ringgate"
//@ icon "landscape"
//@ description "Ringgate's walkable planet, a real sphere 1.3 km in radius from its baked data: continents and seas, ice caps, forests, deserts, mountains, a capital city with a spaceport, its things traced through their hierarchy near the camera, its map from far off, its sea and air. Its spin axis is the GameObject's local Z; the Starfighter can land on it."

#include "rg_common.glsl"
#include "rg_view.glsl"

[Property, Title("Planet data")] DataTexture World = "Assets/ringdata/planet.bin";
[Property, Wrap("clamp")] Texture Atlas = "Assets/ringdata/ringworld_atlas.png";
[Property, Range(0, 7200), Title("Day length (s, 0 = still)")] float DayLength = 1200.0;
[Property, Title("Star (lights it)")] Entity Star;
[Property, Color] vec3 SunColor = vec3(1.0, 0.8, 0.6);
[Property, Range(0, 10)] float SunIntensity = 2.5;
[State] vec4 Broken = vec4(-1.0, 0.0, 0.0, 0.0);   // when it went to pieces (the clock; -1 whole): its Planet Chunks take over
[State] vec4 Blast;                                 // where it was hit (its frame at the time, metres), how hard
[Local] vec4 Debris0[16];                           // the debris flung out: direction x how deep it starts (of the radius), speed (m/s)
[Local] vec4 Debris1[16];
[Local] vec4 Debris2[16];

#include "planet_look.glsl"

// Blown to pieces (a player's planet buster missile, or K for testing; Weapons.gs): from the next tick its Planet
// Chunks (PlanetChunk.glsl) fly apart and draw it; it draws only the dust and the debris
[Rpc(Host)] void Shatter(vec3 at, float strength)
{
    if (Broken.x >= 0.0) return;
    Broken.x = rgClock() + 0.05;
    Blast = vec4(at, strength);
}

float tpHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

void OnStart()
{
    for (int i = 0; i < 48; i++) {
        float fi = float(i);
        vec3 dir = normalize(vec3(tpHash(fi * 1.7 + 0.3), tpHash(fi * 2.3 + 1.1), tpHash(fi * 3.1 + 2.7)) - 0.5);
        vec4 v = vec4(dir * (0.75 + 0.3 * tpHash(fi * 5.3)), 25.0 + 70.0 * tpHash(fi * 4.9 + 0.7));
        if (i < 16) Debris0[i] = v;
        else if (i < 32) Debris1[i - 16] = v;
        else Debris2[i - 32] = v;
    }
}

// After it went to pieces: the flash where it was hit, a shell of dust spreading and thinning, and hot debris flying
// out and cooling (o, d: the ray from the planet's centre, metres, scene axes; age in seconds)
bool shatterFx(vec3 o, vec3 d, inout float hitT, inout vec3 color, float k, float age)
{
    float R = plR();
    float tMax = hitT * k;
    float reach = R * 1.15 + 90.0 * age + 60.0;
    float t0;
    float t1;
    if (!sphereSpan(o, d, reach, t0, t1) || t0 > tMax) return false;
    vec3 add_ = vec3(0.0);
    // the flash
    vec3 bp = plDirOut(Blast.xyz, Rotation, DayLength > 0.0 ? Broken.x * RG_TAU / DayLength : 0.0);
    {
        float tb = clamp(dot(bp - o, d), 0.0, tMax);
        float m = length(o + d * tb - bp);
        float w = 150.0 + 900.0 * (1.0 - exp(-age * 2.0));
        add_ += vec3(1.0, 0.8, 0.55) * 30.0 * exp(-age * 2.5) * exp(-m * m / (w * w));
    }
    // the dust: a shell from 0.85 R out to its front, its density falling as it spreads; lit by the star
    float front = R * 1.02 + 55.0 * age;
    float s0;
    float s1;
    float tau = 0.0;
    if (sphereSpan(o, d, front, s0, s1)) {
        float a0 = max(s0, 0.0);
        float a1 = min(s1, tMax);
        float i0;
        float i1;
        float inner = 0.0;
        if (sphereSpan(o, d, R * 0.85, i0, i1)) inner = max(min(i1, a1) - max(i0, a0), 0.0);
        float chord = max(a1 - a0 - inner, 0.0);
        // (lumpy: the noise at three points along the chord)
        float lump = 0.0;
        for (int j = 0; j < 3; j++) {
            vec3 q = o + d * mix(a0, a1, 0.2 + 0.3 * float(j));
            lump += smoothstep(0.35, 0.9, rgNoise(q * 0.0035 + age * 0.015) * 0.7 + rgNoise(q * 0.011) * 0.4);
        }
        tau = chord * 0.00035 * lump * exp(-age / 40.0) * (R * 1.02 / front) * (R * 1.02 / front);
    }
    float tr = exp(-tau);
    vec3 dust = vec3(0.32, 0.26, 0.2) * (gPSunCol * 0.6 + vec3(0.05)) + vec3(1.0, 0.35, 0.08) * 0.6 * exp(-age / 12.0);
    // the debris: rocks flung out, glowing hot at first
    float px = max(sgPixelAngle, 1e-5);
    for (int i = 0; i < 48; i++) {
        vec4 v = i < 16 ? Debris0[i] : (i < 32 ? Debris1[i - 16] : Debris2[i - 32]);
        float speed = v.w;
        vec3 c = v.xyz * (R + speed * age * inversesqrt(dot(v.xyz, v.xyz)));
        float tc = dot(c - o, d);
        if (tc < 0.0 || tc > tMax) continue;
        float m = length(o + d * tc - c);
        float size = 4.0 + 10.0 * fract(speed * 0.37);
        float w = max(size, px * tc * 1.2);
        if (m > w * 3.0) continue;
        float heat = exp(-age / (8.0 + 20.0 * fract(speed * 0.71)));
        add_ += (mix(vec3(0.25, 0.22, 0.2) * gPSunCol * 0.4, vec3(1.0, 0.45, 0.1) * 6.0, heat)) * exp(-m * m / (w * w)) * min(size / w, 1.0);
    }
    color = color * tr + dust * (1.0 - tr) + add_;
    if (tau > 0.0) sgAttenuateBehind(vec3(tr));
    return true;
}

// ---------------------------------------------------------------- unrolled in play: the planet flattened round a point
//
// In this machine's player's view (their U key): an azimuthal equidistant map centred on v.u0 with axes v.e1, v.e2 (the
// planet's own frame), the planet held still at the turn v.spin. The map lies in the scene as the ground did under its
// centre: its origin the sea-level point under v.u0, its axes
// where e1, up and e2 pointed there. Rays are straight on the map: its ground is marched (each map point's height from
// the sphere's), its sea is its y = 0 plane, its things traced in pieces of the ray each mapped back onto the sphere.
// It ends at the antipode.
// A point of the map's frame (metres: x, z along the ground at its centre, y up) on the map, bent round a sphere of
// radius Rb tangent at its centre (Rb 0: flat, the map itself): its distance round and height over that sphere
vec3 bentToFlat(vec3 p, float Rb)
{
    if (Rb <= 0.0) return p;
    vec3 w = p + vec3(0.0, Rb, 0.0);
    float r = length(w);
    float lxz = length(w.xz);
    vec2 h = lxz > 1e-9 ? w.xz / lxz : vec2(1.0, 0.0);
    float s = atan(lxz, w.y) * Rb;
    return vec3(h.x * s, r - Rb, h.y * s);
}

bool flatPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color, float k, float sc, RgView v, float spin, float bend)
{
    PlFlat m = PlFlat(v.u0, v.e1, v.e2);
    float R = plR();
    vec3 O = plFrameOut(v.u0 * R, Position, Rotation, sc, spin);
    vec3 Xw = plDirOut(v.e1, Rotation, spin);
    vec3 Uw = plDirOut(v.u0, Rotation, spin);
    vec3 Zw = plDirOut(v.e2, Rotation, spin);
    vec3 q = (ro - O) * k;
    vec3 o = vec3(dot(q, Xw), dot(q, Uw), dot(q, Zw));
    vec3 d = normalize(vec3(dot(rd, Xw), dot(rd, Uw), dot(rd, Zw)));
    float smax = RG_PI * R * 0.985;
    float top = rwW(3).y + 2.0;
    float bottom = min(rwW(3).x, 0.0) - 2.0;
    // laying itself out (or rolling up) it is bent round a sphere of radius Rb, tangent at the centre
    float Rb = bend > 0.0 ? R / bend : 0.0;
    float t0 = 0.0;
    float t1 = min(hitT * k, 1e7);
    if (Rb > 0.0) {
        // within its highest ground's sphere
        vec3 oc = o + vec3(0.0, Rb, 0.0);
        float rt = Rb + top;
        float b = dot(oc, d);
        float c = dot(oc, oc) - rt * rt;
        float h = b * b - c;
        if (h < 0.0) return false;
        h = sqrt(h);
        t0 = max(t0, -b - h);
        t1 = min(t1, -b + h);
    } else {
        // where the ray is within the map's disk and between its lowest and highest ground
        if (abs(d.y) > 1e-7) {
            float ta = (bottom - o.y) / d.y;
            float tb = (top - o.y) / d.y;
            t0 = max(t0, min(ta, tb));
            t1 = min(t1, max(ta, tb));
        } else if (o.y < bottom || o.y > top) {
            return false;
        }
        vec2 oxz = o.xz;
        vec2 dxz = d.xz;
        float a = dot(dxz, dxz);
        if (a > 1e-12) {
            float b = dot(oxz, dxz);
            float c = dot(oxz, oxz) - smax * smax;
            float h = b * b - a * c;
            if (h < 0.0) return false;
            h = sqrt(h);
            t0 = max(t0, (-b - h) / a);
            t1 = min(t1, (-b + h) / a);
        } else if (dot(oxz, oxz) > smax * smax) {
            return false;
        }
    }
    if (t1 <= t0) return false;
    // the ground (or the sea over it), marched
    float t = t0;
    float tPrev = t;
    float tg = -1.0;
    for (int i = 0; i < 300; i++) {
        bool last = t >= t1;            // (the last step lands on t1: the sea can lie just under the box's floor)
        t = min(t, t1);
        vec3 f = bentToFlat(o + d * t, Rb);
        float above = length(f.xz) < smax ? f.y - max(plGround(plFlatDir(m, R, f.xz)), 0.0) : 1e3;
        if (above < 0.0) {
            float lo = tPrev;
            float hi = t;
            for (int j = 0; j < 7; j++) {
                float mid = 0.5 * (lo + hi);
                vec3 fm = bentToFlat(o + d * mid, Rb);
                if (fm.y - max(plGround(plFlatDir(m, R, fm.xz)), 0.0) < 0.0) hi = mid;
                else lo = mid;
            }
            tg = hi;
            break;
        }
        if (last) break;
        tPrev = t;
        t += clamp(above * 0.55, 0.25 + t * 0.0015, 60.0);
    }
    // its things, along the ray in pieces each mapped back onto the sphere
    float tEnd = tg > 0.0 ? tg : t1;
    float tThing = 1e30;
    RwHit hb;
    vec3 tro = vec3(0.0);
    vec3 trd = vec3(0.0, 1.0, 0.0);
    float ts = t0;
    for (int i = 0; i < 32; i++) {
        if (ts >= tEnd) break;
        float ts1 = min(ts + 60.0 + ts * 0.06, tEnd);
        vec3 f0 = bentToFlat(o + d * ts, Rb);
        vec3 f1 = bentToFlat(o + d * ts1, Rb);
        if (min(f0.y, f1.y) < top && length(f0.xz) < smax && length(f1.xz) < smax) {
            vec3 p0 = plFlatToSphere(m, R, f0);
            vec3 p1 = plFlatToSphere(m, R, f1);
            vec3 seg = p1 - p0;
            float len = length(seg);
            RwHit h;
            if (len > 1e-4 && plTraceThings(p0, seg / len, len, RW_M_ALL, false, h)) {
                tThing = ts + h.t / len * (ts1 - ts);
                hb = h;
                tro = p0;
                trd = seg / len;
                break;
            }
        }
        ts = ts1;
    }
    if (tThing < 1e29) {
        color = planetThingShade(hb, tro, trd);
        hitT = tThing / k;
        return true;
    }
    if (tg < 0.0) return false;
    vec3 P = o + d * tg;
    vec3 f = bentToFlat(P, Rb);
    vec3 dS = plFlatDir(m, R, f.xz);
    float g = plGround(dS);
    vec3 pS = dS * (R + max(g, 0.0));
    vec3 dF = Rb > 0.0 ? normalize(bentToFlat(P + d * 0.5, Rb) - bentToFlat(P - d * 0.5, Rb)) : d;
    vec3 rdS = normalize(plVecToSphere(m, pS, dF));
    color = g < 0.0 ? planetWater(pS, rdS, tg) : planetGroundShade(pS, rdS, tg);
    // (towards the antipode the map ends: fade it out)
    color *= smoothstep(smax, smax * 0.9, length(f.xz));
    hitT = tg / k;
    return true;
}

// ---------------------------------------------------------------- the editor's Unrolled view: the cube net
//
// The six faces of the planet's cube map laid out flat as a cross in the GameObject's local XY plane, seen from +Z: the
// band +z, +x, -z, -x along local X, -y above +z and +y below it, each face R pi / 2 across (its arc at the middle).
// Each face is its own flat landscape: a point (X, Y) of it is the face's direction there (equal-angle coordinates,
// X along the face's U, Y against its V, so it looks as it does on the sphere), and its height over the sea stands up
// along local Z. Near the camera the ground is marched over the height map's triangles, the sea is its plane, and the
// things (trees, rocks, the city, the spaceport) are traced in pieces of the ray mapped back onto the sphere; far off,
// where a pixel covers tens of metres, it is coloured from the map. Faces are cut at their borders. Each face is lit
// as if the sun stood above it, so the whole surface can be seen.

#define NET_FAR 25.0                // metres per pixel beyond which the net is drawn from its map only

vec3 netFaceN(int f)
{
    return f == 0 ? vec3(1.0, 0.0, 0.0) : (f == 1 ? vec3(-1.0, 0.0, 0.0) : (f == 2 ? vec3(0.0, 1.0, 0.0)
         : (f == 3 ? vec3(0.0, -1.0, 0.0) : (f == 4 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 0.0, -1.0)))));
}

// The face at net cell coordinates c (faces one unit across), and where on it (a, b in -1..1); -1 off the net
int netFaceAt(vec2 c, out vec2 ab)
{
    int col = int(floor(c.x));
    int row = int(floor(c.y));
    int f = -1;
    if (row == 0) f = col == 0 ? 4 : (col == 1 ? 0 : (col == 2 ? 5 : (col == 3 ? 1 : -1)));
    else if (col == 0 && row == 1) f = 3;
    else if (col == 0 && row == -1) f = 2;
    vec2 q = fract(c) * 2.0 - 1.0;
    ab = vec2(q.x, -q.y);
    return f;
}

// A point of the net (local metres; z the height over the sea) on the sphere: its direction, its face; false off the net
bool netToSphere(vec3 P, float side, out vec3 dir, out int f, out vec3 U, out vec3 V)
{
    vec2 ab;
    f = netFaceAt(P.xy / side + vec2(2.0, 0.5), ab);
    if (f < 0) return false;
    int fx;
    vec3 N;
    plCubeFace(netFaceN(f), fx, N, U, V);
    dir = normalize(N + U * tan(ab.x * PL_CUBE_Q) + V * tan(ab.y * PL_CUBE_Q));
    return true;
}

// The ground's height over the sea at a point of the net (the sea's surface where it is lower); -1e9 off the net
float netGround(vec3 P, float side)
{
    vec3 dir, U, V;
    int f;
    if (!netToSphere(P, side, dir, f, U, V)) return -1e9;
    return max(plGround(dir), 0.0);
}

// The map's look of a net point from far off
vec3 netFar(vec3 dir, vec3 U, vec3 V, float dist)
{
    vec4 mp = plMap(dist < 3000.0 ? 0 : (dist < 12000.0 ? 1 : 2), dir);
    vec3 n = plGroundNormal(dir);
    float lit = clamp(dot(n, normalize(dir + U * 0.35 - V * 0.5)), 0.0, 1.0);
    vec3 albedo = mp.rgb;
    if (mp.a < 0.3) albedo = mix(albedo, vec3(0.03, 0.12, 0.25), smoothstep(0.3, -0.4, mp.a));
    return albedo * (0.35 + 1.4 * lit);
}

bool netPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color, float k)
{
    vec4 qi = rgQuatConj(Rotation);
    vec3 o = rgQuatRotate(qi, ro - Position) * k;           // the net's frame, metres
    vec3 d = normalize(rgQuatRotate(qi, rd));
    float R = plR();
    float side = R * RG_PI * 0.5;
    float top = rwW(3).y + 2.0;
    // the net's box: two faces either side of its middle, a face and a half above and below, its lowest to highest ground
    vec3 inv = 1.0 / vec3(abs(d.x) > 1e-8 ? d.x : 1e-8, abs(d.y) > 1e-8 ? d.y : 1e-8, abs(d.z) > 1e-8 ? d.z : 1e-8);
    vec3 ta = (vec3(-2.0 * side, -1.5 * side, -1.0) - o) * inv;
    vec3 tb = (vec3(2.0 * side, 1.5 * side, top) - o) * inv;
    vec3 tn3 = min(ta, tb);
    vec3 tf3 = max(ta, tb);
    float t0 = max(max(tn3.x, tn3.y), max(tn3.z, 0.0));
    float t1 = min(min(min(tf3.x, tf3.y), tf3.z), hitT * k);
    if (t1 <= t0) return false;
    float tHit = -1.0;
    vec3 col = vec3(0.0);
    if (t0 * sgPixelAngle > NET_FAR) {
        // far: the map, on the sea's plane
        if (abs(d.z) < 1e-7) return false;
        float tp = -o.z / d.z;
        if (tp < t0 || tp > t1) return false;
        vec3 dir, U, V;
        int f;
        if (!netToSphere(o + d * tp, side, dir, f, U, V)) return false;
        col = netFar(dir, U, V, tp);
        tHit = tp;
    } else {
        // near: the ground (or the sea over it), marched
        float t = t0;
        float tPrev = t;
        float tg = -1.0;
        for (int i = 0; i < 300; i++) {
            bool last = t >= t1;        // (the last step lands on t1, the box's floor)
            t = min(t, t1);
            vec3 P = o + d * t;
            float above = P.z - netGround(P, side);
            if (above < 0.0) {
                float lo = tPrev;
                float hi = t;
                for (int j = 0; j < 7; j++) {
                    float mid = 0.5 * (lo + hi);
                    vec3 Pm = o + d * mid;
                    if (Pm.z - netGround(Pm, side) < 0.0) hi = mid;
                    else lo = mid;
                }
                tg = hi;
                break;
            }
            if (last) break;
            tPrev = t;
            t += clamp(above * 0.55, 0.25 + t * 0.0015, 60.0);
        }
        // its things, along the ray in pieces each mapped back onto the sphere (a piece across a face's border skipped)
        float tEnd = tg > 0.0 ? tg : t1;
        float tThing = 1e30;
        RwHit hb;
        vec3 tro = vec3(0.0);
        vec3 trd = vec3(0.0, 1.0, 0.0);
        vec3 tU = vec3(1.0, 0.0, 0.0);
        vec3 tV = vec3(0.0, 1.0, 0.0);
        float ts = t0;
        for (int i = 0; i < 40; i++) {
            if (ts >= tEnd) break;
            float ts1 = min(ts + 40.0 + ts * 0.05, tEnd);
            vec3 P0 = o + d * ts;
            vec3 P1 = o + d * ts1;
            if (min(P0.z, P1.z) < top) {
                vec3 d0, d1, U0, V0, U1, V1;
                int f0, f1;
                if (netToSphere(P0, side, d0, f0, U0, V0) && netToSphere(P1, side, d1, f1, U1, V1) && f0 == f1) {
                    vec3 p0 = d0 * (R + P0.z);
                    vec3 seg = d1 * (R + P1.z) - p0;
                    float len = length(seg);
                    RwHit h;
                    if (len > 1e-4 && plTraceThings(p0, seg / len, len, RW_M_ALL, false, h)) {
                        tThing = ts + h.t / len * (ts1 - ts);
                        hb = h;
                        tro = p0;
                        trd = seg / len;
                        tU = U0;
                        tV = V0;
                        break;
                    }
                }
            }
            ts = ts1;
        }
        if (tThing < 1e29) {
            vec3 pS = tro + trd * hb.t;
            gPSun = normalize(normalize(pS) + tU * 0.35 - tV * 0.5);
            col = planetThingShade(hb, tro, trd);
            tHit = tThing;
        } else if (tg > 0.0) {
            vec3 P = o + d * tg;
            vec3 dir, U, V;
            int f;
            netToSphere(P, side, dir, f, U, V);
            float g = plGround(dir);
            vec3 pS = dir * (R + max(g, 0.0));
            // the ray's direction there on the sphere (the map is near enough flat over a metre)
            vec3 da, db, Ua, Va, Ub, Vb;
            int fa, fb;
            vec3 rdS = trd;
            if (netToSphere(P - d * 0.5, side, da, fa, Ua, Va) && netToSphere(P + d * 0.5, side, db, fb, Ub, Vb))
                rdS = normalize(db * (R + P.z + d.z * 0.5) - da * (R + P.z - d.z * 0.5));
            gPSun = normalize(dir + U * 0.35 - V * 0.5);
            col = g < 0.0 ? planetWater(pS, rdS, tg) : planetGroundShade(pS, rdS, tg);
            // (fading to the map's look where a pixel grows towards the far limit)
            col = mix(col, netFar(dir, U, V, tg), smoothstep(NET_FAR * 0.5, NET_FAR, tg * sgPixelAngle));
            tHit = tg;
        } else {
            return false;
        }
    }
    color = col;
    hitT = tHit / k;
    return true;
}

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    gWorldSlot = TerrainPlanet_Get_World(ComponentIndex);
    gAtlasSlot = TerrainPlanet_Get_Atlas(ComponentIndex);
    if (rwW(0).x < 0.5) return false;
    if (Broken.x >= 0.0 && rgFrameClock() >= Broken.x) {
        // in pieces: its Planet Chunks draw themselves where they have flown; here the dust and the debris
        vec3 sunTo = Star != 0u ? sgEntityPosition(Star) - Position : vec3(0.0, 0.0, 1.0);
        gPSun = normalize(sunTo);
        gPSunCol = SunColor * SunIntensity;
        float kk = 0.0254 / max(Scale.x, 1e-6);
        return shatterFx((ro - Position) * kk, rd, hitT, color, kk, rgFrameClock() - Broken.x);
    }
    float s = max(Scale.x, 1e-6);
    float k = 0.0254 / s;                                  // metres of the data per inch
    float spin = DayLength > 0.0 ? rgFrameClock() * RG_TAU / DayLength : 0.0;
    // laid out flat in this machine's player's view, or laying itself out (rolling back up) over half a second
    RgView v = rgLocalView();
    float bend = v.target == EntityId ? rgViewBend(v, rgFrameClock()) : -1.0;
    bool flat_ = v.target == EntityId && (v.kind == 2 || bend >= 0.0) && bend < 0.999;
    if (flat_ && v.kind == 2) spin = v.spin;
    vec3 sunToW = Star != 0u ? sgEntityPosition(Star) - Position : vec3(0.0, 0.0, 1.0);
    gPSun = normalize(plDirIn(normalize(sunToW), Rotation, spin));
    gPSunCol = SunColor * SunIntensity;
    rwPixel = sgPixelAngle;
    if (sgViewUnrolled) return netPixel(ro, rd, hitT, color, k);
    if (flat_) return flatPixel(ro, rd, hitT, color, k, s, v, spin, bend < 0.02 ? 0.0 : bend);
    // nowhere near it (its air's top): nothing to draw
    {
        float rb = (plR() + P_AIR_TOP) / k;
        vec3 q = ro - Position;
        float b = dot(q, rd);
        float c = dot(q, q) - rb * rb;
        if (c > 0.0 && (b > 0.0 || b * b < c)) return false;
    }
    vec3 o = plFrameIn(ro, Position, Rotation, s, spin);
    vec3 d = plDirIn(rd, Rotation, spin);
    float trans;
    float tHit;
    vec3 col = planetLook(o, d, min(hitT * k, 1e9), trans, tHit);
    if (trans < 0.001) {
        color = col;
        hitT = tHit / k;
        return true;
    }
    if (dot(col, vec3(1.0)) < 1e-6) return false;
    color = color * trans + col;
    sgAttenuateBehind(vec3(trans));
    return true;
}

// The editor's Surface Up camera: away from the centre, claimed near the surface and fading out over a few radii (the
// net's up, local Z, over the cube net when unrolled).
vec3 OnUpAt(vec3 pos, out float weight)
{
    gWorldSlot = TerrainPlanet_Get_World(ComponentIndex);
    float s = max(Scale.x, 1e-6);
    float R = (rwW(0).x < 0.5 ? 1300.0 : plR()) * s / 0.0254;   // inches
    vec3 l = rgQuatRotate(rgQuatConj(Rotation), pos - Position);
    if (sgViewUnrolled) {
        float side = R * RG_PI * 0.5;
        vec3 dBox = max(abs(l) - vec3(2.0 * side, 1.5 * side, 0.0), vec3(0.0));
        weight = 1.0 - smoothstep(0.3 * R, 2.0 * R, length(dBox));
        return rgQuatRotate(Rotation, vec3(0.0, 0.0, 1.0));
    }
    weight = 1.0 - smoothstep(1.5 * R, 4.0 * R, length(l));
    return pos - Position;
}
