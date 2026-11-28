// Grass: individual blades traced per pixel through the thin layer of grass above the ground, after the procedural
// grass of Ghost of Tsushima (Wohllaib, GDC 2021): blades gather in clumps that share a height, a tint and an outward
// lean, a rolling wind field bends them in waves that cross whole hillsides, the player pushes them aside, and each
// blade is shaded with a rounded normal, a root-to-tip colour and occlusion, and light glowing through it from behind.
// Far away, where blades are smaller than a pixel, the same field is drawn as a canopy whose colour, sheen and wind
// waves match the blades on average.
//
// The tracing: every blade is a thin tapered stem rooted in its own cell of a fine grid. Wind, clump spread and the
// player's push are a smooth shear of space that grows with height above the ground, so in sheared space every blade
// stands straight up inside its cell; the ray is walked cell by cell through that space, and in each cell the closest
// approach of the ray to that cell's blade gives an antialiased coverage.

#define G_CELL   0.034     // metres per blade cell
#define G_HMAX   0.72      // the tallest clump
#define G_HMEAN  0.3      // the canopy's average height, where the far canopy is drawn
#define G_R0     0.006    // a blade's half width at its root
#define G_HREF   0.5       // the wind's bend is given for a blade this tall
#define G_NEAR   24.0      // blades are traced out to here,
#define G_FADE   15.0      // and fade into the canopy from here
#define G_STEPS  110

// the grass layer's ceiling above the ground (an upper bound: rock only removes grass), shrinking to the canopy's
// average height in the distance where the canopy is drawn
float grassTopBound(vec4 tt, float t)
{
    float slope = length(tt.ba);
    float a = tt.g * (1.0 - smoothstep(0.75, 1.25, slope));
    return sqrt(a) * mix(G_HMAX * 1.25, G_HMEAN, smoothstep(G_FADE, G_NEAR, t));
}

vec4 hash42(vec2 p)
{
    vec4 p4 = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
    p4 += dot(p4, p4.wzxy + 33.33);
    return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}
// value noise with its gradient
vec3 vnoiseD(vec2 p)
{
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
    float a = hash12(i), b = hash12(i + vec2(1, 0)), c = hash12(i + vec2(0, 1)), d = hash12(i + vec2(1, 1));
    float k = a - b - c + d;
    return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}

// the wind's bend at a point: the tip displacement of a G_HREF tall blade. Gusts roll downwind as broad waves.
vec2 grassWind(vec2 p, out float wave)
{
    vec2 wd = windDir();
    float ws = windSpeed();
    float t = iTime;
    float g = gust(p, t);
    float n = vnoise(p * 0.16 - wd * t * (0.35 + ws * 0.07));
    float n2 = vnoise(p * 0.55 + vec2(-wd.y, wd.x) * 3.0 - wd * t * (0.9 + ws * 0.12));
    wave = clamp(n * g * 1.3, 0.0, 1.0);
    float s = (0.018 + 0.011 * ws) * (0.2 + 1.25 * wave + 0.35 * n2);
    vec2 dir = normalize(wd + 0.45 * vec2(n2 - 0.5, n - 0.5));
    return dir * s;
}

// the clump field: smooth noise whose peaks are the clumps' centres. Blades grow taller near a peak and lean away
// from it (down the gradient), so each clump fans out like a fountain.
struct Clump { float h; vec2 spread; float tint; };
Clump clumpAt(vec2 p, float broad)
{
    vec3 n = vnoiseD(p * 1.7);
    vec3 m = vnoiseD(p * 0.6 + 7.3);
    Clump c;
    float v = n.x * 0.7 + m.x * 0.3;
    c.h = mix(0.12, G_HMAX, smoothstep(0.3, 0.95, v)) * broad;
    c.spread = -(n.yz * 1.7 * 0.7 + m.yz * 0.6 * 0.3) * 0.13;
    c.tint = m.x;
    return c;
}

struct GrassLight { vec3 sun; vec3 sky; vec3 skyUp; float vis; };

// one blade's colour where the ray meets it. u: 0 at the root to 1 at the tip; n faces the viewer.
vec3 shadeBlade(GrassLight L, vec3 n, vec3 v, float u, float hgt, vec4 hb, float tint, float tipDry, float sunDepth, float far)
{
    // colour: dark at the root, lush in the middle, sun-bleached yellow-green at the tip; clumps and blades vary
    vec3 root = vec3(0.025, 0.05, 0.012), mid = vec3(0.075, 0.15, 0.025), tip = vec3(0.24, 0.27, 0.07);
    vec3 alb = mix(mix(root, mid, smoothstep(0.0, 0.45, u)), tip, smoothstep(0.45, 1.0, u) * (0.5 + 0.5 * tipDry));
    alb *= mix(vec3(0.8, 1.05, 0.85), vec3(1.2, 1.0, 0.75), tint) * (0.8 + 0.4 * hb.z);
    if (hb.w > 0.93) alb = mix(alb, vec3(0.3, 0.24, 0.12), smoothstep(0.1, 0.6, u));   // a few dry, straw blades
    vec3 l = SUN_DIR;
    float NoL = dot(n, l);
    // sunlight reaching down into the grass
    float sunT = exp(-2.2 * max(sunDepth, 0.0) / SUN_DIR.y);
    vec3 h = normalize(v + l);
    float NoH = max(dot(n, h), 0.0);
    // a waxy sheen, rougher and weaker where the blades are too small to see: far away a field's gloss is only a hint
    float a = mix(0.16, 0.45, far);
    float NoV = max(dot(n, v), 0.05);
    float spec = D_GGX(NoH, a) * V_SmithGGX(NoV, max(NoL, 0.0), a) * (0.04 + 0.1 * pow(1.0 - max(dot(v, h), 0.0), 5.0)) * mix(1.0, 0.3, far);
    vec3 front = alb * max(NoL, 0.0) / 3.14159;
    vec3 trans = alb * vec3(1.1, 1.25, 0.55) * max(-NoL, 0.0) * 0.6 / 3.14159;   // light through the blade
    vec3 col = L.sun * L.vis * sunT * (front + trans + spec * max(NoL, 0.0));
    // sky: occluded toward the root, and by the canopy around
    float ao = mix(0.12, 1.0, pow(u, 0.8)) * mix(0.55, 1.0, smoothstep(0.0, 0.6, hgt));
    col += alb * mix(L.sky, L.skyUp, 0.5) * ao;
    return col;
}

// the far canopy: the grassland scan seen from above, tinted to the blades' palette, lit like a field of blades
vec3 shadeCanopy(GrassLight L, vec3 p, vec3 N, vec3 v, float t, float amount, vec2 dx, vec2 dy)
{
    float wave;
    vec2 w = grassWind(p.xz, wave);
    vec4 gA = texG(iChannel6, G_GRASS, p.xz, dx, dy);
    vec3 scan = toLinear(gA.rgb);
    float lum = luma(scan);
    vec3 alb = mix(vec3(0.06, 0.12, 0.022), vec3(0.17, 0.21, 0.055), smoothstep(0.08, 0.3, lum));
    alb = mix(alb, scan * vec3(0.7, 0.95, 0.5), 0.3);
    Clump c = clumpAt(p.xz, 1.0);
    alb *= mix(vec3(0.8, 1.05, 0.85), vec3(1.2, 1.0, 0.75), c.tint);
    // where the wind presses the grass down, its lit upper sides and sheen show: the waves of Tsushima's fields
    vec3 nb = normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.4) + vec3(w.x, 0.0, w.y) * 1.6);
    float NoL = dot(nb, SUN_DIR);
    float back = pow(max(dot(-v, SUN_DIR), 0.0), 3.0);
    vec3 col = L.sun * L.vis * alb * (max(NoL, 0.0) * 0.55 + 0.25 * back * 1.5) / 3.14159;
    vec3 h = normalize(v + SUN_DIR);
    col += L.sun * L.vis * alb * 0.12 * pow(max(dot(nb, h), 0.0), 8.0) * (0.4 + wave);
    col += alb * L.skyUp * 0.62;
    col *= 0.9 + 0.35 * wave;
    return col;
}

struct GrassHit { vec3 col; float T; float t; int kind; };   // kind 0 reached the ground, 1 left through the top, 2 ran out

// trace the grass from where the ray enters the grass layer; the ground under it is shaded by shadeTerrain
GrassHit traceGrass(vec3 ro, vec3 rd, float t0)
{
    GrassHit R;
    R.col = vec3(0.0); R.T = 1.0; R.t = t0; R.kind = 2;
    vec3 p0 = ro + rd * t0;
    vec4 tt0 = terrainTex(p0.xz);
    vec3 N = normalize(vec3(-tt0.b, 1.0, -tt0.a));

    // light for the whole pixel: shadows are taken once, where the ray enters the grass
    GrassLight L;
    L.sun = sunColor() * 3.14159;
    L.vis = cloudShadow(p0);
    if (dot(N, SUN_DIR) > -0.2) L.vis *= min(terrainShadow(p0 + N * 0.3), t0 < 120.0 ? palmShadow(p0 + N * 0.3, SUN_DIR) : 1.0);
    else L.vis = 0.0;
    L.sky = skyIrradiance(normalize(N + vec3(0.0, 0.3, 0.0)));
    L.skyUp = skyIrradiance(vec3(0.0, 1.0, 0.0));
    vec3 v = -rd;

    float wave;
    vec2 W = grassWind(p0.xz, wave);
    float bend = length(W) / G_HREF;
    float shrink = 1.0 - 0.35 * bend * bend;               // a bent blade's tip is lower
    float broad = mix(0.7, 1.2, vnoise(p0.xz * 0.09 + 3.0));
    vec3 feet = sgStateV3(S_FEET);
    float pixR = tan(radians(36.0)) / iResolution.y;        // a pixel's half size per metre of distance
    float fadeK = smoothstep(G_FADE, G_NEAR, t0);

    float t = t0;
    float meanT = -1.0;
    if (fadeK >= 1.0)
    {
        // only the canopy out here: the ground below shows through where the grass is thin
        float y0 = p0.y - tt0.r;
        float dydt0 = rd.y - dot(tt0.ba, rd.xz);
        meanT = t0;
        R.kind = 0;
        R.t = t0 + y0 / max(-dydt0, 0.02);
    }
    else for (int i = 0; i < G_STEPS; i++)
    {
        vec3 p = ro + rd * t;
        vec4 tt = terrainTex(p.xz);
        float y = p.y - tt.r;
        float dydt = rd.y - dot(tt.ba, rd.xz);
        if (meanT < 0.0 && y < G_HMEAN * tt.g) meanT = t;
        if (y <= 0.0) { R.kind = 0; R.t = t; break; }
        float top = grassTopBound(tt, t);   // the same ceiling the terrain march used
        if (y > top)
        {
            if (dydt >= 0.0) { R.kind = 1; R.t = t; break; }   // out of the grass, going up
            t += (y - top) / -dydt + 0.002;
            continue;
        }
        float amt = tt.g * (1.0 - smoothstep(0.75, 1.25, length(tt.ba)));
        // the shear at this height, and how fast it changes along the ray
        Clump c = clumpAt(p.xz, broad);
        // above every blade around here: drop straight to the clump's height instead of walking cell by cell
        float hLocal = c.h * sqrt(amt) * shrink + 0.015;
        if (y > hLocal && dydt < 0.0)
        {
            t += min((y - hLocal) / -dydt, 0.35 / max(length(rd.xz), 0.05)) + 0.002;
            continue;
        }
        vec2 push = p.xz - feet.xz;
        float pd = length(push);
        vec2 P = pd < 0.9 ? push / max(pd, 1e-3) * 0.9 * (1.0 - pd / 0.9) * (1.0 - pd / 0.9) : vec2(0.0);
        vec2 lin = c.spread + P;                            // lean that grows linearly with height
        vec2 shear = W * (y * y / (G_HREF * G_HREF)) * G_HREF + lin * y;
        vec2 dsh = W * (2.0 * y / G_HREF) + lin;
        vec2 s = p.xz - shear;
        vec2 vs = rd.xz - dsh * dydt;                       // the ray's velocity in sheared space
        vec2 sc = s / G_CELL;
        vec2 cell = floor(sc);
        vec2 f = sc - cell;
        vec2 vc = vs / G_CELL;
        vec2 tx = vec2(vc.x > 0.0 ? (1.0 - f.x) / vc.x : vc.x < 0.0 ? -f.x / vc.x : 1e9,
                       vc.y > 0.0 ? (1.0 - f.y) / vc.y : vc.y < 0.0 ? -f.y / vc.y : 1e9);
        float dtExit = min(min(tx.x, tx.y), 0.25);
        if (dydt < 0.0) dtExit = min(dtExit, y / -dydt + 0.001);

        vec4 hb = hash42(cell);
        if (hb.w < 0.35 + 0.65 * amt)
        {
            vec2 root = (cell + 0.12 + 0.76 * hb.xy) * G_CELL;
            float hB = c.h * sqrt(amt) * (0.6 + 0.4 * hb.z) * shrink;
            vec2 d0 = root - s;
            float dtc = clamp(dot(d0, vs) / max(dot(vs, vs), 1e-8), 0.0, dtExit);
            float yc = y + dydt * dtc;
            if (yc > 0.0 && yc < hB)
            {
                float u = yc / hB;
                // a flutter of its own, bigger at the tip
                vec2 fl = vec2(sin(iTime * (5.0 + 3.0 * hb.x) + hb.y * 40.0), cos(iTime * (4.0 + 2.0 * hb.y) + hb.x * 30.0)) * (0.002 + 0.0007 * windSpeed()) * u * u;
                vec2 off = s + vs * dtc - root - fl;
                float dist = length(off);
                float r = G_R0 * (0.75 + 0.5 * hb.y) * pow(1.0 - u, 0.6);
                float pr = (t + dtc) * pixR;
                float cov = clamp((r + pr - dist) / (2.0 * pr), 0.0, 1.0) * min(1.0, 2.0 * r / (r + pr));
                if (cov > 0.002)
                {
                    // the blade's facing: its own angle, turned to the viewer; rounded across its width
                    float ang = hb.x * 6.2832 + hb.z * 3.0;
                    vec3 fdir = vec3(cos(ang), 0.0, sin(ang));
                    if (dot(fdir, v) < 0.0) fdir = -fdir;
                    vec3 side = vec3(-fdir.z, 0.0, fdir.x);
                    float lat = clamp(dot(off, side.xz) / max(r, 1e-4), -1.0, 1.0);
                    vec2 dshc = W * (2.0 * yc / G_HREF) + lin;
                    vec3 T = normalize(vec3(dshc.x, 1.0, dshc.y));
                    vec3 n = normalize(fdir + side * lat * 0.75);
                    n = normalize(n - T * dot(n, T) + vec3(0.0, 0.15, 0.0));
                    // far blades: their normals settle toward the canopy's, so the sheen doesn't sparkle
                    float farB = smoothstep(0.6, 3.0, pr / G_R0);
                    n = normalize(mix(n, normalize(N + vec3(0.0, 1.0, 0.0)), farB * 0.7));
                    float sunDepth = c.h * sqrt(amt) * 0.75 - yc;
                    vec3 bc = shadeBlade(L, n, v, u, yc, hb, c.tint, hb.y, sunDepth, farB);
                    R.col += R.T * cov * bc;
                    R.T *= 1.0 - cov;
                    if (R.T < 0.015) { R.kind = 3; R.t = t + dtc; break; }
                }
            }
        }
        t += dtExit + 2e-4;
        R.t = t;
    }
    if (meanT < 0.0) meanT = R.t;

    // beyond the blades' range: the canopy, mixed in as they fade
    if (fadeK > 0.0 || R.kind == 2)
    {
        vec3 q = ro + rd * meanT;
        vec3 dpdx, dpdy;
        pixelFootprint(q, N, dpdx, dpdy);
        float amt = grassAmount(q.xz, terrainTex(q.xz));
        vec3 cc = shadeCanopy(L, q, N, v, meanT, amt, dpdx.xz, dpdy.xz);
        if (R.kind == 2) { R.col += R.T * cc; R.T = 0.0; }
        if (fadeK > 0.0)
        {
            float cover = smoothstep(0.0, 0.35, amt);
            R.col = mix(R.col, cc * cover, fadeK);
            R.T = mix(R.T, 1.0 - cover, fadeK);
        }
    }
    // the ground under the grass: sun gets through where the canopy is thin
    g_sunMul = exp(-2.2 * G_HMEAN * broad * 0.9 / SUN_DIR.y * smoothstep(0.0, 0.5, tt0.g));
    g_aoMul = mix(1.0, 0.3, smoothstep(0.0, 0.5, tt0.g));
    return R;
}
