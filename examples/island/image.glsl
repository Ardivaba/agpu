#include "world.glsl"
// The island, rendered: a raymarch of the baked terrain, the two-cascade ocean and the palms, composited over the sky
// and the volumetric clouds. iChannel0 = the swell, iChannel1 = the chop, iChannel2 = the clouds, iChannel3 = terrain.

// ---------------------------------------------------------------------------------------------------------------------
// terrain and the sand
// ---------------------------------------------------------------------------------------------------------------------
vec4 terrainTex(vec2 p)
{
    vec2 uv = p / (2.0 * TERR_EXT) + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(-26.0, 0.0, 0.0, 1.0);
    return textureLod(iChannel3, uv, 0.0);
}
float terrainH(vec2 p) { return terrainTex(p).r; }

uint tileTag(ivec2 I)
{
    ivec2 tile = ivec2(floor(vec2(I) / float(FP_N)));
    return uint((tile.x + 512) | ((tile.y + 512) << 10));
}
float fpAt(ivec2 I)
{
    ivec2 g = ivec2(mod(vec2(I), float(FP_N)));
    int base = S_FPGRID + (g.y * FP_N + g.x) * 2;
    return sgStateU(base + 1) == tileTag(I) ? sgStateF(base) : 0.0;
}
// a cheap bilinear read of the footprint grid (inside the parallax and shadow marches)
float footprintsLin(vec2 w)
{
    vec2 c = w / FP_CELL - 0.5;
    vec2 f = fract(c);
    ivec2 I = ivec2(floor(c));
    return mix(mix(fpAt(I), fpAt(I + ivec2(1, 0)), f.x), mix(fpAt(I + ivec2(0, 1)), fpAt(I + ivec2(1, 1)), f.x), f.y);
}
// a smooth (cubic B-spline) read of the footprint grid, so the prints have soft, curved walls instead of texel steps
vec4 bspline(float f) { float f2 = f * f, f3 = f2 * f; return vec4((1.0 - f) * (1.0 - f) * (1.0 - f), 3.0 * f3 - 6.0 * f2 + 4.0, -3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0, f3) / 6.0; }
float footprints(vec2 w)
{
    vec2 c = w / FP_CELL - 0.5;
    ivec2 I = ivec2(floor(c));
    vec2 f = c - vec2(I);
    vec4 wx = bspline(f.x), wy = bspline(f.y);
    float s = 0.0;
    for (int y = 0; y < 4; y++)
    {
        float row = 0.0;
        for (int x = 0; x < 4; x++) row += wx[x] * fpAt(I + ivec2(x - 1, y - 1));
        s += wy[y] * row;
    }
    return s;
}

// small sand detail: wind ripples across the wind, grain, plus the footprints near the player
float sandDetail(vec2 p, bool prints)
{
    vec2 wd = windDir();
    vec2 ac = vec2(-wd.y, wd.x);
    float ph = dot(p, wd) * 7.0 + vnoise(p * 0.9) * 5.0 + vnoise(p * 0.21) * 9.0;
    float ripple = (0.5 + 0.5 * sin(ph)) * 0.005 * smoothstep(0.2, 0.7, vnoise(p * 0.15 + 3.0));
    float d = ripple + (vnoise(p * 17.0) - 0.5) * 0.0005;
    if (prints) d += footprints(p);
    return d;
}

// ---------------------------------------------------------------------------------------------------------------------
// the ocean
// ---------------------------------------------------------------------------------------------------------------------
vec4 waves(vec2 p)
{
    vec4 a = textureLod(iChannel0, p / LA, 0.0);
    vec4 b = textureLod(iChannel1, p / LB, 0.0);
    return vec4(a.xyz + b.xyz, a.w + 0.6 * b.w);
}
// waves die down over the shallows
float waveScale(vec2 p) { float h = terrainH(p); return mix(0.4, 1.0, smoothstep(-0.3, -7.0, h)); }
// the water's height above xz (the displacement moves the surface sideways, so find the point that lands here)
float waterH(vec2 p, out float foam)
{
    vec2 q = p;
    float s = waveScale(p);
    vec4 w;
    for (int i = 0; i < 3; i++) { w = waves(q); q = p - w.xz * s; }
    w = waves(q);
    foam = w.w * s;
    // the swash on the beach: the water line breathes up and down the sand
    float runup = 0.25 + 0.2 * sin(iTime * 1.1 + p.x * 0.05 + p.y * 0.04) + 0.15 * sin(iTime * 0.37 + p.y * 0.02);
    return w.y * s + (1.0 - s) * (runup - 0.1);
}
float waterH(vec2 p) { float f; return waterH(p, f); }

float traceOcean(vec3 ro, vec3 rd, float tmax)
{
    const float MAXH = 3.5;
    float t = 0.0;
    if (ro.y > MAXH) { if (rd.y >= 0.0) return -1.0; t = (ro.y - MAXH) / -rd.y; }
    float pt = t;
    for (int i = 0; i < 90; i++)
    {
        vec3 p = ro + rd * t;
        float d = p.y - waterH(p.xz);
        if (d < 0.0)
        {
            float a = pt, b = t;
            for (int k = 0; k < 6; k++) { float m = 0.5 * (a + b); vec3 q = ro + rd * m; if (q.y - waterH(q.xz) < 0.0) b = m; else a = m; }
            return b;
        }
        pt = t;
        t += max(d * 0.55, 0.02 + t * 0.003);
        if (t > tmax || (rd.y > 0.0 && p.y > MAXH)) break;
    }
    if (rd.y < 0.0 && t > tmax * 0.9) return min(tmax, ro.y / -rd.y);   // far away: the mean surface
    return -1.0;
}

vec3 oceanNormal(vec2 p, float dist)
{
    float e = 0.05 + dist * 0.0025;
    float h0 = waterH(p), hx = waterH(p + vec2(e, 0.0)), hz = waterH(p + vec2(0.0, e));
    return normalize(vec3(h0 - hx, e, h0 - hz));
}

// ---------------------------------------------------------------------------------------------------------------------
// the palms
// ---------------------------------------------------------------------------------------------------------------------
// distance to a 3D quadratic bezier (Inigo Quilez), .y = the curve parameter of the closest point
vec2 sdBezier(vec3 pos, vec3 A, vec3 B, vec3 C)
{
    vec3 a = B - A, b = A - 2.0 * B + C, c = a * 2.0, d = A - pos;
    float kk = 1.0 / max(dot(b, b), 1e-6);
    float kx = kk * dot(a, b), ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0, kz = kk * dot(d, a);
    vec2 res;
    float p = ky - kx * kx, p3 = p * p * p, q = kx * (2.0 * kx * kx - 3.0 * ky) + kz, h = q * q + 4.0 * p3;
    if (h >= 0.0)
    {
        h = sqrt(h);
        vec2 x = (vec2(h, -h) - q) / 2.0;
        vec2 uv = sign(x) * pow(abs(x), vec2(1.0 / 3.0));
        float t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
        vec3 qq = d + (c + b * t) * t;
        res = vec2(dot(qq, qq), t);
    }
    else
    {
        float z = sqrt(-p), v = acos(q / (p * z * 2.0)) / 3.0, m = cos(v), n = sin(v) * 1.732050808;
        vec2 t = clamp(vec2(m + m, -n - m) * z - kx, 0.0, 1.0);
        vec3 qx = d + (c + b * t.x) * t.x, qy = d + (c + b * t.y) * t.y;
        float dx = dot(qx, qx), dy = dot(qy, qy);
        res = dx < dy ? vec2(dx, t.x) : vec2(dy, t.y);
    }
    res.x = sqrt(res.x);
    return res;
}
vec3 bez(vec3 A, vec3 B, vec3 C, float t) { return mix(mix(A, B, t), mix(B, C, t), t); }
vec3 bezT(vec3 A, vec3 B, vec3 C, float t) { return normalize(mix(B - A, C - B, t)); }

struct Palm { vec3 base, mid, top; float h, seed; vec3 wind; float g; };

Palm getPalm(int i)
{
    vec4 tr = sgStateV4(S_TREES + i * 4);
    Palm P;
    P.h = tr.z;
    P.seed = tr.w;
    P.base = vec3(tr.x, terrainH(tr.xy) - 0.3, tr.y);
    vec2 out2 = normalize(tr.xy + vec2(0.001));
    vec2 lean = normalize(out2 + (hash22(tr.xy) - 0.5) * 1.2) * (0.25 + 0.3 * tr.w) * P.h;   // palms lean seawards
    vec2 wd = windDir();
    P.g = gust(tr.xy, iTime) * (0.85 + 0.3 * sin(iTime * (1.7 + tr.w) + tr.w * 30.0));
    P.wind = vec3(wd.x, 0.0, wd.y) * windSpeed() * P.g;
    vec3 sway = P.wind * 0.011 * P.h;
    P.top = P.base + vec3(lean.x, P.h, lean.y) + sway;
    P.mid = P.base + vec3(lean.x * 0.15, P.h * 0.55, lean.y * 0.15) + sway * 0.25;
    return P;
}

// returns distance; mat: 1 trunk, 2 frond, 3 coconut. uvw: x = along (0..1), y = across
float sdPalm(vec3 p, Palm P, out float mat, out vec2 uvw)
{
    vec2 tb = sdBezier(p, P.base, P.mid, P.top);
    float rings = 0.012 * smoothstep(0.3, 1.0, abs(sin(tb.y * P.h * 7.0)));
    float trunk = tb.x - mix(0.24, 0.15, tb.y) - rings;
    mat = 1.0;
    uvw = vec2(tb.y, 0.0);
    float d = trunk;
    vec3 crown = P.top;
    // coconuts
    for (int k = 0; k < 3; k++)
    {
        float a = float(k) * 2.1 + P.seed * 6.0;
        float dc = length(p - (crown + vec3(cos(a) * 0.28, -0.32 - 0.05 * float(k), sin(a) * 0.28))) - 0.14;
        if (dc < d) { d = dc; mat = 3.0; }
    }
    // fronds
    vec3 lp = p - crown;
    if (dot(lp, lp) < 49.0)
    {
        // pinnate fronds: a long arching rib with rows of narrow leaflets hanging from it in a V
        const int NF = 15;
        vec3 wn = P.wind / max(length(P.wind), 1e-3);
        float ws = length(P.wind);
        // fronds sit evenly round the crown (with a little jitter): only the ones on p's side can be nearest
        float pa = atan(lp.z, lp.x) - P.seed * 5.0;
        int f0 = int(floor(pa / 6.2831853 * float(NF) + 0.5));
        bool nearCrown = dot(lp.xz, lp.xz) < 0.36;
        for (int k = -1; k <= 1 + (nearCrown ? NF - 3 : 0); k++)
        {
            int f = ((f0 + k) % NF + NF) % NF;
            float hf = hash11(float(f) + P.seed * 10.0);
            float a = (float(f) + (hf - 0.5) * 0.4) / float(NF) * 6.2831853 + P.seed * 5.0;
            vec3 dir = vec3(cos(a), 0.0, sin(a));
            float age = fract(float(f) * 0.618 + P.seed);                     // old fronds hang low, young ones stand up
            float rise = mix(1.6, -0.2, age) + 0.3 * hf;
            float len = 4.2 + 1.3 * hash11(float(f) * 1.7 + P.seed * 20.0);
            float downwind = 0.5 + 0.5 * dot(dir, wn);
            float flut = sin(iTime * (4.0 + 3.0 * hf) + float(f) * 2.0 + P.seed * 9.0) * 0.006 * ws;
            vec3 B = crown + dir * len * 0.42 + vec3(0.0, rise, 0.0) + P.wind * 0.018;
            vec3 C = crown + dir * len * 0.92 + vec3(0.0, -0.8 - age * 2.6 + flut, 0.0) + P.wind * (0.03 + 0.05 * downwind) * (0.7 + 0.3 * P.g);
            vec3 mid = (crown + C) * 0.5;
            if (length(p - mid) > len * 0.6 + 1.2) continue;
            vec2 fb = sdBezier(p, crown, B, C);
            float t = fb.y;
            vec3 q = bez(crown, B, C, t);
            vec3 T = bezT(crown, B, C, t);
            vec3 S = normalize(cross(T, vec3(0.0, 1.0, 0.0)) + 1e-4);
            vec3 N = cross(S, T);
            vec3 v = p - q;
            float lat = dot(v, S), ver = dot(v, N);
            float w = 0.62 * pow(max(sin(3.14159 * t), 0.0), 0.5) * smoothstep(0.04, 0.22, t);
            ver += lat * lat * 1.3 + abs(lat) * 0.55;                         // leaflets hang down from the rib in a V
            ver += sin(abs(lat) * 7.0 - iTime * (6.0 + ws * 0.4) + t * 23.0) * 0.004 * ws * abs(lat);   // and flutter
            float blade = max(abs(ver) - 0.012, abs(lat) - w);
            // separate leaflets: narrow strips swept back towards the tip, 9 cm apart
            const float SP = 0.15;
            float ph = (t * len + abs(lat) * 0.55) / SP;
            float strip = (abs(fract(ph) - 0.5) - 0.17) * SP;                   // < 0 inside a leaflet
            blade = max(blade, strip * smoothstep(0.04, 0.12, abs(lat)));
            float rib = length(v) - mix(0.04, 0.012, t);
            float fd = min(blade, rib);
            if (fd < d) { d = fd; mat = 2.0; uvw = vec2(t, lat / max(w, 0.01)); }
        }
    }
    return d;
}

float palmBound(Palm P, vec3 ro, vec3 rd, out float t0, out float t1)
{
    vec3 c = mix(P.base, P.top, 0.62);
    float r = P.h * 0.5 + 4.8;
    vec3 oc = ro - c;
    float b = dot(oc, rd), cc = dot(oc, oc) - r * r, h = b * b - cc;
    if (h < 0.0) return -1.0;
    h = sqrt(h);
    t0 = -b - h; t1 = -b + h;
    return t1;
}

float tracePalms(vec3 ro, vec3 rd, float tmax, out int hit, out float mat, out vec2 uvw)
{
    float best = tmax;
    hit = -1;
    for (int i = 0; i < NTREES; i++)
    {
        vec4 tr = sgStateV4(S_TREES + i * 4);
        if (tr.z <= 0.0) continue;
        Palm P = getPalm(i);
        float t0, t1;
        if (palmBound(P, ro, rd, t0, t1) < 0.0 || t0 > best || t1 < 0.0) continue;
        float t = max(t0, 0.02);
        for (int s = 0; s < 72; s++)
        {
            float m; vec2 u;
            float d = sdPalm(ro + rd * t, P, m, u);
            if (d < 0.002 * t + 0.003) { if (t < best) { best = t; hit = i; mat = m; uvw = u; } break; }
            t += d * 0.65;
            if (t > min(t1, best)) break;
        }
    }
    return hit >= 0 ? best : -1.0;
}

float palmShadow(vec3 ro, vec3 rd)
{
    float sh = 1.0;
    for (int i = 0; i < NTREES; i++)
    {
        vec4 tr = sgStateV4(S_TREES + i * 4);
        if (tr.z <= 0.0) continue;
        Palm P = getPalm(i);
        float t0, t1;
        if (palmBound(P, ro, rd, t0, t1) < 0.0 || t1 < 0.0) continue;
        float t = max(t0, 0.05);
        for (int s = 0; s < 16; s++)
        {
            float m; vec2 u;
            float d = sdPalm(ro + rd * t, P, m, u);
            sh = min(sh, 12.0 * d / t);
            if (sh < 0.02) return 0.0;
            t += max(d * 0.8, 0.05);
            if (t > t1) break;
        }
    }
    return clamp(sh, 0.0, 1.0);
}

// ---------------------------------------------------------------------------------------------------------------------
// sky, light, shadows
// ---------------------------------------------------------------------------------------------------------------------
vec3 sunColor() { return mix(vec3(1.0, 0.87, 0.7) * 3.1, vec3(0.36, 0.39, 0.43), rainAmount()); }

vec3 skyColor(vec3 rd)
{
    float rain = rainAmount();
    float y = max(rd.y, 0.0);
    vec3 zen = mix(vec3(0.12, 0.33, 0.78), vec3(0.28, 0.31, 0.36), rain);
    vec3 hor = mix(vec3(0.62, 0.78, 0.92), vec3(0.5, 0.53, 0.56), rain);
    vec3 c = mix(hor, zen, pow(y, 0.45));
    float sd = max(dot(rd, SUN_DIR), 0.0);
    c += vec3(1.0, 0.75, 0.45) * pow(sd, 6.0) * 0.35 * (1.0 - rain);
    c += vec3(1.0, 0.9, 0.7) * (pow(sd, 900.0) * 60.0 + pow(sd, 300.0) * 0.5) * (1.0 - rain) * (1.0 - rain);
    if (rd.y < 0.0) c = mix(hor * 0.9, vec3(0.1, 0.25, 0.32), smoothstep(0.0, -0.4, rd.y));
    c += sgStateF(S_FLASH) * vec3(0.5, 0.55, 0.7) * (1.0 - y * 0.5);
    return c;
}

// a cheap stand-in for the clouds, for reflections and cloud shadows
float cloudCover2D(vec2 xz)
{
    vec2 wd = windDir();
    float tw = sgStateF(S_TIME);
    vec2 q = xz * 0.00085 + wd * tw * (0.0012 + windSpeed() * 0.00045);
    float n = fbm2(q * 1.3 + 3.0, 4);
    float cov = mix(0.42, 0.82, rainAmount());
    return smoothstep(1.0 - cov, 1.0 - cov + 0.25, n);
}
float cloudShadow(vec3 p)
{
    vec3 q = p + SUN_DIR * ((1100.0 - p.y) / SUN_DIR.y);
    return 1.0 - 0.75 * cloudCover2D(q.xz);
}

float terrainShadow(vec3 p)
{
    float sh = 1.0, t = 0.3;
    for (int i = 0; i < 28; i++)
    {
        vec3 q = p + SUN_DIR * t;
        float d = q.y - terrainH(q.xz);
        sh = min(sh, 6.0 * d / t);
        if (sh < 0.0 || q.y > 45.0) break;
        t += max(d * 0.5, 0.4 + t * 0.06);
    }
    return clamp(sh, 0.0, 1.0);
}

vec3 fogged(vec3 col, float t, vec3 rd)
{
    float rain = rainAmount();
    float k = 1.0 - exp(-t * mix(0.00045, 0.0032, rain));
    vec3 fc = mix(skyColor(vec3(rd.x, 0.02, rd.z)), vec3(0.5, 0.53, 0.56), rain);
    return mix(col, fc, k);
}

// ---------------------------------------------------------------------------------------------------------------------
// materials
// ---------------------------------------------------------------------------------------------------------------------
#include "terrain_pbr.glsl"
#include "grass.glsl"

vec3 shadePalm(vec3 p, vec3 rd, float t, int idx, float mat, vec2 uvw)
{
    Palm P = getPalm(idx);
    float e = 0.004 + t * 0.0005;
    float m; vec2 u;
    vec3 n = normalize(vec3(
        sdPalm(p + vec3(e, 0, 0), P, m, u) - sdPalm(p - vec3(e, 0, 0), P, m, u),
        sdPalm(p + vec3(0, e, 0), P, m, u) - sdPalm(p - vec3(0, e, 0), P, m, u),
        sdPalm(p + vec3(0, 0, e), P, m, u) - sdPalm(p - vec3(0, 0, e), P, m, u)));
    if (dot(n, rd) > 0.0) n = -n;
    vec3 albedo;
    float trans = 0.0;
    if (mat < 1.5) albedo = vec3(0.42, 0.33, 0.24) * (0.75 + 0.25 * sin(uvw.x * P.h * 7.0)) * (0.8 + 0.2 * vnoise(p.xz * 9.0 + p.y));
    else if (mat < 2.5)
    {
        albedo = mix(vec3(0.18, 0.4, 0.06), vec3(0.42, 0.52, 0.12), smoothstep(0.4, 1.0, abs(uvw.y)) * 0.6 + uvw.x * 0.3);
        albedo *= 0.8 + 0.2 * hash11(floor(uvw.x * 30.0) + P.seed * 50.0);
        trans = 1.0;
    }
    else albedo = vec3(0.32, 0.36, 0.12);
    albedo *= 0.6;
    float sh = cloudShadow(p) * palmShadow(p + n * 0.03, SUN_DIR);
    float ndl = max(dot(n, SUN_DIR), 0.0);
    float back = pow(max(dot(rd, SUN_DIR), 0.0), 3.0) * trans;
    vec3 sky = mix(vec3(0.36, 0.52, 0.78), vec3(0.42, 0.45, 0.5), rainAmount());
    float ao = mat < 1.5 ? mix(0.5, 1.0, smoothstep(P.h * 0.8, P.h * 0.2, p.y - P.base.y)) : 0.8;
    vec3 col = albedo * (sunColor() * (ndl + trans * 0.35 * (1.0 - ndl)) * sh + sky * 0.8 * ao);
    col += vec3(0.55, 0.75, 0.15) * sunColor() * back * sh * 0.35;   // light glowing through the leaves
    return col;
}

vec3 caustics(vec2 p)
{
    float t = iTime * 0.7;
    vec2 q = p * 0.9;
    float c = 0.0;
    for (int i = 0; i < 3; i++)
    {
        q += vec2(sin(q.y * 1.3 + t), cos(q.x * 1.1 - t)) * 0.6;
        c += pow(abs(sin(q.x * 2.0) * sin(q.y * 2.0)), 6.0);
    }
    return vec3(0.9, 1.0, 1.0) * c * 0.9;
}

vec3 shadeOcean(vec3 p, vec3 ro, vec3 rd, float t)
{
    float foam;
    waterH(p.xz, foam);
    vec3 n = oceanNormal(p.xz, t);
    if (t < 60.0)
    {
        vec2 q = p.xz * 3.0 + windDir() * iTime * 1.5;
        float c0 = vnoise(q) + 0.5 * vnoise(q * 2.3 + 5.0), cx = vnoise(q + vec2(0.1, 0.0)) + 0.5 * vnoise((q + vec2(0.1, 0.0)) * 2.3 + 5.0), cz = vnoise(q + vec2(0.0, 0.1)) + 0.5 * vnoise((q + vec2(0.0, 0.1)) * 2.3 + 5.0);
        n = normalize(n + vec3(c0 - cx, 0.0, c0 - cz) * 0.35 * (1.0 - t / 60.0) * (0.4 + windSpeed() * 0.06));
    }
    float rain = rainAmount();
    // raindrops: rings on the water
    if (rain > 0.02 && t < 40.0)
    {
        vec2 g = p.xz * 2.0;
        vec2 cell = floor(g);
        vec2 ff = fract(g) - 0.5;
        float ph = fract(iTime * 1.3 + hash12(cell) * 7.0);
        vec2 off = (hash22(cell) - 0.5) * 0.6;
        float r = length(ff - off);
        float ring = sin(r * 40.0 - ph * 30.0) * smoothstep(ph * 0.5, ph * 0.5 - 0.05, r) * (1.0 - ph) * rain;
        n = normalize(n + vec3((ff - off).x, 0.0, (ff - off).y) * ring * 0.8);
    }
    float cosi = max(dot(n, -rd), 0.0);
    float fres = (0.02 + 0.98 * pow(1.0 - cosi, 5.0)) * mix(0.75, 0.55, smoothstep(50.0, 600.0, t));
    vec3 rr = reflect(rd, n);
    rr.y = abs(rr.y);
    vec3 refl = mix(skyColor(rr), skyColor(normalize(rr + vec3(0.0, 0.35, 0.0))), 0.45);
    float cc = cloudCover2D((p + rr * ((1100.0 - p.y) / max(rr.y, 0.05))).xz);
    refl = mix(refl, mix(vec3(0.95, 0.93, 0.9), vec3(0.45, 0.47, 0.5), rain), cc * 0.75);
    float sh = cloudShadow(p);
    vec3 hv = normalize(SUN_DIR - rd);
    float rough = mix(0.035, 0.12, rain);
    float ndh = max(dot(n, hv), 0.0);
    float a2 = rough * rough;
    float D = a2 / (3.14159 * pow(ndh * ndh * (a2 - 1.0) + 1.0, 2.0));
    vec3 spec = sunColor() * D * fres * 0.25 * sh;

    // the water body: deep blue, turquoise over the sand, glowing through the crests
    float seabed = terrainH(p.xz);
    float depth = max(p.y - seabed, 0.0);
    vec3 deep = mix(vec3(0.0, 0.035, 0.09), vec3(0.015, 0.04, 0.045), rain);
    vec3 body = deep;
    vec3 refr = refract(rd, n, 1.0 / 1.333);
    if (depth < 12.0)
    {
        // look through the water to the sand
        float tb = depth / max(-refr.y, 0.15);
        vec3 bp = p + refr * tb;
        vec3 bed = shadeTerrain(bp, refr, t + tb, true);
        bed += caustics(bp.xz) * sunColor() * 0.12 * sh * exp(-depth * 0.25);
        vec3 absorb = exp(-vec3(0.38, 0.06, 0.045) * tb * 1.2);
        vec3 shallow = mix(vec3(0.01, 0.22, 0.25), vec3(0.04, 0.2, 0.22), rain);
        body = mix(shallow * (1.0 - absorb), deep, smoothstep(4.0, 12.0, depth)) + bed * absorb * (1.0 - smoothstep(6.0, 12.0, depth));
    }
    float crest = smoothstep(-0.2, 1.4, p.y);
    vec3 sss = vec3(0.05, 0.5, 0.42) * pow(max(dot(rd, SUN_DIR), 0.0), 3.0) * crest * 0.6 * (1.0 - rain * 0.6);
    sss += vec3(0.02, 0.22, 0.2) * crest * 0.3 * (0.5 + 0.5 * dot(n, SUN_DIR));
    vec3 col = mix(body + sss * sh, refl, fres) + spec;

    // foam: the cascades' breaking crests, the surf line over the shallows, and the swash on the sand
    float shore = 1.0 - smoothstep(0.0, 1.4, depth);
    float surf = smoothstep(1.6, 0.5, depth) * (0.5 + 0.5 * sin(iTime * 1.1 + p.x * 0.05 + p.z * 0.04 + depth * 2.0));
    float fpat = vnoise(p.xz * 1.7 + vec2(iTime * 0.2, 0.0)) * 0.6 + vnoise(p.xz * 6.0 - iTime * 0.3) * 0.4;
    float f = clamp(foam, 0.0, 1.0) * smoothstep(0.35, 0.8, fpat + foam * 0.25);
    f = max(f, smoothstep(0.45, 0.85, fpat + shore * 0.6) * shore);
    f = max(f, surf * smoothstep(0.35, 0.7, fpat));
    vec3 foamCol = vec3(0.9, 0.93, 0.95) * (sunColor() * max(dot(n, SUN_DIR), 0.2) * sh * 0.16 + vec3(0.5, 0.6, 0.75) * 0.5);
    col = mix(col, foamCol, f * 0.92);
    return col;
}

// ---------------------------------------------------------------------------------------------------------------------
// rain on the lens
// ---------------------------------------------------------------------------------------------------------------------
float rainStreaks(vec2 fc, float rain)
{
    if (rain < 0.02) return 0.0;
    vec2 uv = fc / iResolution.y;
    vec2 wd = windDir();
    float yaw = sgStateF(S_YAW);
    float side = dot(wd, vec2(cos(yaw), -sin(yaw)));   // wind across the view slants the rain
    float s = 0.0;
    for (int l = 0; l < 3; l++)
    {
        float sc = 1.0 + float(l) * 0.8;
        vec2 q = uv * vec2(110.0, 4.0) * sc;
        q.x += q.y * side * 0.35 * windSpeed() / 10.0 * 25.0;
        q.y += iTime * (22.0 + float(l) * 9.0);
        vec2 cell = floor(q);
        float h = hash12(cell + float(l) * 31.0);
        float dropY = fract(q.y + h * 10.0);
        float x = abs(fract(q.x) - 0.5);
        s += step(h, 0.08 * rain) * smoothstep(0.06, 0.0, x) * smoothstep(0.0, 0.3, dropY) * (1.0 - dropY) / sc;
    }
    return s;
}

#define FAR 2500.0
// the first thing the ray meets on the island: the ground, or the top of the grass layer over it
float marchTerrain(vec3 ro, vec3 rd, float t, float tmax, float grass)
{
    float tPrev = t;
    for (int i = 0; i < 280; i++)
    {
        vec3 p = ro + rd * t;
        if (p.y > 48.0 && rd.y > 0.0) break;
        vec4 tt = terrainTex(p.xz);
        float d = p.y - tt.r - grassTopBound(tt, t) * grass;
        if (d < 0.001 * t)
        {
            float a = tPrev, b = t;   // the crossing is between the last step and this one
            for (int k = 0; k < 8; k++)
            {
                float m = 0.5 * (a + b);
                vec3 q = ro + rd * m;
                vec4 tq = terrainTex(q.xz);
                if (q.y - tq.r - grassTopBound(tq, m) * grass < 0.0) b = m; else a = m;
            }
            return b;
        }
        tPrev = t;
        t += max(d * 0.5, 0.02 + t * 0.005);
        if (t > tmax) break;
    }
    return -1.0;
}

// the grass from where the ray enters it, and the ground showing through it; kind 1 = the ray left through the top
vec3 shadeGrassAndGround(vec3 ro, vec3 rd, float t, out float Tleft, out float tLeft)
{
    Tleft = 0.0; tLeft = -1.0;
    vec3 p = ro + rd * t;
    if (grassTopBound(terrainTex(p.xz), 0.0) < 0.004) return shadeTerrain(p, rd, t, false);
    GrassHit g = traceGrass(ro, rd, t);
    vec3 col = g.col;
    if (g.T > 0.01)
    {
        if (g.kind == 0) col += g.T * shadeTerrain(ro + rd * g.t, rd, g.t, false);
        else if (g.kind == 1) { Tleft = g.T; tLeft = g.t; }
    }
    g_sunMul = 1.0; g_aoMul = 1.0;
    return col;
}
vec3 shadeGround(vec3 ro, vec3 rd, float t, float tO, vec3 sky)
{
    vec3 col = vec3(0.0);
    float T = 1.0;
    for (int k = 0; k < 3; k++)
    {
        float Tl, tl;
        vec3 c = shadeGrassAndGround(ro, rd, t, Tl, tl);
        col += T * (k == 0 ? c : fogged(c, t, rd));
        T *= Tl;
        if (T < 0.01) return col;
        // the ray grazed the grass on a crest and went on: what lies behind
        float t2 = marchTerrain(ro, rd, tl + 0.02, 700.0, 1.0);
        if (k == 0) tO = traceOcean(ro, rd, FAR);
        if (tO > tl && (t2 < 0.0 || tO < t2)) { col += T * fogged(shadeOcean(ro + rd * tO, ro, rd, tO), tO, rd); return col; }
        if (t2 < 0.0) return col + T * sky;
        t = t2;
    }
    // still skimming grass tops: settle on the ground itself
    float tg = marchTerrain(ro, rd, t, 700.0, 0.0);
    return col + T * (tg > 0.0 ? fogged(shadeTerrain(ro + rd * tg, rd, tg, false), tg, rd) : sky);
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord / iResolution.xy;
    vec3 ro = eyeBase();
    // swimming: the eye rides the waves
    float swim = sgStateF(S_SWIM);
    if (swim > 0.01) ro.y = mix(ro.y, waterH(ro.xz) + 0.32, swim);
    vec3 rd;
    cameraRay(uv, iResolution.xy, ro, rd);
    // the neighbouring pixels' rays: texture footprints for the terrain
    g_ro = ro; g_rd = rd;
    cameraRay(uv + vec2(1.0 / iResolution.x, 0.0), iResolution.xy, ro, g_rdx);
    cameraRay(uv + vec2(0.0, 1.0 / iResolution.y), iResolution.xy, ro, g_rdy);

    float tT = marchTerrain(ro, rd, 0.05, 700.0, 1.0);
    float tO = traceOcean(ro, rd, tT > 0.0 ? tT : FAR);
    float tmax = tT > 0.0 ? tT : FAR;
    if (tO > 0.0) tmax = min(tmax, tO);
    int pi; float pm; vec2 puv;
    float tP = tracePalms(ro, rd, tmax, pi, pm, puv);

    vec3 col;
    float tHit = -1.0;
    if (tP > 0.0) { tHit = tP; col = shadePalm(ro + rd * tP, rd, tP, pi, pm, puv); }
    else if (tO > 0.0 && (tT < 0.0 || tO < tT)) { tHit = tO; col = shadeOcean(ro + rd * tO, ro, rd, tO); }
    vec4 cl = texture(iChannel2, uv);
    vec3 sky = skyColor(rd) * cl.a + cl.rgb;
    if (tP < 0.0 && !(tO > 0.0 && (tT < 0.0 || tO < tT)) && tT > 0.0) { tHit = tT; col = shadeGround(ro, rd, tT, tO, sky); }

    if (tHit < 0.0) col = sky;
    else col = fogged(col, tHit, rd);

    // rain: streaks, a grey veil
    float rain = rainAmount();
    col = mix(col, vec3(0.45, 0.48, 0.5), rain * 0.18);
    col += vec3(0.7, 0.75, 0.8) * rainStreaks(fragCoord, rain) * 0.35;

    col = aces(col * 0.85);
    col = pow(col, vec3(1.0 / 2.2));
    vec2 v = uv - 0.5;
    col *= 1.0 - dot(v, v) * 0.35;
    fragColor = vec4(col, 1.0);
}
