// What the Ringgate components know of each other's GameObjects (through the generated cross-type accessors): the
// rings' frames, the nearest surface, the light. Included by the Fly Camera and the Starfighter.

#ifndef RG_SCENE_GLSL
#define RG_SCENE_GLSL 1

#define RG_RING_R_IN 100255.0        // a ring's radius in its data (2546.48 m) in inches, before its GameObject's scale
#define RG_RING_HALF_W_IN 6299.0     // half its width

#include "rg_view.glsl"

// Ring i (a Ringworld instance) as seen from outside: centre, rotation, scale, across axis, out-to-lowest-point, along
// there, turn rate (rad/s), and metres of its data per inch of the scene. Unrolled (in gView), its flat strip lies along the ring's frame at angle uTheta, the land at uU along it there (where it was on the
// ring), running 8 km either way, and it does not turn: every point of the flat world then maps to the strip instead.
struct RgRing {
    uint i;
    uint e;
    bool unrolled;
    float uTheta;
    float uU;
    vec3 C;
    vec4 q;
    float s;
    vec3 A;
    vec3 E0;
    vec3 E1;
    float spin;
    float k;
};

RgRing rgRing(uint i)
{
    RgRing r;
    r.i = i;
    r.e = Ringworld_Get_Entity(i);
    r.unrolled = gView.kind == 1 && gView.target == r.e;
    r.uTheta = gView.theta;
    r.uU = gView.u;
    r.C = sgEntityPosition(r.e);
    r.q = sgEntityRotation(r.e);
    r.s = max(sgEntityScale(r.e).x, 1e-6);
    r.A = rgQuatRotate(r.q, vec3(0.0, -1.0, 0.0));
    r.E0 = rgQuatRotate(r.q, vec3(0.0, 0.0, -1.0));
    r.E1 = rgQuatRotate(r.q, vec3(1.0, 0.0, 0.0));
    float day = Ringworld_Get_DayLength(i);
    r.spin = day > 0.0 && !r.unrolled ? RG_TAU / day : 0.0;
    r.k = 0.0254 / r.s;
    return r;
}

// The same ring as it is when rolled up (for going between the two)
RgRing rgRingCurved(RgRing r)
{
    RgRing c = r;
    c.unrolled = false;
    float day = Ringworld_Get_DayLength(r.i);
    c.spin = day > 0.0 ? RG_TAU / day : 0.0;
    return c;
}

// The unrolled strip's frame (across, up, along) and where its floor is under uU (inches)
vec3 rgStripFoot(RgRing r, float R, out vec3 X, out vec3 U, out vec3 F)
{
    vec3 rho = cos(r.uTheta) * r.E0 + sin(r.uTheta) * r.E1;
    X = r.A;
    U = -rho;
    F = -sin(r.uTheta) * r.E0 + cos(r.uTheta) * r.E1;
    return r.C + rho * (R / r.k);
}

// A world point in the ring's flat world's terms (x across, height over the floor, along; metres; R the data's radius,
// L its circumference) at time t, and its angle round the axis
vec3 rgRingCoords(RgRing r, float R, float L, vec3 p, float t, out float theta)
{
    if (r.unrolled) {
        vec3 X, U, F;
        vec3 q = (p - rgStripFoot(r, R, X, U, F)) * r.k;
        float u = r.uU + dot(q, F);
        u -= L * floor(u / L);
        theta = r.uTheta;
        return vec3(dot(q, X), dot(q, U), u);
    }
    vec3 q = (p - r.C) * r.k;
    float xa = dot(q, r.A);
    vec3 rad = q - r.A * xa;
    theta = atan(dot(rad, r.E1), dot(rad, r.E0));
    float u = (theta - r.spin * t) * R;
    u -= L * floor(u / L);
    return vec3(xa, R - length(rad), u);
}

// The ring's frame at angle theta: across, up (towards the axis), along
void rgRingFrame(RgRing r, float theta, out vec3 X, out vec3 U, out vec3 F)
{
    vec3 rho = cos(theta) * r.E0 + sin(theta) * r.E1;
    X = r.A;
    U = -rho;
    F = -sin(theta) * r.E0 + cos(theta) * r.E1;
}

// A point of the flat world (x, height, along; metres) in the scene at time t, and the angle there
vec3 rgRingWorld(RgRing r, float R, vec3 c, float t, out float theta)
{
    if (r.unrolled) {
        vec3 X, U, F;
        vec3 foot = rgStripFoot(r, R, X, U, F);
        float L = RG_TAU * R;
        float dz = c.z - r.uU;
        dz -= L * floor(dz / L + 0.5);
        theta = r.uTheta;
        return foot + (X * c.x + U * c.y + F * dz) / r.k;
    }
    theta = c.z / R + r.spin * t;
    vec3 rho = cos(theta) * r.E0 + sin(theta) * r.E1;
    return r.C + (r.A * c.x + rho * (R - c.y)) / r.k;
}

// How far the nearest surface is (inches): rings' bands, planets, stars, black holes' horizons, wormhole throats
float rgNearestSurface(vec3 p)
{
    float d = 1e12;
    for (uint i = 0u; i < Ringworld_Count(); i++) {
        RgRing r = rgRing(i);
        vec3 l = rgQuatRotate(rgQuatConj(r.q), p - r.C);
        float rr = length(l.xz);
        float dAx = max(abs(l.y) - RG_RING_HALF_W_IN * r.s, 0.0);
        d = min(d, length(vec2(dAx, abs(RG_RING_R_IN * r.s - rr))));
    }
    for (uint i = 0u; i < Planet_Count(); i++) {
        uint e = Planet_Get_Entity(i);
        d = min(d, length(p - sgEntityPosition(e)) - Planet_Get_PlanetRadius(i) * sgEntityScale(e).x);
    }
    for (uint i = 0u; i < TerrainPlanet_Count(); i++) {
        uint e = TerrainPlanet_Get_Entity(i);
        if (rgPlanetWhole(i)) d = min(d, length(p - sgEntityPosition(e)) - 1300.0 / 0.0254 * sgEntityScale(e).x);   // (its data's radius)
    }
    // (a planet in pieces: its chunks, near enough)
    for (uint i = 0u; i < PlanetChunk_Count(); i++) {
        uint e = PlanetChunk_Get_Entity(i);
        vec4 c = PlanetChunk_Get_Centroid(i);
        uint pe = PlanetChunk_Get_Planet(i);
        uint pi = pe != 0u ? TerrainPlanet_Find(pe) : SG_NONE;
        if (pi == SG_NONE || rgPlanetWhole(pi)) continue;
        d = min(d, length(p - rgPointOut(c.xyz, sgEntityPosition(e), sgEntityRotation(e), 39.3700787)) - c.w * 0.6 / 0.0254);
    }
    for (uint i = 0u; i < Star_Count(); i++) {
        uint e = Star_Get_Entity(i);
        d = min(d, length(p - sgEntityPosition(e)) - Star_Get_StarRadius(i) * sgEntityScale(e).x);
    }
    for (uint i = 0u; i < BlackHole_Count(); i++) {
        uint e = BlackHole_Get_Entity(i);
        float k = RG_UNIT * sgEntityScale(e).x;
        d = min(d, length(p - sgEntityPosition(e)) - BlackHole_Get_HoleScale(i) * BlackHole_Get_Horizon(i) * k);
    }
    for (uint i = 0u; i < WormholeMouth_Count(); i++) {
        uint e = WormholeMouth_Get_Entity(i);
        d = min(d, length(p - sgEntityPosition(e)) - 6.0 * RG_UNIT * sgEntityScale(e).x);
    }
    return max(d, 0.0);
}

// The light at p: towards the nearest star (or black hole, whose disk lights its system), and its colour
vec3 rgLightAt(vec3 p, out vec3 colour)
{
    float best = 1e30;
    vec3 L = vec3(0.0, 0.0, 1.0);
    colour = vec3(1.0, 0.96, 0.9) * 1.7;
    for (uint i = 0u; i < Star_Count(); i++) {
        vec3 to = sgEntityPosition(Star_Get_Entity(i)) - p;
        float d = length(to);
        if (d < best) { best = d; L = to / max(d, 1e-6); colour = Star_Get_Tint(i) * 1.7; }
    }
    for (uint i = 0u; i < BlackHole_Count(); i++) {
        vec3 to = sgEntityPosition(BlackHole_Get_Entity(i)) - p;
        float d = length(to);
        if (d < best) { best = d; L = to / max(d, 1e-6); colour = vec3(1.0, 0.8, 0.58) * 1.5; }
    }
    return L;
}

#endif
