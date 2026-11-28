// The walkable planet's look near and far (from TerrainPlanet.glsl, shared with PlanetChunk.glsl): its ground marched
// near the camera, its things traced, its sea, its map from far off, its air (planetLook). Set gWorldSlot / gAtlasSlot
// (the planet's textures) and gPSun / gPSunCol (the light, in its frame) first. Include after rg_common.glsl.

#ifndef RG_PLANET_LOOK_GLSL
#define RG_PLANET_LOOK_GLSL 1

uint gWorldSlot = 0u;              // (the texture slots, read once per pixel)
uint gAtlasSlot = 0u;
#define RW_TEXEL(i) texelFetch(sgTexture(gWorldSlot), ivec2((i) & 2047, (i) >> 11), 0)
#define RW_ATLAS(uv, lod) textureLod(sgTexture(gAtlasSlot), uv, lod)
#include "ringworld_trace.glsl"
#include "planet_trace.glsl"

#define P_AIR_H 260.0              // the air's scale height
#define P_AIR_TOP 1700.0           // how high it reaches
#define P_AIR_K (1.0 / 2600.0)     // how thick it is at the ground (per metre)
#define P_NEAR 3500.0              // how far off the ground and things are traced; past it, the map
#define PSNOW vec3(0.78, 0.81, 0.86)

vec3 gPSun;                        // towards the star, in the planet's frame
vec3 gPSunCol;

bool sphereSpan(vec3 ro, vec3 rd, float r, out float t0, out float t1)
{
    float b = dot(ro, rd);
    float c = dot(ro, ro) - r * r;
    float h = b * b - c;
    t0 = 1e9;
    t1 = -1e9;
    if (h < 0.0) return false;
    h = sqrt(h);
    t0 = -b - h;
    t1 = -b + h;
    return t1 > 0.0;
}

// The air along the ray up to t: its glow, and how much gets through. Blue by day, red where the sun is low.
vec3 planetAir(vec3 ro, vec3 rd, float t, out float trans)
{
    trans = 1.0;
    float R = plR();
    float t0;
    float t1;
    if (!sphereSpan(ro, rd, R + P_AIR_TOP, t0, t1)) return vec3(0.0);
    t0 = max(t0, 0.0);
    t1 = min(t1, t);
    if (t1 <= t0) return vec3(0.0);
    vec3 glow = vec3(0.0);
    float dt = (t1 - t0) / 16.0;
    float toward = pow(max(dot(rd, gPSun), 0.0), 8.0);
    for (int i = 0; i < 16; i++) {
        vec3 p = ro + rd * (t0 + dt * (float(i) + 0.5));
        float r = length(p);
        float alt = max(r - R, 0.0);
        float dens = P_AIR_K * exp(-alt / P_AIR_H) * dt;
        float sunUp = dot(p / r, gPSun);
        float day = clamp(sunUp * 2.5 + 0.25, 0.0, 1.0);
        vec3 sky = mix(vec3(1.0, 0.45, 0.22), vec3(0.32, 0.52, 0.95), smoothstep(-0.05, 0.35, sunUp));
        vec3 lit = mix(vec3(0.012, 0.016, 0.03), sky * normalize(gPSunCol + 0.6) * 1.6 + vec3(1.0, 0.7, 0.45) * toward, day);
        float a = 1.0 - exp(-dens);
        glow += trans * a * lit;
        trans *= 1.0 - a;
    }
    return glow;
}

vec3 planetSky(vec3 n, vec3 u)
{
    float day = clamp(dot(u, gPSun) * 2.0 + 0.3, 0.0, 1.0);
    return mix(vec3(0.06, 0.07, 0.11), vec3(0.2, 0.28, 0.42), day) * (0.55 + 0.45 * dot(n, u));
}

// The lit places at night: the grey of their streets and roofs, cells of windows
vec3 planetLights(vec3 d, vec3 c, float t)
{
    vec3 col = vec3(0.0);
    float night = smoothstep(0.08, -0.15, dot(d, gPSun));
    if (night <= 0.0) return col;
    int n = int(rwW(3).z + 0.5);
    float R = plR();
    for (int i = 0; i < 6; i++) {
        if (i >= n) break;
        vec4 L = rwW(4 + i);
        float dist = R * acos(clamp(dot(d, L.xyz), -1.0, 1.0));
        if (dist > L.w) continue;
        float grey = 1.0 - smoothstep(0.02, 0.06, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)));
        vec3 q = floor(d * R / 9.0);
        float h = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float each = mix(step(0.55, h), 0.45, smoothstep(250.0, 900.0, t));
        col += vec3(1.0, 0.7, 0.35) * grey * night * each * 0.6 * smoothstep(L.w, L.w * 0.8, dist);
    }
    return col;
}

// The sea where the ray meets it at p: dark, shallow over the bed's colour, the sky and the sun's glint in it
vec3 planetWater(vec3 p, vec3 rd, float t)
{
    vec3 u = normalize(p);
    vec4 m = plMap(t < 2500.0 ? 0 : 1, u);
    float fade = 1.0 / (1.0 + t * 0.03);
    vec3 t1 = normalize(cross(u, vec3(0.0, 1.0, 0.3)));
    vec3 t2 = cross(u, t1);
    vec3 w1 = vec3(0.0, iTime * 0.25, 0.0);
    vec3 w2 = vec3(iTime * 0.3, 0.0, iTime * 0.1);
    float e = 0.4;
    float h0 = rgNoise(p * 0.18 + w1) + 0.5 * rgNoise(p * 0.43 - w2);
    float hx = rgNoise((p + t1 * e) * 0.18 + w1) + 0.5 * rgNoise((p + t1 * e) * 0.43 - w2);
    float hz = rgNoise((p + t2 * e) * 0.18 + w1) + 0.5 * rgNoise((p + t2 * e) * 0.43 - w2);
    vec3 n = normalize(u - (t1 * (hx - h0) + t2 * (hz - h0)) / e * 0.6 * fade);
    vec3 r = reflect(rd, n);
    float cosi = max(dot(-rd, n), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - cosi, 5.0);
    float day = clamp(dot(u, gPSun) * 2.0 + 0.3, 0.0, 1.0);
    vec3 skyR = mix(vec3(0.01, 0.015, 0.03), vec3(0.25, 0.4, 0.7), day * smoothstep(-0.2, 0.3, dot(r, u)));
    vec3 glint = gPSunCol * pow(max(dot(r, gPSun), 0.0), 400.0) * 3.0 * smoothstep(-0.05, 0.05, dot(u, gPSun));
    float depth = max(-m.a, 0.0);
    vec3 bed = mix(m.rgb * (gPSunCol * max(dot(u, gPSun), 0.0) * 0.6 + planetSky(u, u)), vec3(0.008, 0.03, 0.05), smoothstep(0.5, 14.0, depth));
    return mix(bed, skyR, fres * 0.9 + 0.05) + glint;
}

// March the ray over the ground (the map's triangles) up to tMax: where it meets it, or -1
float planetGroundHit(vec3 ro, vec3 rd, float tMax)
{
    float R = plR();
    float t0;
    float t1;
    if (!sphereSpan(ro, rd, R + rwW(3).y + 2.0, t0, t1)) return -1.0;
    float t = max(t0, 0.0);
    float tEnd = min(t1, tMax);
    float tPrev = t;
    for (int i = 0; i < 220; i++) {
        if (t > tEnd) return -1.0;
        vec3 p = ro + rd * t;
        float r = length(p);
        float above = r - (R + plGround(p / r));
        if (above < 0.0) {
            float lo = tPrev;
            float hi = t;
            for (int k = 0; k < 7; k++) {
                float mid = 0.5 * (lo + hi);
                vec3 q = ro + rd * mid;
                float rq = length(q);
                if (rq - (R + plGround(q / rq)) < 0.0) hi = mid;
                else lo = mid;
            }
            return hi;
        }
        tPrev = t;
        t += clamp(above * 0.55, 0.25 + t * 0.0015, 60.0);
    }
    return -1.0;
}

vec3 planetGroundShade(vec3 p, vec3 rd, float t)
{
    vec3 u = normalize(p);
    vec4 m = plMap(0, u);
    vec3 n = plGroundNormal(u);
    float fine = 1.0 - smoothstep(60.0, 220.0, t);
    float detail = mix(0.92, 0.72 + 0.5 * rwNoise2(vec2(dot(p, vec3(0.19, 0.0, 0.11)), dot(p, vec3(0.0, 0.17, 0.08))))
                                    * rwNoise2(vec2(dot(p, vec3(0.031, 0.04, 0.0)), dot(p, vec3(0.0, 0.02, 0.05))) + 0.4), fine);
    vec3 albedo = m.rgb * detail;
    albedo = mix(albedo, mix(albedo, vec3(0.2, 0.19, 0.18), 0.6), smoothstep(0.82, 0.68, dot(n, u)));
    albedo *= mix(1.0, 0.7, smoothstep(0.6, 0.05, m.a));
    float ndl = max(dot(n, gPSun), 0.0);
    float sh = 1.0;
    float shadowFar = smoothstep(240.0, 170.0, t);
    if (ndl > 0.0 && shadowFar > 0.0) {
        RwHit hs;
        if (plTraceThings(p + n * 0.05, gPSun, 90.0, RW_M_SHADOW, true, hs)) sh = 1.0 - shadowFar;
    }
    return albedo * (gPSunCol * ndl * sh + planetSky(n, u)) + planetLights(u, m.rgb, t);
}

vec3 planetThingShade(RwHit h, vec3 ro, vec3 rd)
{
    vec3 p = ro + rd * h.t;
    vec3 u = normalize(p);
    int kind = rwTriKind(h.tri);
    vec3 n = plThingNormal(h);
    if (dot(n, rd) > 0.0) n = -n;
    vec4 m = plMap(0, u);
    vec2 look = plThingLook(h.inst);
    float t = h.t;
    vec3 albedo;
    vec3 emit = vec3(0.0);
    if (kind == RW_K_ROCK) {
        float strata = rwNoise2(vec2(dot(p, u) * 0.21, dot(p, vec3(0.003, 0.002, 0.004))));
        albedo = mix(m.rgb, vec3(0.2, 0.19, 0.18), 0.55) * (0.72 + 0.5 * strata);
        float top = smoothstep(0.72, 0.92, dot(n, u));
        albedo = mix(albedo, m.rgb * 0.85, top * 0.5 * (1.0 - look.x));
        albedo = mix(albedo, PSNOW, top * look.x);
    } else {
        float dens;
        vec2 uv = rwTriUv(h.tri, h.bc, dens);
        albedo = rwToLinear(RW_ATLAS(uv, rwAtlasLod(dens, t)).rgb);
        albedo *= 0.86 + 0.28 * look.y;
        albedo = mix(albedo, m.rgb, kind == RW_K_FOLIAGE ? smoothstep(80.0, 300.0, t) : smoothstep(700.0, 1600.0, t) * 0.7);
        albedo = mix(albedo, PSNOW, look.x * smoothstep(0.45, 0.8, dot(n, u)));
        if (albedo.g > 0.3 && albedo.b > 0.26 && albedo.r < 0.09) emit = albedo * 1.6;
    }
    float occl = mix(0.55, 1.0, smoothstep(0.0, 2.5, length(p) - plR() - m.a));
    float ndl = max(dot(n, gPSun), 0.0);
    float sh = 1.0;
    float shadowFar = smoothstep(240.0, 170.0, t);
    if (ndl > 0.0 && shadowFar > 0.0) {
        RwHit hs;
        if (plTraceThings(p + n * 0.03, gPSun, 90.0, RW_M_SHADOW, true, hs)) sh = 1.0 - shadowFar;
    }
    float night = 1.0 - clamp(dot(u, gPSun) * 2.0 + 0.3, 0.0, 1.0);
    return albedo * (gPSunCol * ndl * sh + planetSky(n, u) * occl) + emit * (0.4 + 2.5 * night);
}

// The sea-level sphere from far off, coloured from the map
vec3 planetFar(vec3 p, vec3 rd, float t)
{
    vec3 u = normalize(p);
    float lv = smoothstep(2500.0, 5000.0, t) + smoothstep(9000.0, 18000.0, t);
    int l0 = int(floor(min(lv, 1.999)));
    vec4 m = plMap(l0, u);
    if (lv - float(l0) > 0.001 && l0 < 2) m = mix(m, plMap(l0 + 1, u), lv - float(l0));
    vec3 land = m.rgb * (gPSunCol * max(dot(u, gPSun), 0.0) + planetSky(u, u)) + planetLights(u, m.rgb, t);
    if (m.a > 0.3) return land;
    return mix(land, planetWater(p, rd, t), smoothstep(0.3, -0.4, m.a));
}

// The planet along a ray in its frame from ro, up to tMax metres: what it adds, how much of what's behind shows, how far
vec3 planetLook(vec3 ro, vec3 rd, float tMax, out float trans, out float tHit)
{
    trans = 1.0;
    tHit = 1e9;
    float R = plR();
    float a0;
    float a1;
    if (!sphereSpan(ro, rd, R + P_AIR_TOP, a0, a1) || a0 > tMax) return vec3(0.0);
    bool doNear = length(ro) - R < 6000.0;
    float tSurf = 1e9;
    vec3 col = vec3(0.0);
    float s0;
    float s1;
    float tSea = sphereSpan(ro, rd, R, s0, s1) && s0 > 0.0 ? s0 : 1e9;
    if (doNear) {
        float reach = min(min(tMax, P_NEAR), tSea);
        float tg = planetGroundHit(ro, rd, reach);
        RwHit h;
        bool thing = plTraceThings(ro, rd, tg > 0.0 ? tg : min(reach, P_NEAR), RW_M_ALL, false, h);
        if (thing) {
            col = planetThingShade(h, ro, rd);
            tSurf = h.t;
        } else if (tg > 0.0) {
            col = planetGroundShade(ro + rd * tg, rd, tg);
            tSurf = tg;
        } else if (tSea < min(tMax, P_NEAR)) {
            col = planetWater(ro + rd * tSea, rd, tSea);
            tSurf = tSea;
        }
    }
    if (tSurf > 1e8 && tSea < tMax) {
        col = planetFar(ro + rd * tSea, rd, tSea);
        tSurf = tSea;
    }
    float tr;
    vec3 glow = planetAir(ro, rd, min(tSurf, tMax), tr);
    if (tSurf < 1e8) {
        trans = 0.0;
        tHit = tSurf;
        return col * tr + glow;
    }
    trans = tr;
    return glow;
}


#endif
