// Frontier Town: everything that is not geometry. The sky, the cracked planet, the far buttes behind the canyon, the
// distance haze, the road's tyre tracks, dirt and stones, the neon's glow, the grade and the vignette, composited over
// the scene by depth.
//
// iChannel0 = scene colour (display-ready: exposed, ACES tonemapped, sRGB encoded)
// iChannel1 = scene depth (view-space z in meters; the camera's far distance where there is only sky)
//
// The sky and the far buttes are painted in the reference picture's own pixels (1288 x 725): a view ray is turned
// into the pixel it would land on for the camera the layout matched (REF_*: constants, not the live camera), so they
// are a function of the world direction alone: they turn with the camera and do not slide when it walks. The ground
// detail is fixed to the world through the depth and multiplies the scene colour, so shadows lie over it.
// See out/town/LOOK.md.

// ================================================================ knobs
const float REF_FOV_DEG   = 55.000;    // the camera matched to the picture: vertical fov,
const float REF_PITCH_DEG = 0.000;    // pitch (negative looks down),
const float REF_YAW_DEG   = 0.000;     // heading (degrees from -Z towards +X),
const vec2  REF_SHIFT     = vec2(0.0000, 0.0759);   // and lens shift (scene camera "shift")
const float SKY_LIFT      = 0.0;     // rows of the picture: raises (+) sky, planet and buttes together
const float HORIZON_ROW   = 335.0;   // the row of the picture the far layers stand on

const vec2  PLANET_PIX    = vec2(981.0, 103.0);   // the planet's centre in the picture ((990, 100) there: a true disc this far off the
                                                  // lens's axis is drawn stretched outwards, so its direction is taken a little inwards)
const float PLANET_RADIUS_PIX = 98.0;
const float PLATE_FREQ    = 3.3;     // shards per planet radius
const vec2  PLATE_SEED    = vec2(4.3, 9.1);
const float BUTTES        = 1.0;     // 1: the pass draws the far buttes where the scene has sky; 0: sky only

const float HAZE_DENSITY  = 0.0035;  // per meter beyond HAZE_START
const float HAZE_START    = 60.0;    // meters without haze in front of the camera
const float HAZE_MAX      = 0.60;
const vec3  HAZE_COLOR    = vec3(0.930, 0.690, 0.610);   // the far mesas' pale pink
const float HAZE_SHADE    = 0.45;    // how much the haze's brightness follows the surface under it
const float WRAP          = 0.35;    // how much of the sky's light spills over silhouettes

const float GROUND_Y      = 0.0;     // the street's height
const float TRACKS        = 0.30;    // how dark the tyre tracks are (0: none)
const float WORN          = 0.08;    // how much darker and browner the road's band is than the open ground
const float EDGE          = 0.20;    // how much darker the road's edges are
const float DIRT          = 0.10;    // strength of the dirt's light and dark patches
const float STONES        = 0.30;    // scattered small stones (0: none)
const float GROUND_GAIN   = 1.26;    // the detail darkens more than it lightens: this puts the ground's mean back
const vec3  GROUND_SHADE  = vec3(0.84, 1.40, 2.40);   // cast shadows on the dirt are a cool brown: the shaded ground's colour factor
const vec2  GROUND_SHADE_AT = vec2(0.80, 0.67);       // the dirt's red (display, 0..1) lit and in shade: between them the factor comes in
const float ROAD_HALF     = 2.0;     // meters: half the worn road's width
const vec2  SUN_XZ        = vec2(-0.90, -0.44);   // the way the light travels on the ground (for the stones' shadows)
const float SHADOW_LENGTH = 1.15;    // shadow length per height (sun 41 degrees up)

// the road's centre line on the ground (world x, z), from tracks.py
const int ROAD_N = 21;
const vec2 ROAD[ROAD_N] = vec2[](vec2(1.61, 2.45), vec2(1.77, -1.55), vec2(1.94, -5.71), vec2(2.00, -6.82), vec2(1.99, -7.07), vec2(1.90, -7.72), vec2(1.76, -8.41), vec2(1.59, -9.19), vec2(1.47, -10.13), vec2(1.47, -11.30), vec2(1.66, -12.73), vec2(2.16, -14.49), vec2(2.99, -16.51), vec2(4.42, -18.69), vec2(5.82, -21.22), vec2(6.46, -24.43), vec2(6.84, -27.85), vec2(7.30, -31.28), vec2(7.68, -34.28), vec2(7.94, -36.29), vec2(8.10, -37.50));

// soft glows in the air round the lights (world position, radius in meters, colour x strength): the neon sign, the
// doorway, the light it spills on its sill, the stall's lamps. setglow.py sets the positions from the laid-out scene
const int GLOW_N = 4;
const vec3 GLOW_POS[GLOW_N]   = vec3[](vec3(-5.04, 6.05, -13.53), vec3(-5.25, 1.29, -10.23), vec3(-4.85, 0.05, -9.33), vec3(-3.06, 1.65, -10.03));
const float GLOW_SIZE[GLOW_N] = float[](2.2, 1.2, 1.1, 1.4);
const vec3 GLOW_COLOR[GLOW_N] = vec3[](vec3(0.02, 0.06, 0.01), vec3(0.08, 0.20, 0.03), vec3(0.26, 0.34, 0.04), vec3(0.24, 0.13, 0.02));

// the shop's doorway: the layout's 'Doorway glow' card (doorfit.py measures it). The pass paints a lit room into it
const vec3  DOOR_POS      = vec3(-5.354, 1.145, -10.479);   // the card's middle
const vec3  DOOR_RIGHT    = vec3(0.848, -0.000, -0.530);       // along the card, to the right seen from the street
const vec3  DOOR_NORMAL   = vec3(0.525, 0.139, 0.840);      // out of the door, towards the street
const vec2  DOOR_HALF     = vec2(0.40, 1.11);               // half its width and height, meters
const float DOOR_ROOM     = 1.0;     // 1: paint the room; 0: leave the card as the scene has it

const float NEON          = 0.55;    // a tight green halo round the scene's bright neon green (0: none)
const float NEON_REACH    = 0.011;   // its reach, in frame heights

const vec3  GRADE_GAMMA   = vec3(1.04, 1.0, 0.94);
const vec3  GRADE_GAIN    = vec3(1.0, 1.0, 1.0);
const float GRADE_CONTRAST = 0.30;
const float GRADE_SATURATION = 1.0;
const vec3  GRADE_WARM    = vec3(1.05, 0.98, 0.90);    // a warm cast on the pale, unsaturated mid tones
const vec3  GRADE_LIFT    = vec3(0.035, 0.032, 0.050);
const vec3  BOUNCE        = vec3(1.06, 1.0, 0.95);   // the red ground's light on shaded upright faces of pale things (1: none)
const vec3  BOUNCE_FILL   = vec3(0.060, 0.026, 0.018);   // and its red glow added into the darkest upright faces (cliffs' shaded sides)
const vec3  SUN_DIR       = vec3(-0.674, -0.66, -0.329);   // the way the light travels (environment.json)
const vec3  FORM          = vec3(0.70, 0.54, 0.58);   // the cliffs' darker facets and strata: their colour factor (1: none)
const float FORM_FROM     = 24.0;    // meters: only rock further than this (the canyon's walls, not the props and near rocks)
const float VIGNETTE      = 0.14;
const vec3  VIGNETTE_COLOR = vec3(0.25, 0.03, 0.10);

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
float lumps(float x, float seed)
{
    float i = floor(x), f = fract(x);
    return mix(hash11(i + seed), hash11(i + 1.0 + seed), f);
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
// 2D Voronoi: x = distance to the nearest cell border, yz = the cell.
vec3 voronoi2(vec2 x)
{
    vec2 n = floor(x), f = fract(x);
    vec2 mg = vec2(0.0), mr = vec2(0.0);
    float md = 8.0;
    for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(i, j);
        vec2 r = g + 0.10 + 0.80 * hash33(vec3(n + g, 7.0)).xy - f;
        float d = dot(r, r);
        if (d < md) { md = d; mr = r; mg = g; }
    }
    md = 8.0;
    for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
        vec2 g = mg + vec2(i, j);
        vec2 r = g + 0.10 + 0.80 * hash33(vec3(n + g, 7.0)).xy - f;
        vec2 dr = r - mr;
        if (dot(dr, dr) > 1e-5) md = min(md, dot(0.5 * (mr + r), normalize(dr)));
    }
    return vec3(md, n + mg);
}

// ---------------------------------------------------------------- the reference camera
// A world direction to the picture's pixel (x right, y DOWN), with its azimuth from the reference view in degrees in z.
// The picture is a wall facing the reference view; past BEND (46 degrees) to either side the wall bends into a
// cylinder round the viewer: x then runs on evenly with the azimuth and a row is an elevation, so there is a level
// horizon and a sky whichever way the camera turns.
const float BEND = 0.80;
vec3 toPicture(vec3 rd)
{
    float yaw = radians(REF_YAW_DEG), p = radians(REF_PITCH_DEG);
    rd.xz = mat2(cos(yaw), -sin(yaw), sin(yaw), cos(yaw)) * rd.xz;
    vec3 v = vec3(rd.x, rd.y * cos(p) + rd.z * sin(p), rd.y * sin(p) - rd.z * cos(p));   // right, up, forward
    float l = max(length(v.xz), 1e-5);
    float az = atan(v.x, v.z);
    float c = v.z / l - cos(BEND);
    float z = l * (cos(BEND) + 0.5 * (c + sqrt(c * c + 0.002)));
    float a = abs(az);
    float sx = sign(az) * (a < BEND ? tan(a) : tan(BEND) + (a - BEND) / (cos(BEND) * cos(BEND)));
    float t = tan(radians(REF_FOV_DEG) * 0.5);
    return vec3(644.0 + 362.5 * sx / t + 644.0 * REF_SHIFT.x, 362.5 - 362.5 * (v.y / z / t + REF_SHIFT.y) - SKY_LIFT, degrees(az));
}
// The picture's pixel back to a world direction (inside the flat part of the wall).
vec3 fromPicture(vec2 pix)
{
    float yaw = radians(REF_YAW_DEG), p = radians(REF_PITCH_DEG);
    float t = tan(radians(REF_FOV_DEG) * 0.5);
    vec3 v = normalize(vec3((pix.x - 644.0 - 644.0 * REF_SHIFT.x) / 362.5 * t, ((362.5 - pix.y - SKY_LIFT) / 362.5 - REF_SHIFT.y) * t, 1.0));
    vec3 rd = vec3(v.x, v.y * cos(p) + v.z * sin(p), v.y * sin(p) - v.z * cos(p));
    rd.xz = mat2(cos(yaw), sin(yaw), -sin(yaw), cos(yaw)) * rd.xz;
    return rd;
}

// ---------------------------------------------------------------- sky
// Keys every 20 rows from row 10 down, sampled on the picture's bare sky at x 700..780; the sky is paler and warmer
// towards the right (the sun's side), measured at x 300..420 and 1100..1180.
const int SKY_KEYS = 9;
const vec3 SKY[SKY_KEYS] = vec3[](RGB(110, 211, 217), RGB(120, 216, 220), RGB(133, 222, 223), RGB(142, 227, 226), RGB(151, 230, 227),
                                  RGB(162, 233, 228), RGB(177, 235, 228), RGB(188, 236, 228), RGB(199, 237, 226));
vec3 skyGradient(vec3 pix)
{
    float t = (pix.y - 10.0) / 20.0;
    vec3 c;
    if (t <= 0.0) {
        // above the picture: on towards a deeper teal
        c = mix(SKY[0], RGB(74, 190, 206), smoothstep(0.0, 12.0, -t));
        c = mix(c, RGB(40, 150, 186), smoothstep(10.0, 40.0, -t));
    } else if (t >= float(SKY_KEYS - 1)) {
        // under the lowest bare sky of the picture: paler still, a warm cream on the horizon
        c = mix(SKY[SKY_KEYS - 1], RGB(216, 238, 222), smoothstep(170.0, 250.0, pix.y));
        c = mix(c, RGB(240, 216, 196), smoothstep(250.0, HORIZON_ROW + 10.0, pix.y));
    } else {
        int i = int(t);
        c = mix(SKY[i], SKY[i + 1], t - float(i));
    }
    // warmer and paler towards the sun's side (80 degrees to the right), by azimuth so it closes round the back
    float side = clamp(1.65 * (cos(radians(pix.z - 80.0)) - 0.307), -0.32, 1.2);
    c += RGB(25, 12, 2) * side * smoothstep(-300.0, 60.0, pix.y);
    // and a shade deeper towards the upper left
    return c * (1.0 - vec3(0.075, 0.07, 0.05) * smoothstep(2.0, -26.0, pix.z) * smoothstep(-150.0, -80.0, pix.z) * smoothstep(200.0, 0.0, pix.y));
}

// ---------------------------------------------------------------- the planet
// A cracked pale shell over a body that is hardly more than the sky: whole and bright on its sunlit right, breaking
// up towards the left into angular white shards with the teal showing between them, fewer and smaller the further
// left. d = -1..1 across the disc, +y up. Returns how much of the pale shell there is (0..1).
float shell(vec2 d, float px)
{
    vec2 q = d + 0.07 * (vec2(vnoise(vec3(d * 2.3, 5.0)), vnoise(vec3(d * 2.3, 19.0))) - 0.5);
    float rag = facet(q * 9.0 + 2.0) - 0.5, rag2 = facet(q * 23.0 + 7.0) - 0.5;
    vec3 v = voronoi2(q * PLATE_FREQ + PLATE_SEED);
    vec3 h = hash33(vec3(v.yz, 17.0));
    // how whole the shell is here: 1 on the right, 0 at the left limb; the lower left goes first
    float whole = smoothstep(-1.0, 0.55, d.x + 0.25 * d.y + 0.30 * (vnoise(vec3(d * 1.6, 31.0)) - 0.5));
    float there = step(h.x, mix(0.20, 1.12, whole));                         // this shard is still in place
    float aa = px * PLATE_FREQ * 1.5 + 0.006;
    // the gaps between shards: wide on the left, closed where the shell is whole
    float gap = mix(0.19, -0.08, smoothstep(0.55, 1.0, whole)) * mix(0.6, 1.3, h.z) + 0.09 * rag + 0.04 * rag2;
    float shard = smoothstep(gap, gap + aa, v.x) * mix(0.94, 1.0, h.y);
    return max(there * shard, 0.07 + 0.05 * whole);
}

vec3 planet(vec3 sky, vec3 rd, vec3 pix, float px)
{
    vec3 dir = fromPicture(PLANET_PIX);
    vec3 edge = fromPicture(PLANET_PIX + vec2(0.0, PLANET_RADIUS_PIX));
    vec3 side = fromPicture(PLANET_PIX + vec2(PLANET_RADIUS_PIX, 0.0));
    float radius = 0.5 * (acos(clamp(dot(dir, edge), -1.0, 1.0)) + acos(clamp(dot(dir, side), -1.0, 1.0)));
    float ang = acos(clamp(dot(rd, dir), -1.0, 1.0));
    vec3 T = normalize(cross(dir, vec3(0.0, 1.0, 0.0))), B = cross(T, dir);
    vec3 off = rd - dir * dot(rd, dir);
    vec2 d = vec2(dot(off, T), dot(off, B)) / sin(radius);       // right, up on the disc
    float limb = ang - radius;
    float cover = smoothstep(px, -px, limb);
    vec2 nd = normalize(d + 1e-5);
    float lit = smoothstep(-0.9, 0.7, dot(nd, normalize(vec2(0.9, 0.25))));   // the bright limb is on the right
    // towards the horizon the haze takes it
    float low = smoothstep(HORIZON_ROW - 60.0, HORIZON_ROW - 190.0, pix.y);
    vec3 col = sky;
    // a soft halo outside the limb on the lit side, and a wide breath of light round it
    col += vec3(1.0, 0.90, 0.72) * (exp(-max(limb, 0.0) / (0.10 * radius)) * mix(0.0, 0.10, lit) + exp(-max(limb, 0.0) / (0.6 * radius)) * 0.012 * lit) * (1.0 - cover) * low;
    if (cover > 0.0) {
        float r2 = clamp(dot(d, d), 0.0, 1.0);
        // the shell: white with a breath of mint at the top, a warm cream towards its underside
        vec3 pale = mix(RGB(226, 228, 204), RGB(226, 249, 240), smoothstep(-0.75, 0.1, d.y));
        pale = mix(pale, RGB(255, 254, 244), smoothstep(-0.5, 0.7, d.x));
        float s = shell(d, px / radius);
        // the whole disc thins out towards the upper left, where it is hardly more than the sky
        float body = mix(0.86, 1.0, smoothstep(-0.9, 0.3, dot(d, vec2(0.75, -0.45))));
        // a bright rim along the lit limb
        float rim = pow(r2, 4.0) * lit;
        vec3 c = mix(col, pale, clamp(s * body + 0.5 * rim, 0.0, 1.0));
        col = mix(col, c, cover * low);
    }
    return col;
}

// ---------------------------------------------------------------- the far buttes
// Skylines read off the picture: (x, row of the top edge). BUTTE: the tall pale butte in the middle of the picture and
// its shoulders; RIDGE: the palest, farthest layer (the butte right of the planet, low ridges).
const int BUTTE_N = 25;
const vec2 BUTTE[BUTTE_N] = vec2[](vec2(380.0, 160.0), vec2(440.0, 156.0), vec2(470.0, 153.0), vec2(495.0, 154.0), vec2(500.0, 130.0), vec2(520.0, 127.0), vec2(530.0, 116.0), vec2(585.0, 117.0), vec2(590.0, 98.0), vec2(598.0, 76.0), vec2(610.0, 70.0), vec2(620.0, 64.0), vec2(632.0, 58.0), vec2(650.0, 58.0), vec2(672.0, 63.0), vec2(680.0, 74.0), vec2(690.0, 97.0), vec2(702.0, 101.0), vec2(708.0, 150.0), vec2(722.0, 154.0), vec2(730.0, 166.0), vec2(745.0, 168.0), vec2(760.0, 178.0), vec2(790.0, 186.0), vec2(880.0, 200.0));
const int RIDGE_N = 17;
const vec2 RIDGE[RIDGE_N] = vec2[](vec2(840.0, 215.0), vec2(905.0, 182.0), vec2(912.0, 178.0), vec2(920.0, 192.0), vec2(932.0, 196.0), vec2(940.0, 207.0), vec2(970.0, 212.0), vec2(978.0, 205.0), vec2(1012.0, 190.0), vec2(1018.0, 150.0), vec2(1030.0, 144.0), vec2(1040.0, 142.0), vec2(1062.0, 143.0), vec2(1072.0, 146.0), vec2(1082.0, 152.0), vec2(1090.0, 171.0), vec2(1150.0, 176.0));

// Made-up mesas all the way round, by azimuth (degrees), so they close behind the viewer: rows above the horizon.
float wildSkyline(float az, float cellDeg, float seed, float base, float tall)
{
    float n = 360.0 / cellDeg;
    float u = (az + 180.0) / cellDeg;
    float s = mod(floor(u), n), f = fract(u);
    vec3 h = hash33(vec3(s, seed, 3.0));
    float w0 = 0.08 + 0.25 * h.y, w1 = w0 + 0.25 + 0.4 * h.z;                 // where in its cell the mesa stands
    float mesa = step(0.42, h.x) * smoothstep(w0, w0 + 0.035, f) * smoothstep(w1 + 0.035, w1, f) * (0.35 + 0.65 * hash11(s * 7.0 + seed));
    float step2 = step(0.5, hash11(s * 3.0 + seed + 1.0)) * smoothstep(w0 + 0.12, w0 + 0.14, f) * smoothstep(w1 - 0.06, w1 - 0.08, f) * 0.3;
    float low = mod(floor(u * 5.0), n * 5.0);
    float lump = mix(hash11(low + seed * 13.0), hash11(mod(low + 1.0, n * 5.0) + seed * 13.0), fract(u * 5.0));
    return base + tall * (mesa + step2 * mesa) + 0.18 * tall * lump;
}

// rows above the horizon of a layer's top; outside the stretch read off the picture it carries on as made-up mesas
float skyline(vec3 pix, int which)
{
    float x = pix.x, y, x0, x1, wild;
    if (which == 0) {
        x0 = BUTTE[0].x; x1 = BUTTE[BUTTE_N - 1].x; y = BUTTE[0].y;
        for (int i = 0; i < BUTTE_N - 1; i++)
            if (x >= BUTTE[i].x) y = mix(BUTTE[i].y, BUTTE[i + 1].y, clamp((x - BUTTE[i].x) / (BUTTE[i + 1].x - BUTTE[i].x), 0.0, 1.0));
        wild = wildSkyline(pix.z, 15.0, 2.0, 95.0, 150.0);
    } else {
        x0 = RIDGE[0].x; x1 = RIDGE[RIDGE_N - 1].x; y = RIDGE[0].y;
        for (int i = 0; i < RIDGE_N - 1; i++)
            if (x >= RIDGE[i].x) y = mix(RIDGE[i].y, RIDGE[i + 1].y, clamp((x - RIDGE[i].x) / (RIDGE[i + 1].x - RIDGE[i].x), 0.0, 1.0));
        wild = wildSkyline(pix.z + 4.0, 9.0, 7.0, 80.0, 75.0);
    }
    float inside = smoothstep(x0 - 60.0, x0, x) * smoothstep(x1 + 60.0, x1, x);
    return mix(wild, HORIZON_ROW - y, inside);
}

// A mesa's face at x, up rows above the horizon, under its skyline h: a sunlit cap along the top, upright faces lit
// from the right or in shade side by side, level strata, talus at the foot, the haze over its base.
vec3 mesaFace(float x, float up, float h, vec3 lit, vec3 shade, vec3 cap, vec3 haze, float seed)
{
    float below = h - up;
    float tall = max(h, 1.0);
    float f = facet(vec2(x * 0.030 + seed, up * 0.011 + seed * 3.0));
    vec3 c = mix(shade, lit, smoothstep(0.47, 0.51, f));
    c *= mix(0.975, 1.015, step(0.5, fract(up / 23.0 + 0.4 * f)));
    c = mix(c, cap, smoothstep(4.0 + 3.0 * f, 1.5, below));
    float talus = smoothstep(0.40 * tall, 0.0, up) * smoothstep(0.3, 0.6, facet(vec2(x * 0.12 + seed, 2.0)) + 0.4 * (1.0 - up / tall));
    c = mix(c, mix(lit, cap, 0.3), talus * 0.5);
    return mix(c, haze, smoothstep(tall * 1.1, 0.0, up) * 0.85);
}

vec3 buttes(vec3 col, vec3 pix, float aa)
{
    float up = HORIZON_ROW - pix.y;
    // the farthest layer: hardly darker than the haze
    float h = skyline(pix, 1);
    if (up < h + aa)
        col = mix(col, mesaFace(pix.x, up, h, RGB(230, 166, 146), RGB(214, 158, 150), RGB(248, 182, 140), RGB(228, 190, 178), 3.0), smoothstep(aa, -aa, up - h));
    // the tall butte and its shoulders: mauve faces, orange where the sun catches them
    h = skyline(pix, 0);
    if (up < h + aa)
        col = mix(col, mesaFace(pix.x, up, h, RGB(212, 138, 122), RGB(180, 118, 118), RGB(246, 150, 112), RGB(210, 156, 146), 11.0), smoothstep(aa, -aa, up - h));
    // under the horizon (seen only where the ground gives out): the haze
    col = mix(col, HAZE_COLOR, smoothstep(aa, -aa, up));
    return col;
}

vec3 skyColor(vec3 rd, float px)
{
    vec3 pix = toPicture(rd);
    float aa = px / tan(radians(REF_FOV_DEG) * 0.5) * 362.5;      // the picture's pixels under one screen pixel
    vec3 col = skyGradient(pix);
    col = planet(col, rd, pix, px);
    if (BUTTES > 0.0) col = mix(col, buttes(col, pix, max(aa, 0.6)), BUTTES);
    return col;
}

// ---------------------------------------------------------------- the ground: road, tracks, dirt, stones
// p's place against the road's centre line: x = meters to the right of it (looking along it), y = meters along it.
vec2 roadCoord(vec2 p)
{
    float best = 1e9, acc = 0.0;
    vec2 res = vec2(1e3, 0.0);
    for (int i = 0; i < ROAD_N - 1; i++) {
        vec2 a = ROAD[i], ab = ROAD[i + 1] - a;
        float L = length(ab);
        float t = dot(p - a, ab) / (L * L);
        // the ends carry on straight
        float tc = clamp(t, i == 0 ? -40.0 : 0.0, i == ROAD_N - 2 ? 40.0 : 1.0);
        vec2 q = p - (a + ab * tc);
        float d = dot(q, q);
        if (d < best) { best = d; res = vec2(sqrt(d) * sign(ab.x * q.y - ab.y * q.x), acc + tc * L); }
        acc += L;
    }
    return res;
}

// One vehicle's pass along the road: a pair of ruts, its centre c meters off the line, wandering, there in stretches.
float trackPair(vec2 rc, float c, float gauge, float seed)
{
    float off = c + 0.45 * (vnoise(vec3(rc.y * 0.09, seed, 1.0)) - 0.5) + 0.12 * (vnoise(vec3(rc.y * 0.5, seed, 3.0)) - 0.5);
    float w = mix(0.07, 0.13, vnoise(vec3(rc.y * 0.3, seed, 9.0)));
    float there = smoothstep(0.20, 0.55, vnoise(vec3(rc.y * 0.05 + seed * 3.0, seed, 7.0)));
    return exp(-pow((abs(rc.x - off) - gauge) / w, 2.0)) * mix(0.45, 1.0, there);
}

// p: world position on the ground. Returns a colour factor around 1.
vec3 groundDetail(vec3 p, float dist)
{
    vec2 q = p.xz;
    vec2 rc = roadCoord(q);
    float n1 = vnoise(vec3(q * 0.11, 1.0)), n2 = vnoise(vec3(q * 0.37, 7.0)), n3 = vnoise(vec3(q * 1.3, 3.0));
    float edgeWobble = 0.9 * (n2 - 0.5) + 0.4 * (n3 - 0.5);
    float a = abs(rc.x) + edgeWobble;
    // blotchy dirt, broad and then finer
    float g = GROUND_GAIN + DIRT * (1.3 * (n1 - 0.5) + 0.9 * (n2 - 0.5) + 0.5 * (n3 - 0.5)) * 2.0;
    // streaks dragged along the road by the traffic
    float streak = vnoise(vec3(rc.x * 2.6, rc.y * 0.16, 11.0)) * vnoise(vec3(rc.x * 6.0, rc.y * 0.08, 17.0));
    float onRoad = smoothstep(ROAD_HALF * 1.9, ROAD_HALF * 0.9, a);
    g *= 1.0 - DIRT * 0.9 * smoothstep(0.20, 0.50, streak) * onRoad;
    // the worn, paler middle and the darker, churned edges
    float worn = smoothstep(ROAD_HALF, ROAD_HALF * 0.25, a);
    // broad darker patches along the road's edges, coming and going
    float n0 = vnoise(vec3(q * 0.045, 5.0));
    float edge = smoothstep(ROAD_HALF * 0.8, ROAD_HALF * 1.3, a) * smoothstep(ROAD_HALF * 3.4, ROAD_HALF * 1.6, a) * smoothstep(0.30, 0.62, n0 + 0.3 * n1);
    // the road itself is a browner, darker band than the open ground (WORN < 0 would pale it instead)
    g *= 1.0 - WORN * smoothstep(ROAD_HALF * 1.25, ROAD_HALF * 0.7, a) * (0.8 + 0.4 * n2) - EDGE * edge;
    // tyre tracks: two main passes and a fainter third, each a pair of soft ruts
    float t = trackPair(rc, -0.55, 0.72, 1.0) + 0.9 * trackPair(rc, 0.50, 0.68, 2.0) + 0.45 * trackPair(rc, 0.0, 0.95, 3.0);
    // where the wheels run the dirt is churned darker: two broad bands, the strip between them paler
    float bands = exp(-pow((abs(rc.x + 0.5 * (n1 - 0.5)) - 0.75) / 0.60, 2.0));
    g *= 1.0 - TRACKS * 0.30 * bands * (0.6 + 0.8 * n2);
    float fine = smoothstep(60.0, 25.0, dist);                                    // the fine marks go with distance
    float rut = TRACKS * clamp(t, 0.0, 1.2) * (0.6 + 0.6 * n3) * mix(0.5, 1.0, fine);
    g *= 1.0 - rut;
    // flecks
    float fleck = vnoise(vec3(q * 5.0, 23.0));
    g *= 1.0 - (0.06 * smoothstep(0.74, 0.88, fleck) - 0.035 * smoothstep(0.20, 0.08, fleck)) * fine;
    // small stones: a dark red pebble with a lit side and a short shadow away from the sun, a few per square meter
    // the pale patches lean to a sunny orange, the dark ones and the ruts to a red-brown
    float tone = clamp(0.5 + 1.6 * (n1 - 0.5) + 1.0 * (n2 - 0.5) - 0.45 * worn - 0.7 * edge, 0.0, 1.0);
    vec3 col = g * mix(vec3(1.0, 0.92, 0.84), vec3(1.0, 1.06, 0.98), tone) * (1.0 - vec3(0.0, 0.35, 0.45) * rut - vec3(0.0, 0.06, 0.08) * bands);
    g = dot(col, vec3(0.5, 0.4, 0.1));
    if (STONES > 0.0 && dist < 40.0) {
        float fade = smoothstep(40.0, 18.0, dist);
        for (int layer = 0; layer < 2; layer++) {
            float cell = layer == 0 ? 0.55 : 1.7;
            vec2 id = floor(q / cell);
            vec3 h = hash33(vec3(id, 5.0 + float(layer)));
            if (h.z > (layer == 0 ? 0.30 : 0.45)) continue;
            float r = (layer == 0 ? mix(0.018, 0.045, h.z / 0.30) : mix(0.05, 0.11, h.z / 0.45));
            vec2 c = (id + 0.2 + 0.6 * h.xy) * cell;
            vec2 d = q - c;
            float stone = smoothstep(r, r * 0.7, length(d));
            vec2 ds = d - SUN_XZ * r * SHADOW_LENGTH * 0.9;
            float along = dot(ds, SUN_XZ), across = dot(ds, vec2(-SUN_XZ.y, SUN_XZ.x));
            float shadow = smoothstep(1.0, 0.6, length(vec2(along / (r * (0.6 + SHADOW_LENGTH)), across / r)));
            float litSide = smoothstep(-0.3, 0.8, dot(normalize(d + 1e-5), -SUN_XZ));
            vec3 stoneCol = mix(vec3(0.62, 0.50, 0.52), vec3(1.10, 0.92, 0.84), litSide);
            col = mix(col, col * (1.0 - 0.38 * shadow), STONES / 0.30 * fade * (1.0 - stone));
            col = mix(col, vec3(g) * stoneCol, stone * fade * min(STONES / 0.30, 1.0));
        }
    }
    return col;
}

// ---------------------------------------------------------------- the doorway's room
// What is seen through the door: a box of a room behind the card, found by following the view ray in from the point
// on the card (p: right, up on the card in meters; r: the ray in the door's own axes, z out of the door). Dark walls,
// shelves of green-lit screens on the back and side walls, a few dark things standing on the floor, green air.
vec3 doorScreens(vec2 q, float seed, float px)
{
    vec2 cell = vec2(0.46, 0.40);
    vec2 id = floor(q / cell), f = fract(q / cell);
    vec3 h = hash33(vec3(id, seed));
    vec3 c = vec3(0.34, 0.46, 0.10) * mix(0.8, 1.0, h.y);                           // the wall between, lit green
    c = mix(c, vec3(0.10, 0.10, 0.03), step(0.92, f.y));                         // shelf boards
    vec2 lo = vec2(0.12, 0.14) + 0.10 * h.xy, hi = vec2(0.88, 0.86) - 0.10 * h.yz;
    float box = step(lo.x, f.x) * step(f.x, hi.x) * step(lo.y, f.y) * step(f.y, hi.y);
    if (h.x < 0.58) {
        // a lit screen: a bright frame, a dimmer face with a glyph of bars on it
        vec2 g = (f - lo) / (hi - lo);
        float frame = 1.0 - step(0.12, g.x) * step(g.x, 0.88) * step(0.14, g.y) * step(g.y, 0.86);
        float bars = step(0.5, fract(g.y * (2.0 + floor(h.z * 3.0)) + h.y)) * step(0.25, g.x) * step(g.x, 0.25 + 0.5 * h.y + 0.2);
        vec3 lit = mix(vec3(0.07, 0.20, 0.05), vec3(0.70, 1.0, 0.34), max(frame, bars));
        c = mix(c, lit * mix(0.75, 1.0, h.z), box);
    } else if (h.x < 0.80) {
        c = mix(c, mix(vec3(0.26, 0.09, 0.04), vec3(0.50, 0.36, 0.06), h.z), box * step(f.y, 0.62));   // jars and boxes on the shelf
    }
    return c;
}
vec3 doorRoom(vec2 p, vec3 r)
{
    const float W = 1.5, DEPTH = 2.6;
    float floorY = -DOOR_HALF.y, ceilY = DOOR_HALF.y + 0.35;
    vec3 p0 = vec3(p, 0.0);
    float tx = ((r.x > 0.0 ? W : -W) - p0.x) / (abs(r.x) > 1e-4 ? r.x : 1e-4);
    float ty = ((r.y > 0.0 ? ceilY : floorY) - p0.y) / (abs(r.y) > 1e-4 ? r.y : 1e-4);
    float tz = -DEPTH / min(r.z, -1e-3);
    float t = min(tx, min(ty, tz));
    vec3 hit = p0 + r * t;
    vec3 c;
    if (t == tz) c = doorScreens(hit.xy + vec2(0.13, DOOR_HALF.y), 3.0, 0.0);
    else if (t == tx) c = doorScreens(vec2(hit.z * 0.9 + 0.2, hit.y + DOOR_HALF.y), r.x > 0.0 ? 7.0 : 11.0, 0.0) * 0.8;
    else if (r.y > 0.0) c = vec3(0.10, 0.16, 0.04) + vec3(0.40, 0.70, 0.16) * step(0.75, fract(hit.z * 1.1));     // ceiling strips
    else {
        // the floor: dark, with the screens' green lying on it and a warm yellow-green by the threshold
        c = vec3(0.16, 0.13, 0.04) + vec3(0.14, 0.26, 0.05) * exp(-abs(hit.z + DEPTH) * 1.2);
        c += vec3(0.80, 0.50, 0.06) * exp(hit.z * 1.3) * (0.7 + 0.3 * step(0.5, fract(hit.x * 1.4 + 0.2)));
    }
    // things standing in the room between the door and the shelves: a counter's end and a stool, dark red-brown
    float tc = -1.25 / min(r.z, -1e-3);
    vec3 hc = p0 + r * tc;
    if (tc < t) {
        float counter = step(hc.x, 0.02) * step(hc.y, floorY + 1.0);
        float stool = step(abs(hc.x - 0.44), 0.19) * step(hc.y, floorY + 0.70) * step(floorY + 0.56, hc.y) + step(abs(hc.x - 0.44), 0.08) * step(hc.y, floorY + 0.56);
        vec3 thing = mix(vec3(0.17, 0.045, 0.025), vec3(0.42, 0.13, 0.04), step(floorY + 0.90, hc.y) * counter + step(floorY + 0.56, hc.y) * stool);
        thing += vec3(0.02, 0.05, 0.01);                                                // green light on them
        if (counter + stool > 0.0) { c = thing; t = tc; }
    }
    // green air: the further in, the more the light of the screens fills it
    c = mix(c, vec3(0.30, 0.55, 0.12), 1.0 - exp(-0.05 * t));
    // the door's own frame shades the opening's rim
    vec2 e = DOOR_HALF - abs(p);
    return c * mix(0.35, 1.0, smoothstep(0.0, 0.07, min(e.x, e.y)));
}

// ---------------------------------------------------------------- camera
vec3 quatRotate(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord / iResolution.xy;
    vec3 scene = texture(iChannel0, uv).rgb;
    float depth = texture(iChannel1, uv).r;

    float tanHalf = tan(radians(sg_camera.params.x) * 0.5);
    float far = sg_camera.params.z;
    vec2 ndc = uv * 2.0 - 1.0 - vec2(sg_camera.chartUp.w, sg_camera.chartForward.w);   // lens shift (scene.json camera "shift")
    vec3 rc = vec3(ndc.x * tanHalf * iResolution.x / iResolution.y, ndc.y * tanHalf, -1.0);
    float rayLen = length(rc);
    vec3 rd = quatRotate(sg_camera.rotation, rc / rayLen);
    vec3 ro = sg_camera.position.xyz;
    float px = 2.0 * tanHalf / iResolution.y;        // one pixel, in radians

    float skyDepth = (far > 0.0 ? far : 1e6) * 0.999;
    bool isSky = depth <= 0.0 || depth >= skyDepth;
    float dist = isSky ? 1e9 : depth * rayLen;
    vec3 pix = toPicture(rd);

    vec3 col;
    if (isSky) {
        col = skyColor(rd, px);
    } else {
        col = scene;
        vec3 world = ro + rd * dist;
        // the ground itself: level with the street
        float onGround = smoothstep(0.10, 0.03, abs(world.y - GROUND_Y)) * smoothstep(110.0, 70.0, dist);
        if (onGround > 0.0) {
            // red-orange dirt only (not the paving, not a prop's foot): where it is in shade, cool it
            float dirt = smoothstep(0.30, 0.55, (scene.r - scene.b) / max(scene.r, 1e-3));
            col *= mix(vec3(1.0), GROUND_SHADE, onGround * dirt * smoothstep(GROUND_SHADE_AT.x, GROUND_SHADE_AT.y, scene.r));
            col *= mix(vec3(1.0), groundDetail(world, dist), onGround);
        }

        col = min(pow(col, GRADE_GAMMA) * GRADE_GAIN, vec3(1.0));
        col += (col * col * (3.0 - 2.0 * col) - col) * GRADE_CONTRAST;
        col = clamp(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, GRADE_SATURATION), 0.0, 1.0);
        col = 1.0 - (1.0 - col) * (1.0 - GRADE_LIFT);
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float mid = smoothstep(0.12, 0.45, lum);     // pale things from the mid tones up: the sun on white is peach here
        float mx = max(col.r, max(col.g, col.b)), mn = min(col.r, min(col.g, col.b));
        // (not for things that are purple, blue or green of themselves: the sign's creature, its board, the awnings)
        float warmish = smoothstep(1.10, 1.0, max(col.g, col.b) / max(col.r, 1e-3));
        warmish = max(warmish, smoothstep(0.32, 0.16, (mx - mn) / max(mx, 1e-3)));   // near-neutral things take it whatever their tint
        col *= mix(vec3(1.0), GRADE_WARM, mid * warmish * smoothstep(0.30, 0.75, 1.0 - (mx - mn) / max(mx, 1e-3)));

        // the ground's bounce: pale things in shade are a warm brown in the picture, not the sky's grey. On faces that
        // are not turned up (the normal from the depth's own slope), the more the paler and the darker they are
        {
            vec3 n = normalize(cross(dFdx(world), dFdy(world)));
            if (dot(n, rd) > 0.0) n = -n;
            float upright = smoothstep(0.85, 0.45, abs(n.y)) * smoothstep(90.0, 50.0, dist);
            float pale = smoothstep(0.20, 0.65, 1.0 - (mx - mn) / max(mx, 1e-3));
            float shade = smoothstep(0.80, 0.30, lum);
            col *= mix(vec3(1.0), BOUNCE, upright * pale * shade * warmish);
            col += BOUNCE_FILL * upright * smoothstep(0.40, 0.10, lum);
            // form: the cliffs are flat walls towards the sun where the picture's are faceted and layered. On red
            // rock faces beyond FORM_FROM meters, fixed to the world: facets a deeper maroon, level strata
            float red = smoothstep(0.30, 0.45, (mx - mn) / max(mx, 1e-3)) * smoothstep(1.22, 1.45, col.r / max(col.g, 1e-3)) * smoothstep(0.30, 0.48, lum);   // sunlit red rock
            float rock = red * smoothstep(0.90, 0.55, abs(n.y)) * smoothstep(FORM_FROM - 4.0, FORM_FROM + 3.0, dist) * smoothstep(260.0, 180.0, dist);
            if (rock > 0.0) {
                vec2 w = vec2(abs(n.x) > abs(n.z) ? world.z : world.x, world.y);
                float f1 = facet(w * vec2(0.085, 0.050) + 3.0), f2 = facet(w * vec2(0.23, 0.14) + 11.0);
                float dark = smoothstep(0.53, 0.47, f1) * 0.85 + smoothstep(0.46, 0.40, f2) * 0.50;
                float strata = step(0.62, fract(w.y / 3.1 + 0.5 * f1));
                col *= mix(vec3(1.0), FORM, rock * min(dark + 0.22 * strata, 1.0));
                col *= 1.0 + 0.07 * rock * smoothstep(0.56, 0.66, f1);                    // and the faces that catch it, a touch brighter
            }
            lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
            lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        }

        // distance haze: far cliffs go paler and pinker; nothing near is touched
        float f = min(1.0 - exp(-HAZE_DENSITY * max(dist - HAZE_START, 0.0)), HAZE_MAX);
        vec3 hazeCol = HAZE_COLOR * (1.0 + HAZE_SHADE * (lum - 0.45));
        col = mix(col, hazeCol, f);

        // light wrap: the bright sky bleeds a little over the silhouettes in front of it
        float open = 0.0;
        for (int i = 0; i < 12; i++) {
            float a = float(i) * 2.399963;
            float r = (0.004 + 0.016 * sqrt((float(i) + 0.5) / 12.0)) * iResolution.y;
            float d = texture(iChannel1, (fragCoord + r * vec2(cos(a), sin(a))) / iResolution.xy).r;
            open += (d <= 0.0 || d >= skyDepth) ? 1.0 : 0.0;
        }
        vec3 glow = skyGradient(pix) * (open / 12.0) * WRAP;
        col = 1.0 - (1.0 - col) * (1.0 - glow * 0.5);
    }

    // neon: a tight halo round whatever in the scene is bright, saturated green (the sign's glyphs, the crates' lamps)
    if (NEON > 0.0) {
        float halo = 0.0;
        for (int i = 0; i < 12; i++) {
            float a = float(i) * 2.399963;
            float r = NEON_REACH * iResolution.y * sqrt((float(i) + 0.5) / 12.0);
            vec3 q = texture(iChannel0, (fragCoord + r * vec2(cos(a), sin(a))) / iResolution.xy).rgb;
            halo += smoothstep(0.80, 0.95, q.g) * smoothstep(0.25, 0.50, q.g - q.b) * smoothstep(-0.02, 0.06, q.g - q.r);
        }
        halo /= 12.0;
        float self = smoothstep(0.80, 0.95, scene.g) * smoothstep(0.25, 0.50, scene.g - scene.b) * smoothstep(-0.02, 0.06, scene.g - scene.r);
        col += vec3(0.20, 0.85, 0.08) * NEON * halo * (1.0 - self) * (1.0 - col);
    }

    // the lights' glow in the air: soft discs at world positions, hidden by anything in front of them
    for (int i = 0; i < GLOW_N; i++) {
        vec3 to = GLOW_POS[i] - ro;
        float t = dot(to, rd);
        if (t <= 0.0) continue;
        float miss = length(to - rd * t) / GLOW_SIZE[i];
        float seen = smoothstep(t - GLOW_SIZE[i], t - 0.3 * GLOW_SIZE[i], dist);
        col += GLOW_COLOR[i] * exp(-miss * miss * 2.5) * seen * (1.0 - col);
    }

    // the doorway: the room painted into the layout's card (pixels whose surface lies on the card), over the glows
    if (DOOR_ROOM > 0.0 && !isSky) {
        vec3 dUp = normalize(cross(DOOR_NORMAL, DOOR_RIGHT));
        vec3 dl = ro + rd * dist - DOOR_POS;
        vec3 dq = vec3(dot(dl, DOOR_RIGHT), dot(dl, dUp), dot(dl, DOOR_NORMAL));
        vec3 dr = vec3(dot(rd, DOOR_RIGHT), dot(rd, dUp), dot(rd, DOOR_NORMAL));
        if (dr.z < -0.02 && abs(dq.z) < 0.14 && abs(dq.x) < DOOR_HALF.x + 0.04 && abs(dq.y) < DOOR_HALF.y + 0.04)
            col = mix(col, doorRoom(dq.xy - dr.xy * (dq.z / dr.z), dr), DOOR_ROOM);
    }

    // vignette
    vec2 vn = uv * 2.0 - 1.0;
    float vg = vn.x * vn.x + 0.6 * vn.y * vn.y;
    // (the picture's bare sky has none: measured; its corners are dark where rock and cliff stand in them)
    if (!isSky) col = mix(col, VIGNETTE_COLOR, min(VIGNETTE * vg * vg, 1.0));

    col += (hash33(vec3(fragCoord, 1.0)).x - 0.5) / 255.0;
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
