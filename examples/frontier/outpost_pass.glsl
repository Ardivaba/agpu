// Frontier Outpost: everything that is not geometry. The sky, the planet and its moon, the light shaft, the rigs' mist
// and the drone's smoke, the dust haze, the light wrap, the grade and the vignette, composited over the scene by depth.
//
// iChannel0 = scene colour (display-ready: exposed, ACES tonemapped, sRGB encoded, with the scene's own sky in it)
// iChannel1 = scene depth (view-space z in meters; the camera's far distance where there is only sky)
//
// Everything is fixed in the WORLD: every pixel's view ray is rebuilt from the scene camera (sg_camera, which the
// scene module declares in every pass), so sky, mist and smoke stay put when the camera moves or turns.
// All colours are display values (sRGB 0..1) fitted to the reference picture; see LOOK.md.

// ================================================================ placed by the layout: mist and smoke
// Positions are world meters (+Y up). If the *_ENTITY id is not 0, the rows of that table are in that entity's LOCAL
// space instead (the model's own meters) and follow its position, rotation and scale: give the rig's or the drone's
// scene entity id and read the nozzle positions off the model once.

// The irrigation rigs' spray. One row per rig: the two ends of the row of nozzles (at nozzle height) and how many
// nozzles spray between them. The mist falls from that line to MIST_GROUND.
const int  MIST_COUNT = 3;
const vec3 MIST_A[MIST_COUNT]       = vec3[](vec3(0.00, 1.90, 1.75), vec3(0.00, 1.90, 1.75), vec3(0.00, 1.90, 1.75));
const vec3 MIST_B[MIST_COUNT]       = vec3[](vec3(0.00, 1.90, 12.40), vec3(0.00, 1.90, 12.40), vec3(0.00, 1.30, 8.00));
const float MIST_NOZZLES[MIST_COUNT] = float[](6.0, 6.0, 6.0);
const uint MIST_ENTITY[MIST_COUNT]  = uint[](8u, 12u, 14u);   // near rig, middle rig, far rig (Irrigator_01 / _02 entities)
const float MIST_GROUND   = 0.0;     // world height the mist lands on
const float MIST_STRENGTH = 1.00;    // opacity of the densest mist
const float MIST_SPREAD   = 0.90;    // how wide a nozzle's fan is at the ground, in nozzle spacings

// The drone's smoke. One row per trail: where it leaves the drone and where it meets the ground (always world).
const int  SMOKE_COUNT = 3;
const vec3 SMOKE_FROM[SMOKE_COUNT] = vec3[](vec3(-1.30, 0.20, -0.60), vec3(0.00, 0.20, 0.40), vec3(1.30, 0.20, -0.60));
const vec3 SMOKE_TO[SMOKE_COUNT]   = vec3[](vec3(-17.03, 2.92, -58.00), vec3(-16.29, 2.77, -60.00), vec3(-15.40, 2.61, -62.00));
const uint SMOKE_ENTITY   = 20u;      // the drone's entity id: SMOKE_FROM is then local to it
const float SMOKE_WIDTH   = 0.50;    // puff radius where a trail starts, meters (2.6 times that by the ground)
const float SMOKE_STRENGTH = 1.00;
const float SMOKE_SPEED   = 0.35;    // trail lengths per second the puffs travel (0: still)

// ================================================================ knobs
const float SKY_YAW_DEG   = 0.0;     // turns the whole sky about +Y (0: the key-art view looks down -Z)
const float SKY_PITCH_DEG = -0.792;     // lifts the whole sky: the laid-out camera's pitch minus the 1.04 deg it was drawn for
const float HAZE_DENSITY  = 0.0075;   // per meter beyond HAZE_START
const float HAZE_START    = 6.0;     // meters without haze in front of the camera
const float HAZE_MAX      = 0.92;    // the farthest geometry keeps a silhouette against the sky
const float HAZE_HEIGHT   = 0.0;     // per meter of height: haze thins upwards
const float HAZE_SHADE    = 0.10;    // how much the haze's brightness follows the surface under it (0: flat haze)
const float HAZE_SHADE_MID = 0.42;   // the brightness of a surface the haze leaves as it is
const float HAZE_SKY      = 0.15;    // how much of the sky's own colour (at the pixel's elevation) the haze takes on
const vec3  HAZE_COLOR    = vec3(1.0, 0.765, 0.545);
const float WRAP          = 0.55;    // how much of the sky's light spills over silhouettes
const float GLARE         = 0.10;    // the soft bright bloom low in the frame, right of centre (screen space, like the vignette)

// the vignette, fitted to the reference's bare sky: mix towards a dark red by VIG_K (x^2 + VIG_Y y^2)^VIG_POW,
// x, y = -1..1 across the frame; the red it sinks to is deeper on the left than on the right
const float VIG_K = 0.2216, VIG_Y = 1.176, VIG_POW = 1.333;
const vec3 VIG_LEFT = vec3(0.294, 0.106, 0.0), VIG_RIGHT = vec3(0.484, 0.106, 0.0);

const vec3 PLANET_DIR = vec3(-0.2727, 0.3374, -0.9010);  // azimuth 16.8 deg left of -Z, elevation 19.7 deg
const float PLANET_RADIUS = 0.1279;                       // radians (7.33 deg)
const vec3 MOON_DIR   = vec3(-0.4572, 0.2613, -0.8501);  // azimuth 28.3 deg left, elevation 15.1 deg
const float MOON_RADIUS = 0.0446;                         // radians (2.56 deg)
// the light shaft: a straight streak across the sky between these two directions, and a fainter one further right
const vec3 SHAFT_A = vec3(-0.2502, 0.2388, -0.9383), SHAFT_B = vec3(0.1991, 0.3631, -0.9102);
const vec3 SHAFT2_A = vec3(0.2384, 0.3091, -0.9207), SHAFT2_B = vec3(0.5228, 0.2882, -0.8023);
const float SHAFT_STRENGTH = 0.95;

// the grade over the geometry (to be refitted against the real layout with out/tonefit2.py, as for the camp)
const vec3  GRADE_GAMMA   = vec3(0.912, 0.949, 0.885);
const vec3  GRADE_GAIN    = vec3(1.054, 1.070, 0.976);
const float GRADE_CONTRAST = 0.124;   // an S-curve on top (0 none)
const float GRADE_SATURATION = 1.529;
const vec3  GRADE_LIFT    = vec3(0.037, 0.013, 0.046);

const float PLATE_FREQ = 3.1;        // chunks per planet radius
const float PLATE_BARE = 0.10;       // share of chunks missing from the plated part of the shell
const vec3 PLATE_SEED = vec3(9.2, 4.6, 1.7);

#define RGB(r, g, b) (vec3(r, g, b) / 255.0)

// ---------------------------------------------------------------- hashes
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
vec3 hash33(vec3 p)
{
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}
float vnoise(vec3 p)
{
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = mix(mix(hash33(i).x, hash33(i + vec3(1, 0, 0)).x, f.x), mix(hash33(i + vec3(0, 1, 0)).x, hash33(i + vec3(1, 1, 0)).x, f.x), f.y);
    float b = mix(mix(hash33(i + vec3(0, 0, 1)).x, hash33(i + vec3(1, 0, 1)).x, f.x), mix(hash33(i + vec3(0, 1, 1)).x, hash33(i + vec3(1, 1, 1)).x, f.x), f.y);
    return mix(a, b, f.z);
}

// ---------------------------------------------------------------- sky gradient
// Fitted to the reference's bare sky together with the vignette (out/skyfit.py): one key every 1.63 degrees of
// elevation from 0.6 below the horizon. Values over 255 are real: the sky is brighter than the display at the top,
// and only the vignette brings it into range.
const int SKY_KEYS = 15;
const float SKY_EL0 = -0.6, SKY_STEP = 1.6286;
const vec3 SKY[SKY_KEYS] = vec3[](
    RGB(255, 204, 138), RGB(255, 212, 150), RGB(254, 222, 160), RGB(254, 235, 189), RGB(276, 241, 205),
    RGB(263, 244, 211), RGB(251, 248, 222), RGB(239, 255, 234), RGB(227, 261, 242), RGB(211, 268, 253),
    RGB(195, 276, 264), RGB(175, 285, 277), RGB(129, 294, 290), RGB( 94, 306, 310), RGB(109, 319, 319));

vec3 skyGradient(float el)
{
    float t = (el - SKY_EL0) / SKY_STEP;
    if (t >= float(SKY_KEYS - 1)) {
        // above the picture: on towards a deeper teal
        float u = (t - float(SKY_KEYS - 1)) / 14.0;
        vec3 c = mix(SKY[SKY_KEYS - 1], RGB(40, 250, 262), clamp(u, 0.0, 1.0));
        return mix(c, RGB(8, 170, 200), smoothstep(1.0, 2.6, u));
    }
    t = max(t, 0.0);
    int i = int(t);
    return mix(SKY[i], SKY[i + 1], t - float(i));
}

// The reference's gradient runs level across the frame, as if painted on a far wall facing the camera, not by true
// elevation (which would dip towards the left and right edges). So the gradient uses the elevation of the ray's
// point on a wall across -Z, which is world-fixed all the same. Past 37 degrees of azimuth the wall is bent round
// the viewer so the sky stays sane in every direction.
float wallElevation(vec3 rd)
{
    float l = max(length(rd.xz), 1e-5);
    float x = -rd.z / l - 0.8;
    float c = 0.8 + 0.5 * (x + sqrt(x * x + 0.002));
    return degrees(atan(rd.y, l * c));
}

// ---------------------------------------------------------------- planet and moon
// A sphere of angular radius a around the unit direction c, seen from the origin: the unit normal where the ray
// hits it (zero outside) and the angle past the limb.
vec3 sphereNormal(vec3 rd, vec3 c, float a, out float limb)
{
    float R = sin(a), b = dot(rd, c);
    limb = acos(clamp(b, -1.0, 1.0)) - a;
    float disc = b * b - (1.0 - R * R);
    if (disc <= 0.0 || b <= 0.0) return vec3(0.0);
    return (rd * (b - sqrt(disc)) - c) / R;
}

// The same in 2D: x = distance to the nearest cell border, yz = the cell.
vec3 voronoi2(vec2 x)
{
    vec2 n = floor(x), f = fract(x);
    vec2 mg = vec2(0.0), mr = vec2(0.0);
    float md = 8.0;
    for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(i, j);
        vec2 r = g + 0.14 + 0.72 * hash33(vec3(n + g, 7.0)).xy - f;   // sites kept off the cell edges: chunkier cells, fewer slivers
        float d = dot(r, r);
        if (d < md) { md = d; mr = r; mg = g; }
    }
    md = 8.0;
    for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
        vec2 g = mg + vec2(i, j);
        vec2 r = g + 0.14 + 0.72 * hash33(vec3(n + g, 7.0)).xy - f;   // sites kept off the cell edges: chunkier cells, fewer slivers
        vec2 dr = r - mr;
        if (dot(dr, dr) > 1e-5) md = min(md, dot(0.5 * (mr + r), normalize(dr)));
    }
    return vec3(md, n + mg);
}

// Noise interpolated linearly over a triangle grid (0..1): its level lines are straight inside every triangle, so
// whatever it thresholds or pushes comes out in facets, like the rest of the picture.
float facet(vec2 p)
{
    const float K1 = 0.366025404, K2 = 0.211324865;
    vec2 i = floor(p + (p.x + p.y) * K1);
    vec2 a = p - i + (i.x + i.y) * K2;
    vec2 o = a.x > a.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec2 e1 = o - K2, e2 = vec2(1.0 - 2.0 * K2);
    float det = e1.x * e2.y - e1.y * e2.x;
    float w1 = (a.x * e2.y - a.y * e2.x) / det, w2 = (e1.x * a.y - e1.y * a.x) / det;
    return (1.0 - w1 - w2) * hash33(vec3(i, 3.0)).x + w1 * hash33(vec3(i + o, 3.0)).x + w2 * hash33(vec3(i + 1.0, 3.0)).x;
}


// The planet's lighter plates, on the planet's disc (d = -1..1 across it, +y up; flat, they do not foreshorten at the
// limb): big ragged chunks with wide uneven gaps, breaking into fragments to one side. Returns plate coverage 0..1.
float plates(vec2 d, float px)
{
    float toFrag = smoothstep(-0.05, 0.70, dot(d, vec2(-0.80, -0.60)));
    vec2 q = d * (1.0 + 0.30 * toFrag);
    q += 0.06 * (vec2(vnoise(vec3(q * 1.7, 5.0)), vnoise(vec3(q * 1.7, 19.0))) - 0.5);
    float rag = facet(q * 9.0 + 2.0) - 0.5;
    float rag2 = facet(q * 21.0 + 7.0) - 0.5;
    const float F1 = PLATE_FREQ, F2 = PLATE_FREQ * 1.9;
    vec3 v = voronoi2(q * F1 + PLATE_SEED.xy);
    vec3 h = hash33(vec3(v.yz, 17.0));
    vec3 h2 = hash33(vec3(v.yz, 41.0));
    float on = step(mix(0.62, PLATE_BARE, smoothstep(-0.75, 0.15, d.x)), h2.y);   // the shaded left of the shell is mostly bare
    float split = step(h2.x, mix(0.16, 1.0, toFrag));
    float aa = px * F1 * 1.5 + 0.03;
    float gap = mix(0.035, 0.11, h.z) + 0.08 * rag + 0.035 * rag2;
    float whole = smoothstep(gap, gap + aa, v.x) * mix(0.8, 1.0, h.y);
    vec3 w = voronoi2(q * F2 + PLATE_SEED.zx);
    vec3 g = hash33(vec3(w.yz, 5.0));
    float aw = px * F2 * 1.5 + 0.04;
    float gw = mix(0.06, 0.14, g.z) + 0.07 * rag + 0.04 * rag2;
    float pieces = step(0.24, g.x) * smoothstep(gw, gw + aw, w.x) * mix(0.7, 1.0, g.y) * smoothstep(0.02, 0.02 + aa, v.x - 0.5 * gap);
    return on * mix(whole, pieces, split);
}

// The moon's land, on its disc (d = -1..1, +y up): everything up and to the right of a broken coast that runs from
// the upper left limb down to the lower middle, with two peninsulas, bays and a few islets off it.
float moonLand(vec2 d, float px)
{
    float coast = dot(d, vec2(0.62, 0.78)) + 0.07;                 // > 0 inland
    float n = (facet(d * 2.6 + vec2(1.3, 8.2)) - 0.5) * 0.62 + (facet(d * 6.5 + vec2(4.0, 1.0)) - 0.5) * 0.26
            + (facet(d * 15.0 + vec2(9.0, 3.0)) - 0.5) * 0.10;
    float aa = px * 1.5 + 0.012;
    float land = smoothstep(-aa, aa, coast + n);
    float islets = smoothstep(0.80, 0.80 + aa * 3.0, facet(d * 7.0 + vec2(21.0, 5.0))) * step(coast, -0.15) * step(-0.55, coast);
    return max(land, islets);
}

// Both are washed out by the dust: the planet's disc itself is hardly there, only its plates and the lit right limb
// show, pale over the sky; the moon is a pale broken disc.
vec3 planetAndMoon(vec3 sky, vec3 rd, float el, float px)
{
    vec3 col = sky;
    float thin = smoothstep(10.0, 17.5, el);            // the haze swallows both towards the horizon
    float limb;

    vec3 n = sphereNormal(rd, MOON_DIR, MOON_RADIUS, limb);
    float cover = smoothstep(px, -px, limb);
    if (cover > 0.0) {
        vec3 T = normalize(cross(MOON_DIR, vec3(0.0, 1.0, 0.0))), B = cross(T, MOON_DIR);   // right and up on the disc
        vec3 off = rd - MOON_DIR * dot(rd, MOON_DIR);
        vec2 d = vec2(dot(off, T), dot(off, B)) / sin(MOON_RADIUS);
        float fade = smoothstep(-0.9, 0.7, d.y);
        // a pale veil: a step of red, and green and blue a little above the sky's own
        vec3 land = col * vec3(1.0, 1.14, 1.14) + vec3(0.17, 0.0, 0.0);
        vec3 c = mix(col, land, moonLand(d, px / MOON_RADIUS) * mix(0.22, 1.0, fade));
        col = mix(col, c, cover);
    }

    n = sphereNormal(rd, PLANET_DIR, PLANET_RADIUS, limb);
    cover = smoothstep(px * 1.5, -px * 1.5, limb);
    if (cover > 0.0) {
        vec3 T = normalize(cross(PLANET_DIR, vec3(0.0, 1.0, 0.0))), B = cross(T, PLANET_DIR);
        vec2 d = vec2(dot(n, T), dot(n, B));
        float lit = smoothstep(-0.9, 0.9, d.x);                                   // the right side catches the light
        float crescent = smoothstep(0.55, 0.95, d.x + 0.25 * (facet(d * 5.0 + 3.0) - 0.5));   // solid towards the lit limb
        float pl = max(plates(d, px / PLANET_RADIUS), crescent);
        vec3 plateCol = max(vec3(0.86, 1.01, 0.97), sky * vec3(1.0, 1.09, 1.09) + vec3(0.05, 0.0, 0.0));
        vec3 c = mix(col, plateCol, pl * thin * mix(0.7, 1.0, lit));
        col = mix(col, c, cover);
    }
    return col;
}

// ---------------------------------------------------------------- the light shaft
// A pale streak along the great circle from a to b: widest and faintest at a, thin and bright at b.
float shaft(vec3 rd, vec3 a, vec3 b, float w0, float w1, float s0, float s1)
{
    vec3 axis = normalize(cross(a, b));
    float off = asin(clamp(dot(rd, axis), -1.0, 1.0));                // angle off the streak's line
    vec3 on = normalize(rd - axis * dot(rd, axis));
    float t = acos(clamp(dot(on, a), -1.0, 1.0)) / acos(clamp(dot(a, b), -1.0, 1.0));
    if (dot(cross(a, on), axis) < 0.0) t = -t;
    off += 0.0022 * (vnoise(vec3(t * 9.0, 4.0, 1.0)) - 0.5) + 0.0009 * (vnoise(vec3(t * 31.0, 9.0, 1.0)) - 0.5);   // it wanders a little
    float w = mix(w0, w1, clamp(t, 0.0, 1.0)) * (0.85 + 0.3 * vnoise(vec3(t * 17.0, 2.0, 6.0)));
    float along = smoothstep(-0.12, 0.25, t) * mix(s0, s1, smoothstep(0.05, 0.55, t)) * smoothstep(1.45, 1.05, t);
    float x = off / w;
    return along * exp(-x * x) * (0.82 + 0.18 * vnoise(vec3(t * 26.0, off * 150.0, 2.0)));
}

// ---------------------------------------------------------------- the whole sky along a world direction
vec3 skyFrame(vec3 rd)
{
    float yaw = radians(SKY_YAW_DEG);
    rd.xz = mat2(cos(yaw), -sin(yaw), sin(yaw), cos(yaw)) * rd.xz;
    float lift = radians(SKY_PITCH_DEG);
    rd.yz = mat2(cos(lift), -sin(lift), sin(lift), cos(lift)) * rd.yz;
    return rd;
}

vec3 skyColor(vec3 rd, float px)
{
    rd = skyFrame(rd);
    float wel = wallElevation(rd);
    vec3 sky = skyGradient(wel);
    vec3 col = planetAndMoon(sky, rd, wel, px);
    float s = shaft(rd, SHAFT_A, SHAFT_B, 0.026, 0.0066, 0.30, 1.0) * SHAFT_STRENGTH
            + shaft(rd, SHAFT2_A, SHAFT2_B, 0.020, 0.012, 0.30, 0.22) * SHAFT_STRENGTH;
    return mix(col, max(col, vec3(1.04, 1.03, 0.98)), clamp(s, 0.0, 1.0) * smoothstep(8.0, 14.0, wel));
}

// ---------------------------------------------------------------- haze
float hazeAmount(float dist, float height)
{
    float f = 1.0 - exp(-HAZE_DENSITY * max(dist - HAZE_START, 0.0));
    return min(f * exp(-HAZE_HEIGHT * max(height, 0.0)), HAZE_MAX);
}

// ---------------------------------------------------------------- mist and smoke
vec3 anchor(uint entity, vec3 p)
{
    if (entity == 0u) return p;
    uint slot = sgSceneFindEntity(entity);
    return slot == SG_NONE ? p : sgInstancePoint(sg_instances[slot], p);
}

// The spray under one rig, along the ray ro + rd t, nearer than tMax: opacity, and the distance it was met at.
// A curtain hanging from the nozzle line: a fan under every nozzle, thin at the nozzle, wide and bright where it
// lands, with falling streaks. Three sheets a little apart give it depth from the side.
float mistRig(vec3 ro, vec3 rd, float tMax, vec3 a, vec3 b, float nozzles, out float tHit)
{
    tHit = tMax;
    vec3 along = b - a;
    float len = length(along.xz);
    if (len < 1e-3) return 0.0;
    vec3 dir = vec3(along.x, 0.0, along.z) / len;
    vec3 nrm = vec3(-dir.z, 0.0, dir.x);
    float top = 0.5 * (a.y + b.y), drop = max(top - MIST_GROUND, 0.05);
    float spacing = len / max(nozzles, 1.0);
    float sum = 0.0, tw = 0.0, wsum = 0.0;
    for (int k = -1; k <= 1; k++) {
        float offset = float(k) * 0.22 * spacing;
        float dn = dot(rd, nrm);
        if (abs(dn) < 1e-4) continue;
        float t = (dot(a - ro, nrm) + offset) / dn;
        if (t <= 0.0 || t >= tMax) continue;
        vec3 p = ro + rd * t;
        float u = dot(p - a, dir);                              // meters along the nozzle line
        float h = (p.y - MIST_GROUND) / drop;                   // 0 ground .. 1 nozzle
        if (h < -0.08 || h > 1.02 || u < -spacing || u > len + spacing) continue;
        float ends = smoothstep(-0.6 * spacing, 0.2 * spacing, u) * smoothstep(len + 0.6 * spacing, len - 0.2 * spacing, u);
        float fall = 1.0 - clamp(h, 0.0, 1.0);                  // 0 at the nozzle .. 1 at the ground
        // the nearest nozzle and its fan
        float cell = clamp(floor(u / spacing), 0.0, nozzles - 1.0);
        float du = abs(u - (cell + 0.5) * spacing) / spacing;
        float width = mix(0.07, MIST_SPREAD, pow(fall, 0.8));
        float fan = exp(-du * du / (width * width));
        // falling streaks and a little breakup, moving with time
        float streak = 0.6 + 0.4 * vnoise(vec3(u * 9.0 / spacing, h * 3.0 + iTime * 1.6, cell * 7.0 + float(k)));
        float body = fan * fan * streak * smoothstep(1.02, 0.86, h) * mix(0.25, 0.55, fall);
        // where it lands: a bright low puff that spreads along the ground
        float puff = exp(-du * du / 0.30) * exp(-max(h, 0.0) * max(h, 0.0) / 0.09) * smoothstep(-0.08, 0.0, h);
        float d = clamp(body + 0.6 * puff, 0.0, 1.0) * ends * (k == 0 ? 0.6 : 0.3);
        sum += d; tw += t * d; wsum += d;
    }
    if (wsum > 0.0) tHit = tw / wsum;
    return clamp(sum, 0.0, 1.0);
}

// One smoke trail: a chain of soft puffs along a path that leaves the drone straight down and bends towards where
// it lands, each puff bigger and fainter than the one before, drifting along with time.
float smokeTrail(vec3 ro, vec3 rd, float tMax, vec3 from, vec3 to, float seed, out float tHit)
{
    tHit = tMax;
    const int PUFFS = 16;
    // skip the trail's whole neighbourhood quickly
    vec3 mid = 0.5 * (from + to);
    float reach = 0.5 * length(to - from) + SMOKE_WIDTH * 4.0;
    vec3 mc = mid - ro;
    float mt = dot(mc, rd);
    if (dot(mc, mc) - mt * mt > reach * reach) return 0.0;
    float keep = 1.0, tw = 0.0, wsum = 0.0;
    float phase = fract(iTime * SMOKE_SPEED + seed * 0.37);
    for (int k = 0; k < PUFFS; k++) {
        float s = (float(k) + phase) / float(PUFFS);
        vec3 h3 = hash33(vec3(float(k) + floor(iTime * SMOKE_SPEED + seed * 0.37), seed * 13.0, 5.0));
        // down first, sideways later
        vec3 c = vec3(mix(from.x, to.x, pow(s, 1.18)), mix(from.y, to.y, s), mix(from.z, to.z, pow(s, 1.18)));
        float r = SMOKE_WIDTH * mix(1.0, 2.6, s) * mix(0.8, 1.25, h3.x);
        c += (h3 - 0.5) * r * 0.6;
        vec3 oc = c - ro;
        float t = dot(oc, rd);
        if (t <= 0.0 || t - r >= tMax) continue;
        float d2 = dot(oc, oc) - t * t;
        float a = smoothstep(r * r, r * r * 0.12, d2);
        a *= smoothstep(0.0, 0.10, s) * smoothstep(1.0, 0.55, s) * mix(0.6, 1.0, h3.y) * 0.85;
        a *= smoothstep(t - r, t + r, tMax);                    // soft where it meets what is behind it
        tw += t * a * keep; wsum += a * keep;
        keep *= 1.0 - a;
    }
    if (wsum > 0.0) tHit = tw / wsum;
    return 1.0 - keep;
}

// ---------------------------------------------------------------- camera
vec3 quatRotate(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord / iResolution.xy;
    vec3 scene = texture(iChannel0, uv).rgb;
    float depth = texture(iChannel1, uv).r;

    // the view ray of this pixel in the world, from the scene camera
    float tanHalf = tan(radians(sg_camera.params.x) * 0.5);
    float far = sg_camera.params.z;
    vec2 ndc = uv * 2.0 - 1.0;
    vec3 rc = vec3(ndc.x * tanHalf * iResolution.x / iResolution.y, ndc.y * tanHalf, -1.0);
    float rayLen = length(rc);
    vec3 rd = quatRotate(sg_camera.rotation, rc / rayLen);
    vec3 ro = sg_camera.position.xyz;
    float px = 2.0 * tanHalf / iResolution.y;        // one pixel, in radians

    // sky pixels carry the far distance (1e6 for an infinite projection)
    float skyDepth = (far > 0.0 ? far : 1e6) * 0.999;
    bool isSky = depth <= 0.0 || depth >= skyDepth;
    float dist = isSky ? 1e9 : depth * rayLen;
    float el = wallElevation(skyFrame(rd));
    vec3 hazeBase = mix(HAZE_COLOR, min(skyGradient(max(el, 0.0)), vec3(1.0)), HAZE_SKY);
    vec3 col;
    if (isSky) {
        col = skyColor(rd, px);
    } else {
        // grade
        col = scene;
        col = min(pow(col, GRADE_GAMMA) * GRADE_GAIN, vec3(1.0));
        col += (col * col * (3.0 - 2.0 * col) - col) * GRADE_CONTRAST;
        col = clamp(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, GRADE_SATURATION), 0.0, 1.0);
        col = 1.0 - (1.0 - col) * (1.0 - GRADE_LIFT);

        // dust haze by distance; it keeps a little of what it covers, so far lit faces stay brighter than shaded ones
        vec3 world = ro + rd * dist;
        vec3 hazeCol = hazeBase * (1.0 + HAZE_SHADE * (dot(col, vec3(0.2126, 0.7152, 0.0722)) - HAZE_SHADE_MID));
        col = mix(col, hazeCol, hazeAmount(dist, world.y));

        // light wrap: the bright sky bleeds a little over the silhouettes in front of it
        float open = 0.0;
        for (int i = 0; i < 12; i++) {
            float a = float(i) * 2.399963;
            float r = (0.006 + 0.022 * sqrt((float(i) + 0.5) / 12.0)) * iResolution.y;
            vec2 q = (fragCoord + r * vec2(cos(a), sin(a))) / iResolution.xy;
            float d = texture(iChannel1, q).r;
            open += (d <= 0.0 || d >= skyDepth) ? 1.0 : 0.0;
        }
        open /= 12.0;
        vec3 glow = min(skyGradient(max(el, 2.0)), vec3(1.0)) * open * WRAP;
        col = 1.0 - (1.0 - col) * (1.0 - glow * 0.5);
    }

    // smoke, then mist, each in the haze of its own distance
    for (int i = 0; i < SMOKE_COUNT; i++) {
        float t;
        float a = smokeTrail(ro, rd, dist, anchor(SMOKE_ENTITY, SMOKE_FROM[i]), SMOKE_TO[i], float(i) + 1.0, t) * SMOKE_STRENGTH;
        if (a > 0.0) col = mix(col, mix(vec3(1.0, 0.96, 0.88), hazeBase, 0.22 * hazeAmount(t, 0.0)), a);
    }
    for (int i = 0; i < MIST_COUNT; i++) {
        float t;
        float a = mistRig(ro, rd, dist, anchor(MIST_ENTITY[i], MIST_A[i]), anchor(MIST_ENTITY[i], MIST_B[i]), MIST_NOZZLES[i], t) * MIST_STRENGTH;
        if (a > 0.0) col = mix(col, mix(vec3(1.0, 0.985, 0.95), hazeBase, 0.45 * hazeAmount(t, 0.0)), a);
    }

    // the glare: a wide soft bloom low in the frame, right of centre
    vec2 gd = (ndc - vec2(0.18, -0.62)) * vec2(0.9, 1.5);
    col += vec3(1.0, 0.78, 0.5) * GLARE * exp(-dot(gd, gd) * 1.6);

    // vignette: the corners sink towards a dark red, deeper on the left
    vec2 v = ndc * ndc;
    float vg = min(VIG_K * pow(v.x + VIG_Y * v.y, VIG_POW), 1.0);
    col = mix(col, mix(VIG_LEFT, VIG_RIGHT, uv.x), vg);

    // a hint of dither so the wide gradients do not band in 8 bits
    col += (hash33(vec3(fragCoord, 1.0)).x - 0.5) / 255.0;
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
