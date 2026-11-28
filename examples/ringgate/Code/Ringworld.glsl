//@ title "Ring World"
//@ category "Ringgate"
//@ icon "trip_origin"
//@ description "A Halo-style ring world, ray traced from its baked data: near the camera its land through every model, further off its map, its walls, hull and air. The ring stands up like a wheel round the GameObject's local Y axis, its lowest point at local -Z, land facing +Z there and running along +X."

// The ring's size is its data's (16 km round, 320 m wide, 100 m walls in Ringgate's bakes) times Scale.x. It turns
// about its axis once every DayLength seconds against its Star, so day and night sweep round it.
//
//   Ring A: Assets/ringdata/ring_a.bin    Ring B: Assets/ringdata/ring_b.bin    (tools/fetch-data.mjs gets them)

[Property, Title("Ring data")] DataTexture World = "Assets/ringdata/ring_a.bin";
[Property, Wrap("clamp")] Texture Atlas = "Assets/ringdata/ringworld_atlas.png";
[Property, Range(0, 7200), Title("Day length (s, 0 = still)")] float DayLength = 1200.0;
[Property, Title("Star (lights it)")] Entity Star;
[Property, Title("Sun direction (no Star)")] vec3 SunDirection = vec3(0.11, -0.4, 0.91);
[Property, Color] vec3 SunColor = vec3(1.0, 0.96, 0.9);
[Property, Range(0, 10)] float SunIntensity = 2.7;

#include "rg_common.glsl"
#include "rg_view.glsl"

// (the texture slots read once per pixel: the fields themselves would read the instance buffer at every fetch)
uint gWorldSlot = 0u;
uint gAtlasSlot = 0u;
#define RW_TEXEL(i) texelFetch(sgTexture(gWorldSlot), ivec2((i) & 2047, (i) >> 11), 0)
#define RW_ATLAS(uv, lod) textureLod(sgTexture(gAtlasSlot), uv, lod)
#include "ringworld_trace.glsl"

// Unrolled: the ring's flat strip as it is in the data, laid straight along the ring's frame at angle theta, the land
// that is at uAt along the ring lying where it is on the ring there (its floor, x across, up towards the axis), and 8 km
// of strip either way, wrapping round. The editor's Unrolled view lays it out at the ring's lowest point (theta 0,
// along local +X, across local Y, up local Z, uAt 0); the U key in play lays it out under you. Its land traced straight
// through its models, its water, its walls along both edges. No air, and it does not turn.
bool unrolledPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color, vec3 sunW, vec3 sunCol, float theta, float uAt)
{
    float k = 0.0254 / max(Scale.x, 1e-6);                 // metres of the data per inch
    vec3 A = rgQuatRotate(Rotation, vec3(0.0, -1.0, 0.0));
    vec3 E0 = rgQuatRotate(Rotation, vec3(0.0, 0.0, -1.0));
    vec3 E1 = rgQuatRotate(Rotation, vec3(1.0, 0.0, 0.0));
    vec3 rho = cos(theta) * E0 + sin(theta) * E1;
    vec3 U = -rho;
    vec3 F = -sin(theta) * E0 + cos(theta) * E1;
    float R = rwR();
    float L = rwL();
    vec3 foot = Position + rho * (R / k);
    vec3 q = (ro - foot) * k;
    vec3 o = vec3(dot(q, A), dot(q, U), dot(q, F) + uAt);  // the flat world's terms, along not wrapped
    vec3 d = normalize(vec3(dot(rd, A), dot(rd, U), dot(rd, F)));
    float hw = rwWidth() * 0.5;
    float z0 = uAt - L * 0.5;
    float z1 = uAt + L * 0.5;
    // the strip's box
    vec3 inv = 1.0 / vec3(abs(d.x) > 1e-8 ? d.x : 1e-8, abs(d.y) > 1e-8 ? d.y : 1e-8, abs(d.z) > 1e-8 ? d.z : 1e-8);
    vec3 ta = (vec3(-hw - 1.0, -60.0, z0) - o) * inv;
    vec3 tb = (vec3(hw + 1.0, max(rwWallH(), RW_LAND_TOP) + 1.0, z1) - o) * inv;
    vec3 tn3 = min(ta, tb);
    vec3 tf3 = max(ta, tb);
    float tIn = max(max(tn3.x, tn3.y), max(tn3.z, 0.0));
    float tOut = min(min(tf3.x, tf3.y), tf3.z);
    float tMax = min(hitT * k, tOut);
    if (tOut < tIn || tIn >= tMax) return false;
    rwSun = normalize(vec3(dot(sunW, A), dot(sunW, U), dot(sunW, F)));
    rwSunCol = sunCol;
    rwPixel = sgPixelAngle;
    float tBest = tMax;
    vec3 col = vec3(0.0);
    // its walls along both edges
    if (abs(d.x) > 1e-6) {
        for (int sd = 0; sd < 2; sd++) {
            float side = sd == 0 ? -1.0 : 1.0;
            float tw = (side * hw - o.x) / d.x;
            vec3 p = o + d * tw;
            if (tw > 0.0 && tw < tBest && p.y >= 0.0 && p.y <= rwWallH() && p.z >= z0 && p.z <= z1) {
                tBest = tw;
                vec3 n = vec3(-sign(d.x), 0.0, 0.0);
                vec2 panel = vec2(p.z / 24.0, p.y / 8.0);
                vec2 f = abs(fract(panel) - 0.5);
                float seams = smoothstep(0.47, 0.5, max(f.x, f.y));
                vec3 alb = vec3(0.13, 0.145, 0.16) * (1.0 - seams * 0.6);
                col = alb * (rwSunCol * max(dot(n, rwSun), 0.0) + vec3(0.2, 0.25, 0.32));
                col += vec3(0.5, 0.8, 1.0) * smoothstep(1.2, 0.0, abs(p.y - rwWallH() + 2.0)) * step(0.7, fract(p.z / 12.0)) * 1.5;
            }
        }
    }
    // its water
    float water = rwWater();
    if (abs(d.y) > 1e-6) {
        float tw = (water - o.y) / d.y;
        vec3 p = o + d * tw;
        if (tw > 0.0 && tw < tBest && abs(p.x) <= hw && p.z >= z0 && p.z <= z1) {
            tBest = tw;
            vec3 r = reflect(d, vec3(0.0, 1.0, 0.0));
            col = vec3(0.012, 0.03, 0.05) + vec3(0.07, 0.1, 0.16) * (0.5 + 0.5 * r.y) + rwSunCol * pow(max(dot(r, rwSun), 0.0), 300.0) * 2.0;
        }
    }
    // its land, straight through its models (the data holds one turn, 0 to L along: the strip's two pieces of it)
    float base = L * floor(z0 / L);
    for (int piece = 0; piece < 2; piece++) {
        float shift = base + float(piece) * L;
        vec3 os = o - vec3(0.0, 0.0, shift);
        RwHit h;
        if (rwTraceWorld(os, d, tBest, RW_M_ALL, false, h)) {
            vec3 p = os + d * h.t;
            // (not what pokes out past the walls, nor past the strip's ends)
            if (abs(p.x) <= hw + 0.5 && p.z + shift >= z0 && p.z + shift <= z1) {
                tBest = h.t;
                rwZ0 = p.z;                          // (so the sun is not turned round the ring)
                col = rwNearSurface(os, d, h, h.t);
            }
        }
    }
    if (tBest >= tMax) return false;
    color = col;
    hitT = tBest / k;
    return true;
}

// Laying itself out flat (or rolling back up): bent round a bigger circle (its radius over k) through the land at
// uA along it, which stays at the frame's angle thA; only the strip's length of it (its ends open), its air fading
bool bentPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color, vec3 sunW, float k, float thA, float uA)
{
    float Rin = rwR() * max(Scale.x, 1e-6) / 0.0254;      // the ring's radius (inches)
    vec3 E0 = rgQuatRotate(Rotation, vec3(0.0, 0.0, -1.0));
    vec3 E1 = rgQuatRotate(Rotation, vec3(1.0, 0.0, 0.0));
    vec3 rho = cos(thA) * E0 + sin(thA) * E1;
    vec3 centre = Position + rho * Rin * (1.0 - 1.0 / k);
    gRwScale = 1.0 / k;
    gRwAnchorU = uA;
    gRwArc = rwL() * 0.5;
    gRwAirK = smoothstep(0.35, 1.0, k);
    float spin = thA - uA / rwR();
    return rwRenderPixel(ro, rd, hitT, color, centre, Rotation, Scale.x, RG_TAU, spin, sunW, SunColor * SunIntensity, sgPixelAngle);
}

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    gWorldSlot = Ringworld_Get_World(ComponentIndex);
    gAtlasSlot = Ringworld_Get_Atlas(ComponentIndex);
    if (!rwHaveWorld()) return false;
    vec3 sun = Star != 0u ? sgEntityPosition(Star) - ro : SunDirection;
    if (dot(sun, sun) < 1e-12) sun = vec3(0.0, 0.0, 1.0);
    if (sgViewUnrolled) return unrolledPixel(ro, rd, hitT, color, normalize(sun), SunColor * SunIntensity, 0.0, 0.0);
    // in play, laid out flat in this machine's player's view (their U key), or laying itself out (rolling back up)
    RgView v = rgLocalView();
    if (v.target == EntityId) {
        float clock = rgFrameClock();
        float bend = rgViewBend(v, clock);
        if (v.kind == 1 && bend < 0.0) return unrolledPixel(ro, rd, hitT, color, normalize(sun), SunColor * SunIntensity, v.theta, v.u);
        if (bend >= 0.0 && bend < 0.999) {
            // the land under the player stays put: laying out, where the ring was when it began; rolling up, where it is
            float thA = v.kind == 1 ? v.theta : v.u / rwR() + (DayLength > 0.0 ? clock * RG_TAU / DayLength : 0.0);
            if (bend < 0.02) return unrolledPixel(ro, rd, hitT, color, normalize(sun), SunColor * SunIntensity, thA, v.u);
            return bentPixel(ro, rd, hitT, color, normalize(sun), bend, thA, v.u);
        }
    }
    return rwRenderPixel(ro, rd, hitT, color, Position, Rotation, Scale.x, DayLength, rgFrameClock(),
                         normalize(sun), SunColor * SunIntensity, sgPixelAngle);
}

// The editor's Surface Up camera: the land's up at pos (towards the axis; the strip's up when unrolled), claimed fully
// inside the ring and fading out over half a radius outside it.
vec3 OnUpAt(vec3 pos, out float weight)
{
    float s = max(Scale.x, 1e-6);
    float R = 100255.0 * s;                                // (the data's radius and half width, in inches)
    float hw = 6299.0 * s;
    vec3 l = rgQuatRotate(rgQuatConj(Rotation), pos - Position);
    if (sgViewUnrolled) {
        // the flat strip along local X through the lowest point, land facing local Z
        vec3 dBox = max(abs(vec3(l.x, l.y, l.z + R)) - vec3(RG_PI * R, hw, 0.0), vec3(0.0));
        weight = 1.0 - smoothstep(0.1 * R, 0.6 * R, length(dBox));
        return rgQuatRotate(Rotation, vec3(0.0, 0.0, 1.0));
    }
    float rr = length(l.xz);
    float out_ = length(vec2(max(abs(l.y) - hw, 0.0), max(rr - R, 0.0)));
    weight = (1.0 - smoothstep(0.0, 0.5 * R, out_)) * smoothstep(0.05 * R, 0.3 * R, rr);
    return rgQuatRotate(Rotation, vec3(-l.x, 0.0, -l.z));
}
