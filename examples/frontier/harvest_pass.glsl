// Frontier Harvest: everything that is not geometry. The sky, the far mountains, the dust (haze by distance, a layer
// hugging the ground, and clouds of it at world positions), the embers, the light wrap, the grade, the glow and the
// vignette, composited over the scene by depth.
//
// iChannel0 = scene colour (display-ready: exposed, ACES tonemapped, sRGB encoded, with the scene's own sky in it)
// iChannel1 = scene depth (view-space z in meters; the camera's far distance where there is only sky)
//
// Everything is fixed in the WORLD: every pixel's view ray is rebuilt from the scene camera (sg_camera), so sky,
// mountains, dust and embers stay put when the camera moves or turns. Colours are display values (sRGB 0..1) fitted to
// the reference picture; see out/harvest/LOOK.md.

// ================================================================ placed by the layout: dust clouds and embers
// Positions are world meters (+Y up). If a row's *_ENTITY id is not 0, that row's position is in that entity's LOCAL
// space instead and follows it (the truck's cloud behind the truck, the plough's dust at the plough).

// Clouds of dust: soft ellipsoids, far ones first. Flat ones (0.5 m high) are sheets that are dense at the ground and
// gone by knee height, so figures stand in them without being swallowed. One row each: centre, radii (x, y, z), and its look: x = how thick (0..3),
// y = how pale (0 the orange of the ground dust .. 1 the pale cream of the truck's cloud).
const int  DUST_COUNT = 6;
const vec3 DUST_POS[DUST_COUNT]  = vec3[](vec3(33.5, 1.8, -52.0), vec3(-1.0, 0.9, -19.0), vec3(-0.5, 0.70, -14.6), vec3(0.5, 0.10, -14.2), vec3(8.5, 0.05, -13.5), vec3(4.5, 0.05, -10.5));
const vec3 DUST_SIZE[DUST_COUNT] = vec3[](vec3( 7.5, 3.0,   5.0), vec3( 9.0, 1.6,   4.5), vec3( 5.6, 1.70,   2.8), vec3(8.0, 0.55,   3.2), vec3(7.0, 0.45,   3.5), vec3(3.0, 0.35,   2.0));
const vec2 DUST_LOOK[DUST_COUNT] = vec2[](vec2(1.6, 0.95),        vec2(2.4, 0.25),        vec2(2.8, 0.30),         vec2(2.4, 0.40),        vec2(1.5, 0.45),        vec2(1.0, 0.45));
const uint DUST_ENTITY[DUST_COUNT] = uint[](0u, 0u, 0u, 0u, 0u, 0u);
const float DUST_DRIFT = 0.25;       // how fast the billows move, m/s (0: still)

// Embers: boxes of drifting orange sparks. One row each: the box's centre and full size, and how many (up to 48).
const int  EMBER_COUNT = 2;
const vec3 EMBER_POS[EMBER_COUNT]  = vec3[](vec3(0.2, 0.80, -13.5), vec3(5.5, 0.6, -8.5));
const vec3 EMBER_SIZE[EMBER_COUNT] = vec3[](vec3(7.5, 1.6,    5.0), vec3(7.0, 1.4, 8.0));
const int  EMBER_N[EMBER_COUNT]    = int[](44, 40);
const uint EMBER_ENTITY[EMBER_COUNT] = uint[](0u, 0u);
const float EMBER_SIZE_MIN = 0.020, EMBER_SIZE_MAX = 0.070;   // radius, meters
const float EMBER_STRENGTH = 1.0;
const float EMBER_DRIFT = 1.0;       // how lively they are (0: still)

// ================================================================ knobs
const float SKY_YAW_DEG   = 0.0;     // turns the whole sky and the mountains about +Y (0: the key-art view looks down -Z)
const float SKY_PITCH_DEG = -0.29;    // lifts them: the laid-out camera's pitch minus the 3.2 deg they were drawn for
const float MOUNTAINS     = 1.0;     // 1: the far left ridge and the big right peak are drawn here; 0: left to geometry

const float HAZE_DENSITY  = 0.004;   // the air's haze, per meter beyond HAZE_START
const float HAZE_START    = 40.0;
const float HAZE_MAX      = 0.93;    // the farthest geometry keeps a silhouette
const vec3  HAZE_COLOR    = vec3(0.985, 0.745, 0.545);   // far: the pale peach the mountains sit in
const vec3  DUST_COLOR    = vec3(0.860, 0.460, 0.290);   // near: the orange of the dust over the ground
const vec3  DUST_PALE     = vec3(1.000, 0.800, 0.620);   // the pale clouds
const float GROUND_DUST   = 0.160;   // density of the dust layer at ground level, per meter beyond GROUND_START
const float GROUND_HEIGHT = 0.6;     // its scale height, meters: it has thinned to a third 0.66 m up
const float GROUND_START  = 6.0;    // meters of clear air in front of the camera
const float GROUND_REACH  = 34.0;    // the layer is the work site's own dust: it stops thickening this many meters in, so the truck stays a dark shape
const float HAZE_SKY      = 0.15;    // how much of the sky's own colour the far haze takes on
const float WRAP          = 0.55;    // how much of the sky's light spills over silhouettes
const float GLOW          = 0.14;    // the warm glow low in the frame, right of centre (screen space)

// the vignette: mix towards a dark red by VIG_K (x^2 + VIG_BOTTOM y^2 below the middle)^VIG_POW, x, y = -1..1.
// The sky fit found no darkening towards the top; the bottom corners are the dark ones.
const float VIG_K = 0.171, VIG_BOTTOM = 1.8, VIG_POW = 1.033;
const vec3 VIG_COLOR = vec3(0.340, 0.050, 0.120);

// the dust veil over the left of the sky: fitted with the gradient (out/harvest/skyfit.py)
const float VEIL = 0.568, VEIL_AZ = -7.66, VEIL_WIDTH = 17.2;   // strength, centre and width in degrees of azimuth
const vec3 VEIL_COLOR = vec3(1.20, 0.886, 0.771);

// the grade over the geometry (by eye until the scene is laid out; then refitted with out/tonefit2.py)
const vec3  GRADE_GAMMA   = vec3(1.00, 1.00, 1.10);
const vec3  GRADE_GAIN    = vec3(1.05, 1.00, 0.95);
const float GRADE_CONTRAST = 0.0;
const float GRADE_SATURATION = 1.25;
const vec3  GRADE_WARM    = vec3(1.08, 0.95, 0.90);   // multiplies the mid tones
const vec3  GRADE_LIFT    = vec3(0.070, 0.066, 0.090);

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
// Fitted to the reference's bare sky together with the veil and the vignette: one key every 1.61 degrees of elevation
// from 1 degree up. Values over 255 are real: the sky is brighter than the display there.
const int SKY_KEYS = 15;
const float SKY_EL0 = 1.0, SKY_STEP = 1.6143;
const vec3 SKY[SKY_KEYS] = vec3[](
    RGB(255, 216, 142), RGB(255, 229, 172), RGB(256, 240, 198), RGB(264, 245, 208), RGB(256, 248, 220),
    RGB(246, 253, 231), RGB(234, 258, 238), RGB(219, 262, 245), RGB(202, 267, 253), RGB(182, 269, 257),
    RGB(156, 267, 260), RGB(129, 267, 262), RGB( 96, 264, 262), RGB( 60, 261, 262), RGB( 25, 258, 261));

vec3 skyGradient(float el)
{
    float t = (el - SKY_EL0) / SKY_STEP;
    if (t >= float(SKY_KEYS - 1)) {
        // above the picture: on towards a deeper teal
        float u = (t - float(SKY_KEYS - 1)) / 14.0;
        vec3 c = mix(SKY[SKY_KEYS - 1], RGB(0, 232, 250), clamp(u, 0.0, 1.0));
        return mix(c, RGB(0, 150, 190), smoothstep(1.0, 2.6, u));
    }
    if (t < 0.0) return mix(SKY[0], HAZE_COLOR, smoothstep(0.0, -1.2, t));   // down into the haze at the horizon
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


// ---------------------------------------------------------------- far mountains
// Outlines read off the reference as (azimuth, elevation) in degrees: the soft ridge on the left and the big peak on
// the right. They are drawn where the scene has only sky, so any mesh stands in front of them.
const int RIDGE_N = 12;
const vec2 RIDGE[RIDGE_N] = vec2[](
    vec2(-42.41, 5.01), vec2(-37.73, 7.09), vec2(-33.13, 7.99), vec2(-31.47, 8.38), vec2(-30.19, 8.34), vec2(-28.40, 7.88),
    vec2(-26.55, 6.83), vec2(-25.36, 6.12), vec2(-23.42, 5.26), vec2(-20.15, 3.92), vec2(-14.87, 2.09), vec2(-7.09, -0.42));
const int PEAK_N = 17;
const vec2 PEAK[PEAK_N] = vec2[](
    vec2(6.64, -0.42), vec2(11.71, 1.89), vec2(15.27, 3.42), vec2(17.15, 4.21), vec2(18.99, 4.99), vec2(21.29, 5.40),
    vec2(23.56, 7.10), vec2(24.77, 7.25), vec2(26.12, 8.35), vec2(27.39, 8.97), vec2(28.42, 8.58), vec2(29.39, 7.91),
    vec2(30.65, 6.57), vec2(33.06, 5.82), vec2(35.86, 4.65), vec2(39.77, 2.90), vec2(44.98, -0.30));

float ridgeHeight(float az)
{
    if (az <= RIDGE[0].x) return RIDGE[0].y - (RIDGE[0].x - az) * 0.4;
    float y = -5.0;
    for (int i = 0; i < RIDGE_N - 1; i++)
        if (az >= RIDGE[i].x && az <= RIDGE[i + 1].x) y = mix(RIDGE[i].y, RIDGE[i + 1].y, (az - RIDGE[i].x) / (RIDGE[i + 1].x - RIDGE[i].x));
    return y;
}
float peakHeight(float az)
{
    float y = -5.0;
    for (int i = 0; i < PEAK_N - 1; i++)
        if (az >= PEAK[i].x && az <= PEAK[i + 1].x) y = mix(PEAK[i].y, PEAK[i + 1].y, (az - PEAK[i].x) / (PEAK[i + 1].x - PEAK[i].x));
    return y;
}

vec3 mountains(vec3 col, float az, float el, float aa)
{
    // the big peak: flat peach in the haze, broken into a few lit and shaded facets, paling towards its foot
    float h = peakHeight(az);
    if (el < h + aa) {
        float f = facet(vec2(az * 0.30 + el * 0.22, el * 0.62 - az * 0.10) + 11.0);
        float tone = mix(0.975, 1.02, smoothstep(0.44, 0.47, f)) * mix(1.0, 1.02, smoothstep(0.66, 0.69, f));
        vec3 c = RGB(238, 188, 142) * tone;
        c = mix(c, RGB(250, 201, 152), smoothstep(4.0, 0.5, el) * 0.8);
        c = mix(c, HAZE_COLOR, smoothstep(1.2, -0.4, el));
        col = mix(col, c, smoothstep(aa, -aa, el - h) * 0.97);
    }
    // the left ridge: softer and further into the dust, more orange towards its foot
    h = ridgeHeight(az);
    if (el < h + aa * 2.0) {
        float f = facet(vec2(az * 0.4 - el * 0.2, el * 0.9) + 3.0);
        vec3 c = mix(RGB(232, 160, 116), RGB(246, 187, 142), smoothstep(-3.5, 0.0, el - h));
        c *= mix(0.975, 1.02, smoothstep(0.45, 0.5, f));
        c = mix(c, DUST_COLOR * 1.03, smoothstep(2.5, -0.5, el) * 0.55);
        col = mix(col, c, smoothstep(aa * 2.0, -aa * 2.0, el - h) * 0.96);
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
    float wel = wallElevation(rd);
    vec3 col = skyGradient(wel);
    // the dust veil: paler and warmer towards the left (by the sine of the azimuth, so it has no seam behind the viewer)
    float sx = rd.x / max(length(rd.xz), 1e-5);
    float veil = VEIL / (1.0 + exp((sx - sin(radians(VEIL_AZ))) / radians(VEIL_WIDTH)));
    col = mix(col, VEIL_COLOR, veil * smoothstep(-1.0, 3.0, wel));
    if (MOUNTAINS > 0.0 && rd.z < 0.0) {
        float az = degrees(atan(rd.x, -rd.z)), el = degrees(asin(clamp(rd.y, -1.0, 1.0)));
        col = mountains(col, az, el, degrees(px));
    }
    return col;
}

// ---------------------------------------------------------------- haze
// How much dust lies between the camera and a point: the air's haze by distance, and the layer that hugs the ground
// (exponential in height, integrated along the ray). Returns the two shares: x far haze, y ground dust.
vec2 hazeAmount(vec3 ro, vec3 p, float dist)
{
    float far = 1.0 - exp(-HAZE_DENSITY * max(dist - HAZE_START, 0.0));
    float y0 = max(ro.y, 0.0) / GROUND_HEIGHT, y1 = max(p.y, 0.0) / GROUND_HEIGHT, dy = y1 - y0;
    float mean = abs(dy) < 1e-3 ? exp(-y0) : (exp(-y0) - exp(-y1)) / dy;      // the layer's mean density along the ray
    float reach = max(dist - GROUND_START, 0.0);
    reach = min(reach * reach / (reach + 5.0), GROUND_REACH);                                   // it comes on gently, with no edge on the ground
    float ground = 1.0 - exp(-GROUND_DUST * mean * reach);
    return vec2(far, ground);
}

vec3 applyHaze(vec3 col, vec3 ro, vec3 p, float dist, vec3 farCol)
{
    vec2 h = hazeAmount(ro, p, dist);
    col = mix(col, DUST_COLOR * (0.90 + 0.35 * dot(col, vec3(0.2126, 0.7152, 0.0722))), min(h.y, HAZE_MAX));
    return mix(col, farCol, min(h.x, HAZE_MAX));
}

// ---------------------------------------------------------------- dust clouds and embers
vec3 anchor(uint entity, vec3 p)
{
    if (entity == 0u) return p;
    uint slot = sgSceneFindEntity(entity);
    return slot == SG_NONE ? p : sgInstancePoint(sg_instances[slot], p);
}

// A soft ellipsoid of dust along the ray ro + rd t, nearer than tMax: opacity, and the distance it was met at.
// The ray's chord through the ellipsoid gives the thickness; a slow noise billows it and frays its edge.
float dustCloud(vec3 ro, vec3 rd, float tMax, vec3 c, vec3 r, float thick, float seed, out float tHit)
{
    tHit = tMax;
    vec3 o = (ro - c) / r, d = rd / r;
    float a = dot(d, d), b = dot(o, d), cc = dot(o, o) - 1.0;
    float disc = b * b - a * cc;
    if (disc <= 0.0) return 0.0;
    float s = sqrt(disc);
    float t0 = max((-b - s) / a, 0.0), t1 = min((-b + s) / a, tMax);
    if (t1 <= t0) return 0.0;
    float chord = (t1 - t0) * sqrt(a) * 0.5;                       // 0..1: 1 through the middle
    vec3 pm = ro + rd * (0.5 * (t0 + t1));
    vec3 w = pm * vec3(0.55, 0.9, 0.55) + vec3(iTime * DUST_DRIFT * 0.4, 0.0, seed * 7.0);
    float n = 0.62 * vnoise(w) + 0.38 * vnoise(w * 2.3 + 4.0);
    float body = smoothstep(0.0, 1.0, chord) * chord;
    float billow = smoothstep(0.22, 0.75, n + 0.55 * chord - 0.25);
    tHit = 0.5 * (t0 + t1);
    return 1.0 - exp(-thick * body * billow * 1.6);
}

// The embers of one box along the ray: soft orange discs of different sizes, some bright, drifting. Returns the
// colour to add and (a) how much they cover.
vec4 embers(vec3 ro, vec3 rd, float tMax, vec3 c, vec3 size, int n, float seed)
{
    vec3 oc = c - ro;
    float tc = dot(oc, rd);
    float reach = 0.5 * length(size) + 0.6;
    if (dot(oc, oc) - tc * tc > reach * reach) return vec4(0.0);
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 48; i++) {
        if (i >= n) break;
        vec3 h = hash33(vec3(float(i) * 1.37 + 0.5, seed * 9.1, 2.0));
        vec3 g = hash33(vec3(float(i) * 2.11 + 4.5, seed * 3.7, 8.0));
        vec3 p = c + (h - 0.5) * size;
        float ph = iTime * EMBER_DRIFT;
        p += vec3(sin(ph * 0.35 + g.x * 6.283), 0.6 * sin(ph * 0.5 + g.y * 6.283), cos(ph * 0.27 + g.z * 6.283)) * 0.22;
        vec3 op = p - ro;
        float t = dot(op, rd);
        if (t <= 0.05 || t >= tMax) continue;
        float r = mix(EMBER_SIZE_MIN, EMBER_SIZE_MAX, g.x * sqrt(g.x));
        float d2 = dot(op, op) - t * t;
        if (d2 >= r * r * 2.6) continue;
        float d = sqrt(d2) / r;
        float bright = mix(0.35, 1.0, g.y * g.y) * (0.8 + 0.2 * sin(ph * 2.0 + g.z * 40.0));
        float disc = smoothstep(1.0, 0.72, d);                     // the soft out-of-focus disc
        float halo = exp(-d * d * 1.2) * 0.25;
        vec3 ec = mix(RGB(238, 120, 44), RGB(255, 190, 80), g.y);
        float cov = clamp(disc * bright + halo * bright, 0.0, 1.0) * (1.0 - acc.a);
        acc.rgb += ec * cov; acc.a += cov * 0.85;
    }
    return acc;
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
    vec3 hazeFar = mix(HAZE_COLOR, min(skyGradient(max(el, 0.0)), vec3(1.0)), HAZE_SKY);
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
        // a warm cast in the mids: the art's tans and sands lean orange
        // (the pale, unsaturated ones only: the red ground is left alone)
        float mid = dot(col, vec3(0.2126, 0.7152, 0.0722)); mid = 4.0 * mid * (1.0 - mid);
        float grey = 1.0 - (max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b))) / max(max(col.r, max(col.g, col.b)), 1e-3);
        col *= mix(vec3(1.0), GRADE_WARM, mid * smoothstep(0.25, 0.75, grey));

        // dust: the layer over the ground, then the air's haze
        col = applyHaze(col, ro, ro + rd * dist, dist, hazeFar);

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

    // dust clouds, far ones first so near ones lie over them (the table is short: order it far to near if it matters)
    for (int i = 0; i < DUST_COUNT; i++) {
        float t;
        float a = dustCloud(ro, rd, dist, anchor(DUST_ENTITY[i], DUST_POS[i]), DUST_SIZE[i], DUST_LOOK[i].x, float(i) + 1.0, t);
        if (a > 0.0) {
            vec3 dc = mix(DUST_COLOR * 1.04, DUST_PALE, DUST_LOOK[i].y);
            dc = mix(dc, hazeFar, 0.5 * (1.0 - exp(-HAZE_DENSITY * max(t - HAZE_START, 0.0))));
            col = mix(col, dc, a);
        }
    }
    // embers on top
    for (int i = 0; i < EMBER_COUNT; i++) {
        vec4 e = embers(ro, rd, dist, anchor(EMBER_ENTITY[i], EMBER_POS[i]), EMBER_SIZE[i], EMBER_N[i], float(i) + 1.0);
        col = col * (1.0 - e.a * EMBER_STRENGTH) + e.rgb * EMBER_STRENGTH;
    }

    // the glow: a wide warm bloom low in the frame, right of centre
    vec2 gd = (ndc - vec2(0.30, -0.25)) * vec2(0.8, 1.5);
    col += vec3(1.0, 0.62, 0.36) * GLOW * exp(-dot(gd, gd) * 1.5);

    // vignette: the sides and, most of all, the bottom corners sink towards a dark red
    float vy = min(ndc.y, 0.0);
    float vg = min(VIG_K * pow(ndc.x * ndc.x + VIG_BOTTOM * vy * vy, VIG_POW), 1.0);
    col = mix(col, VIG_COLOR, vg);

    // a hint of dither so the wide gradients do not band in 8 bits
    col += (hash33(vec3(fragCoord, 1.0)).x - 0.5) / 255.0;
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
