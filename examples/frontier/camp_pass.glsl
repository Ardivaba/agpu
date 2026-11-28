// Frontier: everything that is not geometry. The sky, the planet and its moon, the clouds, the distance haze, the
// light wrap, the grade and the vignette, composited over the scene by depth.
//
// iChannel0 = scene colour (display-ready: exposed, ACES tonemapped, sRGB encoded, with the scene's own sky in it)
// iChannel1 = scene depth (view-space z in meters; the camera's far distance where there is only sky)
//
// The sky is fixed in the WORLD: every pixel's view ray is rebuilt from the scene camera (sg_camera, which the
// scene module declares in every pass), so the planet and the clouds stay put when the camera moves or turns.
// All colours below are display values (sRGB 0..1) sampled from the reference picture; see LOOK.md.

// ---------------------------------------------------------------- knobs
const float SKY_YAW_DEG   = 0.0;     // turns the whole sky about +Y (0: the key-art view looks down -Z)
const float SKY_PITCH_DEG = 3.18;    // lifts the whole sky about the view's right axis: the camera's pitch minus the 6.8 deg the sky was drawn for
const float HAZE_DENSITY  = 0.0155;  // per meter beyond HAZE_START: 50 m is 46 % haze, 150 m is 89 % (capped by HAZE_MAX)
const float HAZE_START    = 10.3;    // meters without haze in front of the camera
const float HAZE_MAX      = 0.90;    // the farthest geometry keeps a silhouette against the sky
const float HAZE_HEIGHT   = 0.0000;   // per meter of height: haze thins upwards (tall spires keep their tops)
const float HAZE_SHADE    = 0.35;    // how much the haze's brightness follows the surface under it (0: flat haze)
const float HAZE_SHADE_MID = 0.36;   // the brightness of a surface the haze leaves as it is
const float HAZE_SKY      = 0.35;    // how much of the sky's own colour (at the pixel's elevation) the haze takes on
const float VIGNETTE      = 0.217;    // strength of the corner darkening
const float WRAP          = 0.55;    // how much of the sky's light spills over silhouettes

const vec3 PLANET_DIR = vec3(0.2654, 0.3200, -0.9095);   // azimuth 16.3 deg right of -Z, elevation 18.7 deg
const float PLANET_RADIUS = 0.2045;                       // radians (11.7 deg)
const vec3 MOON_DIR   = vec3(0.0353, 0.3118, -0.9495);   // azimuth 2.1 deg, elevation 18.2 deg
const float MOON_RADIUS = 0.0709;                         // radians (4.06 deg)

// the grade over the geometry, fitted to the reference by band statistics (out/tonefit2.py, out/bands.py)
const vec3 GRADE_GAMMA = vec3(0.851, 1.006, 1.067);
const vec3 GRADE_GAIN = vec3(0.961, 1.158, 1.172);
const float GRADE_CONTRAST = 0.521;    // an S-curve on top (0 none)
const float GRADE_SATURATION = 0.922;
const vec3 GRADE_LIFT = vec3(0.060, 0.005, 0.051);   // the reference's blacks sit in a warm brown

const float PLATE_FREQ = 3.1;        // chunks per planet radius
const float PLATE_BARE = 0.10;       // share of chunks missing from the plated part of the shell
const float PLATE_RED = 1.0;         // the plates' red (the disc is 0.78): how bright they read against it
const vec3 PLATE_SEED = vec3(3.7, 1.3, 8.1);

const vec3 HAZE_COLOR  = vec3(1.020, 0.719, 0.483);   // the far mesas of the reference
const vec3 VIGNETTE_COLOR = vec3(0.372, 0.0, 0.0);      // fitted: green and blue fall away, red converges on 95/255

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

// 3D Voronoi: x = distance to the nearest cell border, yzw = the cell's site (a stable id for the cell).
vec4 voronoi(vec3 x)
{
    vec3 n = floor(x), f = fract(x);
    vec3 mg = vec3(0.0), mr = vec3(0.0);
    float md = 8.0;
    for (int k = -1; k <= 1; k++)
    for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
        vec3 g = vec3(i, j, k);
        vec3 r = g + hash33(n + g) - f;
        float d = dot(r, r);
        if (d < md) { md = d; mr = r; mg = g; }
    }
    md = 8.0;
    for (int k = -2; k <= 2; k++)
    for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
        vec3 g = mg + vec3(i, j, k);
        vec3 r = g + hash33(n + g) - f;
        vec3 dr = r - mr;
        if (dot(dr, dr) > 1e-5) md = min(md, dot(0.5 * (mr + r), normalize(dr)));
    }
    return vec4(md, n + mg);
}

// ---------------------------------------------------------------- sky gradient
// Sampled down the middle of the reference, where the vignette is nil: one key every 2 degrees of elevation.
// Red runs over 255 near the horizon: the reference clips there, and the vignette only shows it at the edges.
const int SKY_KEYS = 14;
const float SKY_EL0 = 1.2, SKY_STEP = 1.95;
const vec3 SKY[SKY_KEYS] = vec3[](
    RGB(282, 223, 158), RGB(282, 232, 180), RGB(276, 236, 197), RGB(264, 245, 211), RGB(247, 251, 223),
    RGB(230, 253, 231), RGB(215, 253, 238), RGB(199, 253, 241), RGB(180, 253, 245), RGB(160, 253, 245),
    RGB(138, 254, 246), RGB(112, 254, 247), RGB( 80, 252, 247), RGB( 40, 246, 242));

vec3 skyGradient(float el)
{
    float t = (el - SKY_EL0) / SKY_STEP;
    vec3 c;
    if (t >= float(SKY_KEYS - 1)) {
        // above the picture: on towards a deeper teal
        float u = (t - float(SKY_KEYS - 1)) / 12.0;
        c = mix(SKY[SKY_KEYS - 1], RGB(6, 196, 210), clamp(u, 0.0, 1.0));
        c = mix(c, RGB(4, 150, 178), smoothstep(1.0, 2.6, u));
    } else {
        t = max(t, 0.0);
        int i = int(t);
        c = mix(SKY[i], SKY[i + 1], t - float(i));
    }
    // the last degree above the horizon and everything below it is the haze itself
    return mix(mix(HAZE_COLOR, RGB(253, 214, 150), 0.55), c, smoothstep(-0.6, 1.6, el));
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

// The planet's lighter plates, on the planet's disc (d = -1..1 across it, +y up; the reference's plates do not
// foreshorten at the limb, so the pattern is flat). A cracked shell: big ragged chunks in the middle and upper left
// with wide uneven gaps between them, whole stretches bare, and towards the lower right the chunks break into small
// fragments. Returns how much plate there is (0..1).
float plates(vec2 d, float px)
{
    float toFrag = smoothstep(-0.05, 0.70, dot(d, vec2(0.80, -0.60)));     // 0 upper left .. 1 lower right
    vec2 q = d * (1.0 + 0.30 * toFrag);
    q += 0.06 * (vec2(vnoise(vec3(q * 1.7, 5.0)), vnoise(vec3(q * 1.7, 19.0))) - 0.5);
    float rag = facet(q * 9.0 + 2.0) - 0.5;                                // ragged, straight-sided edges
    float rag2 = facet(q * 21.0 + 7.0) - 0.5;

    const float F1 = PLATE_FREQ, F2 = PLATE_FREQ * 1.9;
    vec3 v = voronoi2(q * F1 + PLATE_SEED.xy);
    vec3 h = hash33(vec3(v.yz, 17.0));
    vec3 h2 = hash33(vec3(v.yz, 41.0));
    // the shell is bare towards the top, most of all on the right, and here and there a chunk is gone
    float top = 0.62 - 0.40 * smoothstep(0.05, 0.65, d.x) - 0.25 * smoothstep(-0.45, -0.9, d.x);
    float on = step(d.y + 0.16 * (h.x - 0.5), top) * step(PLATE_BARE, h2.y);
    float split = step(h2.x, mix(0.16, 1.0, toFrag));
    float aa = px * F1 * 1.5 + 0.022;                  // soft edges: the reference blooms
    float gap = mix(0.045, 0.15, h.z) + 0.09 * rag + 0.035 * rag2;
    // towards the underside some chunks are only ghosts
    float whole = smoothstep(gap, gap + aa, v.x) * mix(mix(0.3, 1.0, h.y), mix(0.9, 1.0, h.y), smoothstep(-0.35, 0.15, d.y));

    // fragments: the chunk's own cell broken up, each piece shrunk again, some gone
    vec3 w = voronoi2(q * F2 + PLATE_SEED.zx);
    vec3 g = hash33(vec3(w.yz, 5.0));
    float aw = px * F2 * 1.5 + 0.035;
    float gw = mix(0.06, 0.14, g.z) + 0.07 * rag + 0.04 * rag2;
    float pieces = step(0.24, g.x) * smoothstep(gw, gw + aw, w.x) * mix(0.7, 1.0, g.y)
                 * smoothstep(0.02, 0.02 + aa, v.x - 0.5 * gap);
    return on * mix(whole, pieces, split) * mix(1.0, 0.85, toFrag);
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

// sky: the gradient alone at this pixel (what the planet's haze fades into)
vec3 planetAndMoon(vec3 sky, vec3 rd, float el, float px)
{
    vec3 col = sky;
    // the haze swallows both towards the horizon
    float thin = smoothstep(9.5, 17.5, el);
    float body = smoothstep(12.5, 19.0, el);
    float limb;

    // the moon first: the planet's limb passes in front of its right side
    vec3 n = sphereNormal(rd, MOON_DIR, MOON_RADIUS, limb);
    float cover = smoothstep(px, -px, limb);
    {
        vec3 T = normalize(cross(MOON_DIR, vec3(0.0, 1.0, 0.0))), B = cross(T, MOON_DIR);   // right and up on the disc
        vec3 off = rd - MOON_DIR * dot(rd, MOON_DIR);
        vec2 d = vec2(dot(off, T), dot(off, B)) / sin(MOON_RADIUS);
        // a soft glow off the lit upper edge
        col += vec3(1.0, 0.99, 0.95) * exp(-max(limb, 0.0) / 0.010) * (1.0 - cover) * 0.10 * smoothstep(-0.2, 0.6, normalize(d + 1e-5).y);
        if (cover > 0.0) {
            float fade = smoothstep(-0.62, -0.08, d.y);           // its underside dissolves into the haze
            float rim = pow(clamp(dot(d, d), 0.0, 1.0), 3.0);
            // the sea is barely there: a breath of pale over the sky and a faint limb
            vec3 c = mix(col, RGB(215, 262, 252), (0.05 + 0.10 * rim) * smoothstep(-0.3, 0.3, d.y));
            c = mix(c, RGB(254, 258, 246), moonLand(d, px / MOON_RADIUS) * fade * 0.96);
            col = mix(col, c, cover);
        }
    }

    n = sphereNormal(rd, PLANET_DIR, PLANET_RADIUS, limb);
    cover = smoothstep(px, -px, limb);
    // a soft halo outside the limb, stronger on the lit (upper right) side
    vec3 side = normalize(rd - PLANET_DIR * dot(rd, PLANET_DIR) + 1e-5);
    float lit = 0.5 + 0.5 * dot(side, normalize(vec3(0.75, 0.6, 0.25)));
    col += vec3(1.0, 0.99, 0.95) * exp(-max(limb, 0.0) / 0.009) * (1.0 - cover) * body * mix(0.02, 0.16, lit);
    if (cover > 0.0) {
        float facing = clamp(dot(n, -PLANET_DIR), 0.0, 1.0);
        float rim = pow(1.0 - facing, 3.0);
        // (green and blue over 255: the planet glows, which only shows where the vignette would have dimmed it)
        vec3 bodyCol = max(RGB(200, 264, 248), sky);
        vec3 base = mix(col, bodyCol, body);
        base = mix(base, RGB(252, 300, 285), rim * mix(0.1, 0.8, lit) * body);
        vec3 T = normalize(cross(PLANET_DIR, vec3(0.0, 1.0, 0.0))), B = cross(T, PLANET_DIR);
        float pl = plates(vec2(dot(n, T), dot(n, B)), px / PLANET_RADIUS);
        // the plates differ from the disc in red alone: a pale cream over the mint, never white
        vec3 plateCol = max(vec3(PLATE_RED, bodyCol.g, bodyCol.b - 0.012), sky + vec3(0.04, 0.0, 0.0));
        vec3 c = mix(base, plateCol, pl * thin);
        col = mix(col, c, cover);
    }
    return col;
}

// ---------------------------------------------------------------- clouds
// The pink bank on the left: its outline, read off the reference as (azimuth, elevation) in degrees.
const int BANK_TOP_N = 16;
const vec2 BANK_TOP[BANK_TOP_N] = vec2[](
    vec2(-47.0, 13.6), vec2(-43.5, 15.3), vec2(-40.5, 15.0), vec2(-38.6, 15.7), vec2(-36.0, 14.9),
    vec2(-33.7, 14.56), vec2(-31.56, 14.26), vec2(-30.32, 13.45), vec2(-29.84, 12.92), vec2(-28.78, 12.5),
    vec2(-28.2, 12.82), vec2(-27.36, 11.89), vec2(-26.57, 12.13), vec2(-24.16, 12.26), vec2(-22.85, 11.85),
    vec2(-21.3, 11.01));
const int BANK_BOT_N = 8;
const vec2 BANK_BOT[BANK_BOT_N] = vec2[](
    vec2(-47.0, 13.6), vec2(-40.0, 13.1), vec2(-33.56, 12.52), vec2(-31.73, 12.28), vec2(-29.95, 11.86),
    vec2(-27.67, 11.6), vec2(-25.09, 11.23), vec2(-21.3, 10.93));

float polyline(const vec2 pts[BANK_TOP_N], int n, float x)
{
    float y = pts[0].y;
    for (int i = 0; i < n - 1; i++)
        if (x >= pts[i].x) y = mix(pts[i].y, pts[i + 1].y, clamp((x - pts[i].x) / (pts[i + 1].x - pts[i].x), 0.0, 1.0));
    return y;
}
float bankBottom(float x)
{
    float y = BANK_BOT[0].y;
    for (int i = 0; i < BANK_BOT_N - 1; i++)
        if (x >= BANK_BOT[i].x) y = mix(BANK_BOT[i].y, BANK_BOT[i + 1].y, clamp((x - BANK_BOT[i].x) / (BANK_BOT[i + 1].x - BANK_BOT[i].x), 0.0, 1.0));
    return y;
}

// A piecewise-linear lumpy profile (faceted like the rest of the picture): 0..1.
float lumps(float x, float seed)
{
    float i = floor(x), f = fract(x);
    return mix(hash11(i + seed), hash11(i + 1.0 + seed), f);
}

vec3 clouds(vec3 col, float az, float el, float aa)
{
    // thin flat strips low over the horizon: flat underside, lumpy top, tapered ends
    for (int layer = 0; layer < 5; layer++) {
        float fl = float(layer);
        float cell = 15.0 + 4.0 * fl;
        float x = az + fl * 37.3 + 200.0;
        float id = floor(x / cell);
        float h0 = hash11(id * 7.31 + fl * 3.7), h1 = hash11(id * 3.17 + fl * 9.1 + 4.0), h2 = hash11(id * 5.71 + fl * 1.3 + 8.0);
        if (h0 < 0.2) continue;
        float halfLen = cell * mix(0.12, 0.28, h1);
        float cx = (id + 0.5) * cell + (h2 - 0.5) * (cell - 2.0 * halfLen);
        float u = (x - cx) / halfLen;                    // -1..1 along the strip
        float baseEl = 5.0 + 1.05 * fl + (h2 - 0.5) * 1.0;
        float thick = mix(0.6, 1.3, h0) * (1.0 - 0.08 * fl);
        float taper = clamp((1.0 - abs(u)) * 2.2, 0.0, 1.0);
        float top = baseEl + thick * taper * (0.25 + 0.75 * lumps(x * 1.5, id * 13.0 + fl));
        float bot = baseEl - 0.4 * thick * taper * lumps(x * 1.1, id * 5.0 + fl + 30.0);
        float m = smoothstep(-aa, aa, el - bot) * smoothstep(aa, -aa, el - top) * step(abs(u), 1.0);
        // the sky behind it with green and blue pulled down: a soft peach a shade under the sky
        col = mix(col, col * vec3(1.0, 0.918, 0.892), m);
    }

    // a stray pink puff to the right
    {
        float u = (az - 32.9) / 1.3;
        float top = 14.05 + 0.32 * clamp((1.0 - abs(u)) * 2.5, 0.0, 1.0) * (0.5 + 0.5 * lumps(az * 2.2, 3.0));
        float m = smoothstep(-aa, aa, el - 13.95) * smoothstep(aa, -aa, el - top) * step(abs(u), 1.0);
        col = mix(col, RGB(276, 200, 170), m * 0.9);
    }

    // the pink bank
    if (az < -20.5 && az > -47.0 && el > 9.0 && el < 17.0) {
        float top = polyline(BANK_TOP, BANK_TOP_N, az);
        float bot = bankBottom(az);
        float m = smoothstep(-aa, aa, el - bot) * smoothstep(aa, -aa, el - top) * smoothstep(-21.3, -21.9, az);
        // faceted shading: a pale lit cap along the top, salmon body, a slightly deeper underside
        float cap = top - (0.16 + 0.42 * lumps(az * 0.62 + 2.0, 41.0)) * smoothstep(0.2, 1.3, top - bot);
        float under = bot + (0.1 + 0.3 * lumps(az * 0.45 + 7.0, 77.0)) * smoothstep(0.4, 1.6, top - bot);
        // (over 255 like the horizon: these are the colours before the vignette takes its share at the frame's edge)
        vec3 c = RGB(276, 218, 186);
        c = mix(c, RGB(278, 244, 208), smoothstep(-aa, aa, el - cap));
        c = mix(c, RGB(268, 206, 176), smoothstep(aa, -aa, el - under));
        col = mix(col, c, m);
    }
    return col;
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
    float el = degrees(asin(clamp(rd.y, -1.0, 1.0)));
    float az = degrees(atan(rd.x, -rd.z));
    float wel = wallElevation(rd);
    vec3 col = skyGradient(wel);
    col = planetAndMoon(col, rd, wel, px);
    col = clouds(col, az, el, degrees(px));
    return col;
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
    float px = 2.0 * tanHalf / iResolution.y;        // one pixel, in radians

    // sky pixels carry the far distance (1e6 for an infinite projection)
    float skyDepth = (far > 0.0 ? far : 1e6) * 0.999;
    bool isSky = depth <= 0.0 || depth >= skyDepth;
    float el = wallElevation(skyFrame(rd));
    vec3 col;
    if (isSky) {
        col = skyColor(rd, px);
    } else {
        // grade: the reference never reaches black; its shadows sit in a warm brown
        col = scene;
        col = min(pow(col, GRADE_GAMMA) * GRADE_GAIN, vec3(1.0));
        col += (col * col * (3.0 - 2.0 * col) - col) * GRADE_CONTRAST;
        col = clamp(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, GRADE_SATURATION), 0.0, 1.0);
        col = 1.0 - (1.0 - col) * (1.0 - GRADE_LIFT);

        // distance haze towards the horizon's peach, thinning with height
        float dist = depth * rayLen;
        vec3 world = sg_camera.position.xyz + rd * dist;
        float f = 1.0 - exp(-HAZE_DENSITY * max(dist - HAZE_START, 0.0));
        f *= exp(-HAZE_HEIGHT * max(world.y, 0.0));
        vec3 hazeCol = mix(HAZE_COLOR, min(skyGradient(max(el, 0.0)), vec3(1.0)), HAZE_SKY);
        // the haze keeps a little of what it covers: far lit faces stay brighter than far shaded ones
        hazeCol *= 1.0 + HAZE_SHADE * (dot(col, vec3(0.2126, 0.7152, 0.0722)) - HAZE_SHADE_MID);
        col = mix(col, hazeCol, min(f, HAZE_MAX));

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
        vec3 glow = skyGradient(max(el, 2.0)) * open * WRAP;
        col = 1.0 - (1.0 - col) * (1.0 - glow * 0.5);
    }

    // a wide warm glow hugging the horizon line, over sky and far geometry alike
    float band = exp(-abs(el - 1.5) / 5.0);
    col += vec3(0.030, 0.014, 0.0) * band * (isSky ? 1.0 : clamp(depth / 150.0, 0.0, 1.0));

    // vignette: the corners sink towards a dusky mauve
    // (fitted to the reference's bare sky: 0.217 (x^2 + 0.47 y^2)^2 with x, y = -1..1 across the frame)
    vec2 v = ndc * ndc;
    float vg = v.x + 0.47 * v.y;
    col = mix(col, VIGNETTE_COLOR, min(VIGNETTE * vg * vg, 1.0));

    // a hint of dither so the wide gradients do not band in 8 bits
    col += (hash33(vec3(fragCoord, 1.0)).x - 0.5) / 255.0;
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
