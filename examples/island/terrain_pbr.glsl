// The terrain's material: scanned PBR textures (two 8192 atlases of four 4096 tiles, tools/fetch-textures.mjs),
// parallax displacement near the eye, and physically based shading.
//   iChannel4: rgb albedo (sRGB), a roughness      iChannel5: rg normal xy (OpenGL), b height, a ambient occlusion
//   tiles: 0 dry beach (30 m) | 1 sand grain, close up (1.8 m) | 2 wet sand (2 m) | 3 jungle floor (3 m)
//   iChannel6 / iChannel7: the same layout at 2K tiles: 0 mossy rock (3 m) | 1 grassland from above (15 m)
//                                                       2 soil (2 m)       | 3 cliffs (aerial rocks, 14 m)

#define T_BEACH  0
#define T_GRAIN  1
#define T_WET    2
#define T_JUNGLE 3
const float TILE_M[4] = float[](30.0, 1.8, 2.0, 3.0);
#define G_ROCK  0
#define G_GRASS 1
#define G_SOIL  2
#define G_CLIFF 3
const float GTILE_M[4] = float[](3.0, 15.0, 2.0, 14.0);

// the ground under the grass: how much sun gets down through the blades, and how much sky (set by the grass tracer)
float g_sunMul = 1.0, g_aoMul = 1.0;

// the pixel's rays (set by mainImage): the footprint of a pixel on a surface, for texture filtering
vec3 g_ro, g_rd, g_rdx, g_rdy;

void pixelFootprint(vec3 p, vec3 n, out vec3 dpdx, out vec3 dpdy)
{
    float d = dot(p - g_ro, n);
    dpdx = g_ro + g_rdx * (d / min(dot(g_rdx, n), -1e-4)) - p;
    dpdy = g_ro + g_rdy * (d / min(dot(g_rdy, n), -1e-4)) - p;
}

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3  toLinear(vec3 c) { return c * c * (c * 0.305306 + 0.682171) + c * 0.012522; }   // fast sRGB → linear

// one atlas tile, wrapped, with explicit gradients (uv in tile units). Mips stop at 32x so a tile's border bleed (2^lod
// texels) stays inside the clamped margin.
vec4 atlasTile(sampler2D s, int tile, vec2 uv, vec2 dx, vec2 dy)
{
    float px = float(textureSize(s, 0).x) * 0.5;   // texels per tile
    float rho = max(length(dx), length(dy)) * px;
    float k = rho > 32.0 ? 32.0 / rho : 1.0;
    float m = (max(rho * k, 1.0) + 0.5) / px;
    vec2 f = clamp(fract(uv), vec2(m), vec2(1.0 - m));
    vec2 org = vec2(float(tile & 1), float(tile >> 1)) * 0.5;
    return textureGrad(s, org + f * 0.5, dx * k * 0.5, dy * k * 0.5);
}

// two samples at different offsets, picked by a slow noise, so the tile never visibly repeats (after Inigo Quilez)
vec4 atlasNoTile(sampler2D s, int tile, vec2 uv, vec2 dx, vec2 dy, out float blend)
{
    float l = vnoise(uv * 0.45 + float(tile) * 17.0) * 7.0;
    float ia = floor(l);
    blend = smoothstep(0.25, 0.75, fract(l));
    vec2 oa = sin(vec2(3.0, 7.0) * ia), ob = sin(vec2(3.0, 7.0) * (ia + 1.0));
    vec4 a = atlasTile(s, tile, uv + oa, dx, dy);
    if (blend < 0.001) return a;
    vec4 b = atlasTile(s, tile, uv + ob, dx, dy);
    return mix(a, b, blend);
}
vec4 tex(sampler2D s, int tile, vec2 xz, vec2 dx, vec2 dy)
{
    float b;
    float m = TILE_M[tile];
    return atlasNoTile(s, tile, xz / m, dx / m, dy / m, b);
}
vec4 texG(sampler2D s, int tile, vec2 xz, vec2 dx, vec2 dy)
{
    float b;
    float m = GTILE_M[tile];
    return atlasNoTile(s, tile, xz / m, dx / m, dy / m, b);
}

// rock: steep slopes, and outcrops breaking through the grass
float rockMask(vec2 p, float slope)
{
    float n = vnoise(p * 0.07 + 11.0) * 0.65 + vnoise(p * 0.31) * 0.35;
    return smoothstep(0.8, 1.15, slope + (n - 0.5) * 0.6);
}
float grassAmount(vec2 p, vec4 tt) { return tt.g * (1.0 - clamp(rockMask(p, length(tt.ba)), 0.0, 1.0)); }

// ---- displacement ---------------------------------------------------------------------------------------------------
// The detail surface sits just under the baked terrain: the beach's ripples (5 cm), the grains (1.2 cm), footprints.
#define D_RIPPLE 0.05
#define D_GRAIN  0.012
float detailHeight(vec2 xz, vec2 dx, vec2 dy, float sandAmt, bool prints)
{
    float h = 0.0;
    if (sandAmt > 0.0)
    {
        h += (tex(iChannel5, T_BEACH, xz, dx, dy).b - 1.0) * D_RIPPLE * sandAmt;
        h += (tex(iChannel5, T_GRAIN, xz, dx, dy).b - 1.0) * D_GRAIN * sandAmt;
    }
    if (prints) h += footprintsLin(xz);
    return h;
}

// march the ray below the baked surface onto the detail surface (parallax occlusion, done on the real ray)
vec3 displaceHit(vec3 p, vec3 rd, vec2 dx, vec2 dy, float sandAmt, bool prints, out float depthBelow)
{
    float maxS = min((D_RIPPLE + D_GRAIN + 0.03) / max(-rd.y, 0.06), 0.9);
    const int N = 16;
    float ds = maxS / float(N);
    float s = 0.0, prevS = 0.0;
    float prevDiff = 1.0;
    for (int i = 0; i <= N; i++)
    {
        vec3 q = p + rd * s;
        float surf = terrainH(q.xz) + detailHeight(q.xz, dx, dy, sandAmt, prints);
        float diff = q.y - surf;
        if (diff <= 0.0)
        {
            // between the last two steps: where the height difference crosses zero
            float a = prevDiff / max(prevDiff - diff, 1e-6);
            s = mix(prevS, s, a);
            break;
        }
        prevS = s; prevDiff = diff;
        s += ds;
    }
    vec3 q = p + rd * s;
    depthBelow = terrainH(q.xz) - q.y;
    return q;
}

// tiny shadows from the ripples, grains and footprints when the sun is low
float detailShadow(vec3 q, vec2 dx, vec2 dy, float sandAmt, bool prints)
{
    float sh = 1.0;
    float s = 0.01;
    for (int i = 0; i < 7; i++)
    {
        vec3 r = q + SUN_DIR * s;
        float surf = terrainH(r.xz) + detailHeight(r.xz, dx, dy, sandAmt, prints);
        sh = min(sh, clamp(((r.y - surf) / s) * 4.0 + 0.6, 0.0, 1.0));
        s *= 1.6;
        if (s > 0.6) break;
    }
    return sh;
}

// ---- physically based shading ---------------------------------------------------------------------------------------
float D_GGX(float NoH, float a) { float a2 = a * a; float d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (3.14159 * d * d); }
float V_SmithGGX(float NoV, float NoL, float a)
{
    float a2 = a * a;
    float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
    float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
    return 0.5 / max(gv + gl, 1e-5);
}
vec3 F_Schlick(vec3 f0, float VoH) { return f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0); }
float Fd_Burley(float NoV, float NoL, float LoH, float rough)
{
    float f90 = 0.5 + 2.0 * rough * LoH * LoH;
    return (1.0 + (f90 - 1.0) * pow(1.0 - NoL, 5.0)) * (1.0 + (f90 - 1.0) * pow(1.0 - NoV, 5.0)) / 3.14159;
}
vec3 envBRDF(vec3 f0, float rough, float NoV)   // Karis' analytic fit of the split-sum lookup
{
    const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022), c1 = vec4(1.0, 0.0425, 1.04, -0.04);
    vec4 r = rough * c0 + c1;
    float a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
    vec2 AB = vec2(-1.04, 1.04) * a004 + r.zw;
    return f0 * AB.x + AB.y;
}
// the sky's light arriving round a normal (cosine-weighted average radiance), for diffuse ambient
vec3 skyIrradiance(vec3 n)
{
    float rain = rainAmount();
    vec3 zen = mix(vec3(0.17, 0.33, 0.66), vec3(0.3, 0.32, 0.36), rain);
    vec3 hor = mix(vec3(0.5, 0.62, 0.76), vec3(0.42, 0.44, 0.47), rain);
    vec3 gnd = mix(vec3(0.34, 0.3, 0.24), vec3(0.2, 0.2, 0.2), rain) * 0.6;
    vec3 c = n.y > 0.0 ? mix(hor, zen, n.y) : mix(hor, gnd, -n.y);
    c += vec3(1.0, 0.8, 0.55) * 0.18 * max(dot(n, SUN_DIR), 0.0) * (1.0 - rain);   // the sunlit side of the sky
    c += vec3(0.62, 0.5, 0.34) * 0.45 * clamp(1.0 - n.y, 0.0, 1.0) * (1.0 - rain * 0.7);   // warm light bounced off the sunlit sand
    return c + sgStateF(S_FLASH) * vec3(0.4, 0.45, 0.6);
}

struct Surface { vec3 albedo; float rough; vec3 n; float ao; float f0; float film; };

vec3 lightSurface(Surface s, vec3 p, vec3 v, float sunVis, float sunSpecVis)
{
    vec3 n = s.n;
    float NoV = clamp(dot(n, v), 1e-4, 1.0);
    vec3 l = SUN_DIR;
    vec3 h = normalize(v + l);
    float NoL = max(dot(n, l), 0.0), NoH = max(dot(n, h), 0.0), LoH = max(dot(l, h), 0.0), VoH = max(dot(v, h), 0.0);
    float a = max(s.rough * s.rough, 0.002);
    vec3 E = sunColor() * 3.14159;
    vec3 F = F_Schlick(vec3(s.f0), VoH);
    vec3 spec = D_GGX(NoH, a) * V_SmithGGX(NoV, NoL, a) * F;
    vec3 diff = s.albedo * Fd_Burley(NoV, NoL, LoH, s.rough) * (1.0 - F);
    vec3 col = (diff * sunVis + spec * sunSpecVis) * E * NoL;
    // ambient: the sky's irradiance, and its reflection blurred by roughness
    vec3 r = reflect(-v, n);
    r.y = abs(r.y);
    vec3 envSpec = mix(skyColor(r), skyIrradiance(r), smoothstep(0.1, 0.7, s.rough));
    float specOcc = clamp(pow(NoV + s.ao, exp2(-16.0 * a - 1.0)) - 1.0 + s.ao, 0.0, 1.0);
    vec3 kS = envBRDF(vec3(s.f0), s.rough, NoV);
    col += s.albedo * skyIrradiance(n) * s.ao * (1.0 - kS) + envSpec * kS * specOcc;
    // a thin film of water (the swash, puddles in rain): a smooth dielectric layer on top
    if (s.film > 0.001)
    {
        vec3 nf = normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.85));
        float NoVf = clamp(dot(nf, v), 1e-4, 1.0);
        vec3 hf = normalize(v + l);
        float af = 0.0025;
        float Ff = 0.02 + 0.98 * pow(1.0 - NoVf, 5.0);
        vec3 specF = vec3(D_GGX(max(dot(nf, hf), 0.0), af) * V_SmithGGX(NoVf, max(dot(nf, l), 0.0), af) * Ff) * E * max(dot(nf, l), 0.0) * sunSpecVis;
        vec3 rf = reflect(-v, nf); rf.y = abs(rf.y);
        col = mix(col, col * (1.0 - Ff) + skyColor(rf) * Ff + specF, s.film);
    }
    return col;
}

// ---- the terrain ----------------------------------------------------------------------------------------------------
vec3 tangentToWorld(vec3 t, vec3 N)
{
    vec3 T = normalize(vec3(1.0, 0.0, 0.0) - N * N.x);
    vec3 B = normalize(cross(T, N));   // along +z when N is up
    return normalize(T * t.x + B * t.y + N * t.z);
}
vec3 unpackNormal(vec4 c) { vec2 xy = c.rg * 2.0 - 1.0; return vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.0))); }
vec3 whiteout(vec3 a, vec3 b) { return normalize(vec3(a.xy + b.xy, a.z * b.z)); }

vec3 shadeTerrain(vec3 p, vec3 rd, float t, bool underwater)
{
    vec4 tt = terrainTex(p.xz);
    vec3 N = normalize(vec3(-tt.b, 1.0, -tt.a));
    float veg = tt.g;
    vec3 rockN = N;
    float sandAmt = 1.0 - smoothstep(0.0, 0.6, veg);
    bool prints = t < 30.0 && !underwater;

    vec3 dpdx, dpdy;
    pixelFootprint(p, N, dpdx, dpdy);
    vec2 dx = dpdx.xz, dy = dpdy.xz;

    // parallax: find the real (displaced) surface near the eye
    float depthBelow = 0.0;
    vec3 q = p;
    bool detail = t < 16.0;
    if (detail) q = displaceHit(p, rd, dx, dy, sandAmt, prints, depthBelow);

    // the wet line: the swash, rain, and the damp sand pressed into a footprint
    float h = tt.r;
    float rain = rainAmount();
    float runup = 0.25 + 0.2 * sin(iTime * 1.1 + q.x * 0.05 + q.z * 0.04) + 0.15 * sin(iTime * 0.37 + q.z * 0.02);
    float wet = max(1.0 - smoothstep(runup + 0.05, runup + 1.1, h), rain * 0.9);
    float film = (1.0 - smoothstep(runup - 0.05, runup + 0.12, h)) * 0.85 + rain * 0.35 * smoothstep(0.0, -0.01, depthBelow - 0.03);
    float fpd = prints ? footprints(q.xz) : 0.0;
    wet = max(wet, smoothstep(-0.004, -0.03, fpd) * 0.1);
    if (underwater) { wet = 1.0; film = 0.0; }

    // ---- the sand ----
    vec4 bA = tex(iChannel4, T_BEACH, q.xz, dx, dy), bN = tex(iChannel5, T_BEACH, q.xz, dx, dy);
    // the scan is a cool grey beach with its shadows baked in: compress it round its average, warm it to coral sand
    vec3 dryAlb = toLinear(bA.rgb);
    dryAlb = 0.44 + (dryAlb - 0.44) * 0.55;
    dryAlb *= vec3(1.06, 0.9, 0.66);   // warm coral sand, albedo ~0.45 / 0.4 / 0.29
    float dryRough = mix(0.82, 1.0, bA.a);
    vec3 nT = unpackNormal(bN);
    float ao = mix(1.0, bN.a, 0.5);
    float nearW = 1.0 - smoothstep(8.0, 30.0, t);
    if (nearW > 0.0)
    {
        vec4 gA = tex(iChannel4, T_GRAIN, q.xz, dx, dy), gN = tex(iChannel5, T_GRAIN, q.xz, dx, dy);
        float gl = luma(toLinear(gA.rgb));
        dryAlb *= mix(1.0, 0.75 + 0.5 * gl / 0.18, 0.35 * nearW);   // grain-scale light and dark
        nT = whiteout(nT, mix(vec3(0.0, 0.0, 1.0), unpackNormal(gN), nearW));
        ao *= mix(1.0, gN.a, 0.4 * nearW);
    }
    // wet sand: darker (water fills the pores), smoother; its own close-up micro relief
    vec3 wetAlb = pow(dryAlb, vec3(1.6)) * 0.62;
    float wetRough = 0.38;
    if (wet > 0.01)
    {
        vec4 wN = tex(iChannel5, T_WET, q.xz, dx, dy), wA = tex(iChannel4, T_WET, q.xz, dx, dy);
        wetRough = mix(0.22, 0.55, wA.a);
        nT = normalize(mix(nT, whiteout(nT * vec3(0.5, 0.5, 1.0), unpackNormal(wN)), wet));
    }
    // footprints: their slope, from the grid
    if (prints)
    {
        float fe = FP_CELL;
        float f0 = footprints(q.xz), fx = footprints(q.xz + vec2(fe, 0.0)), fz = footprints(q.xz + vec2(0.0, fe));
        nT = whiteout(nT, normalize(vec3(-(fx - f0) / fe, -(fz - f0) / fe, 1.0)));
    }
    vec3 albedo = mix(dryAlb, wetAlb, wet);
    float rough = mix(dryRough, wetRough, wet);

    // ---- soil and rock where the island is vegetated ----
    float rock = 0.0;
    if (veg > 0.01)
    {
        rock = clamp(rockMask(q.xz, length(tt.ba)), 0.0, 1.0);
        // soil: the forest floor scan, darker and damper under the grass
        vec4 sA = texG(iChannel6, G_SOIL, q.xz, dx, dy), sN = texG(iChannel7, G_SOIL, q.xz, dx, dy);
        vec3 sAlb = toLinear(sA.rgb) * vec3(0.8, 0.82, 0.7);
        albedo = mix(albedo, sAlb, veg);
        rough = mix(rough, mix(0.75, 0.95, sA.a), veg);
        nT = normalize(mix(nT, unpackNormal(sN), veg));
        ao *= mix(1.0, sN.a, veg);
    }
    if (rock > 0.01)
    {
        // rock, projected three ways so steep faces don't stretch: large mossy cliffs, with the mossy rock scan up close
        vec3 w = pow(abs(N), vec3(4.0));
        w /= w.x + w.y + w.z;
        vec3 rA = vec3(0.0), rN = vec3(0.0);
        float rR = 0.0, rO = 0.0;
        for (int a = 0; a < 3; a++)
        {
            if (w[a] < 0.02) continue;
            vec2 uv = a == 0 ? q.zy : a == 1 ? q.xz : q.xy;
            vec2 ux = a == 0 ? dpdx.zy : a == 1 ? dpdx.xz : dpdx.xy, uy = a == 0 ? dpdy.zy : a == 1 ? dpdy.xz : dpdy.xy;
            vec4 cA = texG(iChannel6, G_CLIFF, uv, ux, uy), cN = texG(iChannel7, G_CLIFF, uv, ux, uy);
            vec3 alb = toLinear(cA.rgb);
            vec3 tn = unpackNormal(cN);
            if (t < 25.0)
            {
                vec4 mA = texG(iChannel6, G_ROCK, uv, ux, uy), mN = texG(iChannel7, G_ROCK, uv, ux, uy);
                float k = 1.0 - smoothstep(10.0, 25.0, t);
                alb *= mix(1.0, luma(toLinear(mA.rgb)) / 0.12, 0.45 * k);
                tn = whiteout(tn, mix(vec3(0.0, 0.0, 1.0), unpackNormal(mN), k));
            }
            // whiteout triplanar: each projection's normal, swizzled back to world space
            vec3 nw = a == 0 ? vec3(tn.xy + N.zy, abs(tn.z) * N.x).zyx
                    : a == 1 ? vec3(tn.xy + N.xz, abs(tn.z) * N.y).xzy
                    :          vec3(tn.xy + N.xy, abs(tn.z) * N.z);
            rA += alb * w[a]; rN += nw * w[a]; rR += cA.a * w[a]; rO += cN.a * w[a];
        }
        rockN = normalize(rN);
        albedo = mix(albedo, rA * vec3(0.7, 0.7, 0.62), rock);
        rough = mix(rough, mix(0.6, 0.95, rR), rock);
        ao *= mix(1.0, rO, rock);
    }
    // far away, the scan's tile would repeat: blend towards its average colour
    float far = smoothstep(180.0, 450.0, t);
    albedo = mix(albedo, toLinear(vec3(0.71, 0.68, 0.6)) * vec3(1.12, 1.03, 0.86) * 1.08 * (1.0 - veg) + veg * toLinear(vec3(0.3, 0.27, 0.2)), far * (1.0 - rock));

    vec3 n = tangentToWorld(nT, N);
    if (rock > 0.01) n = normalize(mix(n, rockN, rock));
    // ambient occlusion: the texture's, the palms', and being down in a footprint or a trough
    for (int i = 0; i < NTREES; i++)
    {
        vec4 tr = sgStateV4(S_TREES + i * 4);
        ao *= mix(0.6, 1.0, smoothstep(0.0, 4.5, length(q.xz - tr.xy)));
    }
    ao *= 1.0 - clamp(depthBelow * 3.0, 0.0, 0.2);
    ao *= g_aoMul;

    // sunlight: clouds, the hills, the palms, and the sand's own relief
    float vis = cloudShadow(q) * g_sunMul;
    if (!underwater && dot(N, SUN_DIR) > 0.0)
    {
        vis *= min(terrainShadow(p + N * 0.05), t < 120.0 ? palmShadow(p + N * 0.05, SUN_DIR) : 1.0);
        if (detail && vis > 0.01) vis *= mix(1.0, detailShadow(q, dx, dy, sandAmt, prints), 0.8 * (1.0 - smoothstep(9.0, 16.0, t)));
    }

    Surface s;
    s.albedo = albedo; s.rough = rough; s.n = n; s.ao = ao; s.f0 = 0.04; s.film = film;
    vec3 v = -rd;
    vec3 col = lightSurface(s, q, v, vis, vis);

    // glints: individual quartz grains catching the sun, close up on dry sand
    if (t < 10.0 && wet < 0.5 && vis > 0.2)
    {
        vec2 cell = floor(q.xz * 520.0);
        vec2 hh = hash22(cell);
        vec3 gn = normalize(vec3(hh.x - 0.5, 0.55, hh.y - 0.5) + n * 0.3);
        vec3 hv = normalize(v + SUN_DIR);
        float g = pow(max(dot(gn, hv), 0.0), 900.0) * step(0.86, hash12(cell + 3.1));
        float px = length(dpdx) * 520.0;                       // grains per pixel: average glints out when they shrink
        col += sunColor() * g * vis * 6.0 / max(px * px, 1.0) * (1.0 - wet) * (1.0 - smoothstep(4.0, 10.0, t)) * sandAmt;
    }
    return col;
}
