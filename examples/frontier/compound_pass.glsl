// Frontier Compound: everything that is not geometry. The far desert, its mesas, the sky and its clouds (a backdrop
// painted where the scene is sky or far away), tyre tracks and dirt variation on the ground, the grade and a gentle
// vignette, composited over the scene by depth.
//
// iChannel0 = scene colour (display-ready: exposed, ACES tonemapped, sRGB encoded)
// iChannel1 = scene depth (view-space z in meters; the camera's far distance where there is only sky)
//
// The reference is drawn from high up, looking down: with a real camera matched to the yard no horizon is in the frame.
// The picture has one all the same (a band of far mesas and sky across the top), so it is painted here as a backdrop:
// a far wall across -Z, addressed by the view ray (so it turns with the camera like a sky), whose horizon sits at
// HORIZON degrees. See out/compound/LOOK.md.

// ================================================================ knobs
const float SKY_YAW_DEG   = 0.0;     // turns the backdrop about +Y (0: the view looks down -Z, square to the yard)
const float BACKDROP_LIFT = 0.0;     // rows of the picture: raises (+) the whole backdrop in the frame
const float REF_FOV_DEG   = 27.0;    // the camera the layout matched to the picture: the backdrop's pixels are laid out
const vec2  REF_SHIFT     = vec2(0.0342, 1.5517);   // for it (scene camera "fov" and "shift")
const float HORIZON_ROW   = 78.0;    // the row of the picture the painted horizon sits on
// The yard's ground ends at a rim: beyond it the far desert of the backdrop shows (the compound stands on a table of
// land). The rim is a line across the view RIM_BACK meters behind the yard's middle (exactly where the painted horizon
// falls at the start view, so the ground meets it), and a circle RIM_RADIUS round the middle everywhere else. Over
// the FAR_FADE meters before the rim the real ground pales to FAR_FLOOR: the picture's aerial perspective, fixed to
// the ground, so rocks standing out there stay on it wherever the camera goes.
const float RIM_BACK      = 68.4;    // meters behind GROUND_CENTER (z = -131.4: where row 78 meets the ground from the start view)
const float RIM_RADIUS    = 200.0;
const float FAR_FADE      = 32.7;
const vec3  FAR_FLOOR     = vec3(0.80, 0.585, 0.575);   // the pale pink of the desert floor under the horizon
const float BACKDROP_START = 420.0;  // meters from the camera: standing geometry further than this is the backdrop's
const float BACKDROP_BLEND = 80.0;
const float BRICKS        = 0.11;    // how dark the walls' brick joints are (0: none)
const vec2  BRICK_SIZE    = vec2(0.95, 0.42);   // a brick's length and height, meters

const vec3  GROUND_CENTER = vec3(-1.78, 0.0, -62.96);   // the middle of the yard on the ground (tyre tracks circle it)
const float TRACK_RADIUS  = 9.0;     // meters: the worn ring around the landing pad
const float TRACKS        = 0.21;    // how dark the tyre tracks are (0: none)
const float DIRT          = 0.085;    // strength of the dirt's light and dark patches (0: none)
const float WORN          = 0.09;    // how much paler the worn ground round the pad and through the gate is
const float RIM           = 0.20;    // how much darker the dirt is along the walls
const vec2  YARD_OFFSET   = vec2(1.78, 0.66);     // the yard's middle relative to GROUND_CENTER (x, z), meters
const vec2  YARD_HALF     = vec2(23.9, 20.6);   // half its width and depth between the walls' feet
const float GATE_X        = -3.81;   // the front gate's middle, x from the yard's middle
const vec2  BACK_GATES    = vec2(-8.0, 15.5);   // the two back gates, x from the yard's middle

const vec3  GRADE_GAMMA   = vec3(1.0, 1.0, 1.0);
const vec3  GRADE_GAIN    = vec3(1.0, 1.0, 1.0);
const float GRADE_CONTRAST = 0.10;
const float GRADE_SATURATION = 1.12;
const vec3  GRADE_WARM    = vec3(1.10, 1.02, 0.92);
const vec3  GRADE_LIFT    = vec3(0.020, 0.012, 0.014);
const float VIGNETTE      = 0.10;
const vec3  VIGNETTE_COLOR = vec3(0.28, 0.10, 0.10);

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


// ---------------------------------------------------------------- the backdrop
// Painted in the picture's own pixels (1288 x 725, x right, y DOWN): a view ray is turned into the pixel it would land
// on for the camera the layout matched (REF_FOV_DEG, REF_SHIFT: constants, not the live camera, so the band stays put
// in the world when the camera moves). Skylines read straight off the reference: (x, row of the top edge).
const int MESA_N = 33;       // the far mesas along the horizon
const vec2 MESA[MESA_N] = vec2[](vec2(-60.0, 76.0), vec2(250.0, 75.0), vec2(330.0, 62.0), vec2(365.0, 58.0), vec2(372.0, 42.0), vec2(382.0, 58.0), vec2(400.0, 50.0), vec2(408.0, 24.0), vec2(470.0, 22.0), vec2(540.0, 26.0), vec2(548.0, 48.0), vec2(575.0, 52.0), vec2(600.0, 62.0), vec2(640.0, 66.0), vec2(690.0, 78.0), vec2(770.0, 78.0), vec2(800.0, 72.0), vec2(870.0, 70.0), vec2(900.0, 60.0), vec2(915.0, 66.0), vec2(940.0, 72.0), vec2(955.0, 50.0), vec2(1000.0, 44.0), vec2(1060.0, 46.0), vec2(1068.0, 70.0), vec2(1082.0, 72.0), vec2(1086.0, 56.0), vec2(1092.0, 72.0), vec2(1140.0, 72.0), vec2(1148.0, 48.0), vec2(1158.0, 70.0), vec2(1200.0, 74.0), vec2(1350.0, 76.0));
const int MASS_N = 16;       // the big near mesas at the far left and the far right of the band
const vec2 MASS[MASS_N] = vec2[](vec2(-200.0, -60.0), vec2(0.0, -20.0), vec2(60.0, -5.0), vec2(150.0, 5.0), vec2(215.0, 22.0), vec2(250.0, 40.0), vec2(262.0, 62.0), vec2(300.0, 70.0), vec2(335.0, 81.0), vec2(1140.0, 81.0), vec2(1165.0, 70.0), vec2(1185.0, 40.0), vec2(1210.0, 22.0), vec2(1245.0, 5.0), vec2(1288.0, -8.0), vec2(1500.0, -60.0));

float skyline(float x, int which)          // rows above the horizon
{
    float y = HORIZON_ROW + 3.0;
    if (which == 0) {
        for (int i = 0; i < MESA_N - 1; i++)
            if (x >= MESA[i].x && x <= MESA[i + 1].x) y = mix(MESA[i].y, MESA[i + 1].y, (x - MESA[i].x) / (MESA[i + 1].x - MESA[i].x));
    } else {
        if (x <= MASS[0].x) return HORIZON_ROW - MASS[0].y + (MASS[0].x - x) * 0.25;
        if (x >= MASS[MASS_N - 1].x) return HORIZON_ROW - MASS[MASS_N - 1].y + (x - MASS[MASS_N - 1].x) * 0.25;
        for (int i = 0; i < MASS_N - 1; i++)
            if (x >= MASS[i].x && x <= MASS[i + 1].x) y = mix(MASS[i].y, MASS[i + 1].y, (x - MASS[i].x) / (MASS[i + 1].x - MASS[i].x));
    }
    return HORIZON_ROW - y;
}

// flat-bottomed low-poly clouds: x from, x to, rows above the horizon of the base, height in rows
const int CLOUD_N = 5;
const vec4 CLOUD[CLOUD_N] = vec4[](vec4(556.0, 724.0, 32.0, 22.0), vec4(946.0, 1074.0, 39.0, 15.0), vec4(856.0, 908.0, 43.0, 8.0),
                                   vec4(1102.0, 1178.0, 47.0, 8.0), vec4(150.0, 235.0, 42.0, 9.0));
float lumps(float x, float seed)
{
    float i = floor(x), f = fract(x);
    return mix(hash11(i + seed), hash11(i + 1.0 + seed), f);
}

// A mesa's face at x, up rows above the horizon, under its skyline h: a sunlit cap along the top, upright lit and
// shaded cliff faces side by side, level strata, talus slopes at the foot, the horizon's haze over its base.
vec3 mesaFace(float x, float up, float h, vec3 lit, vec3 shade, vec3 cap, float haze, float seed)
{
    float below = h - up;
    float tall = max(h, 1.0);
    float f = facet(vec2(x * 0.055 + up * 0.012 + seed, seed * 3.0 + up * 0.004));            // upright faces, leaning a little
    vec3 c = mix(shade, lit, smoothstep(0.42, 0.46, f));
    c *= mix(0.955, 1.02, step(0.5, fract(up / 11.0 + 0.35 * f)));                           // strata
    c = mix(c, cap, smoothstep(3.0 + 2.0 * f, 1.0, below));                                  // the sunlit top edge
    float talus = smoothstep(0.45 * tall, 0.0, up) * smoothstep(0.3, 0.6, facet(vec2(x * 0.17 + seed, 2.0)) + 0.4 * (1.0 - up / tall));
    c = mix(c, mix(lit, cap, 0.35), talus * 0.55);
    return mix(c, RGB(206, 158, 158), haze * smoothstep(tall, 0.0, up));
}

// x, y: the picture's pixel; aa: how many of its pixels one screen pixel covers
vec3 backdrop(float x, float y, float aa)
{
    float up = HORIZON_ROW - y;                            // rows above the painted horizon
    // sky: a soft teal, paler at the horizon, with a band of pale haze right on it
    vec3 col = mix(RGB(186, 219, 208), RGB(143, 203, 204), smoothstep(0.0, 76.0, up));
    col = mix(col, RGB(96, 172, 192), smoothstep(84.0, 430.0, up));
    col = mix(col, RGB(214, 214, 205), 0.55 * smoothstep(16.0, 0.0, up));
    for (int i = 0; i < CLOUD_N; i++) {
        vec4 c = CLOUD[i];
        float w = (x - c.x) / (c.y - c.x);
        if (w <= 0.0 || w >= 1.0) continue;
        float taper = clamp(min(w, 1.0 - w) * 4.0, 0.0, 1.0);
        float top = c.z + c.w * taper * (0.35 + 0.65 * lumps(x * 0.095, float(i) * 9.0));
        float m = smoothstep(-aa, aa, up - c.z) * smoothstep(aa, -aa, up - top);
        vec3 cc = mix(RGB(206, 208, 200), RGB(230, 219, 206), smoothstep(0.15, 0.6, (up - c.z) / max(top - c.z, 1e-3)));
        col = mix(col, cc, m);
    }
    // the farthest range: low and pale, almost the haze's colour
    float h0 = 5.0 + 8.0 * lumps(x * 0.013 + 7.0, 11.0) * step(0.3, lumps(x * 0.006, 5.0));
    col = mix(col, mix(RGB(176, 160, 176), RGB(206, 170, 170), smoothstep(h0, 0.0, up)), smoothstep(aa, -aa, up - h0));
    // the far mesas
    float h = skyline(x, 0);
    if (up < h + aa)
        col = mix(col, mesaFace(x, up, h, RGB(205, 132, 128), RGB(146, 108, 126), RGB(232, 168, 140), 0.75, 5.0), smoothstep(aa, -aa, up - h));
    // a nearer, redder row of low buttes and dunes in front of them
    float h2 = -3.0 + 0.50 * max(skyline(x * 1.25 - 170.0, 0), 0.0) * step(0.35, lumps(x * 0.012, 3.0)) + 4.0 * lumps(x * 0.025 + 3.0, 17.0);
    if (up < h2 + aa)
        col = mix(col, mesaFace(x, up, h2, RGB(214, 128, 110), RGB(160, 96, 100), RGB(236, 160, 124), 0.5, 21.0), smoothstep(aa, -aa, up - h2));
    // the big near masses at the sides: deep red faces, bright orange tops
    float h3 = min(skyline(x, 1), 150.0 + 40.0 * lumps(x * 0.004, 29.0));   // (turned away from the start view they stay mesas, not walls)
    if (up < h3 + aa)
        col = mix(col, mesaFace(x * 0.55, up, h3, RGB(212, 84, 60), RGB(146, 50, 46), RGB(240, 136, 92), 0.10, 43.0), smoothstep(aa, -aa, up - h3));
    // below the horizon: the far desert, seen only past the rim of the yard's ground. Its top is FAR_FLOOR, the
    // colour the real ground has been brought to at the rim, so the two meet without a seam
    if (up < aa) {
        float d = -up;
        vec3 c = mix(RGB(206, 158, 158), FAR_FLOOR, smoothstep(0.0, 9.0, d));
        c = mix(c, RGB(226, 140, 116), smoothstep(30.0, 110.0, d));
        c *= 1.0 + 0.04 * (facet(vec2(x * 0.05, d * 0.28)) - 0.5);
        col = mix(col, c, smoothstep(aa, -aa, up));
    }
    return col;
}

// The backdrop along a world direction. The wall faces the start view; past 37 degrees to either side it bends round
// the viewer, so the band is there whichever way the camera turns.
vec3 backdropAlong(vec3 rd, float px)
{
    float yaw = radians(SKY_YAW_DEG);
    rd.xz = mat2(cos(yaw), -sin(yaw), sin(yaw), cos(yaw)) * rd.xz;
    float l = max(length(rd.xz), 1e-5);
    float c = -rd.z / l - 0.8;
    float z = l * (0.8 + 0.5 * (c + sqrt(c * c + 0.002)));
    float t = tan(radians(REF_FOV_DEG) * 0.5);
    // sideways: the slope across the wall, held at 75 degrees of azimuth (past that the big side masses carry on round)
    float sx = tan(clamp(atan(rd.x, -rd.z), -1.31, 1.31));
    float x = 644.0 + 362.5 * (sx / t + REF_SHIFT.x);
    float y = 362.5 - 362.5 * (rd.y / z / t + REF_SHIFT.y) - BACKDROP_LIFT;
    return backdrop(x, y, px / t * 362.5);
}

// ---------------------------------------------------------------- the ground: dirt and tyre tracks
// A pair of ruts across a path, d meters from its centre line, w the ruts' own width.
float ruts(float d, float w) { return exp(-pow((abs(d) - 0.85) / w, 2.0)); }

// One worn arc of tyre tracks round a centre: wobbly, broken into stretches, its width and strength changing along it.
float trackArc(vec2 c, vec2 centre, float radius, float seed)
{
    vec2 q = c - centre;
    float ang = atan(q.y, q.x);
    float along = ang * radius;                                             // meters along the arc
    float r = length(q * vec2(1.0, 1.18)) - radius;
    r += 1.5 * (vnoise(vec3(along * 0.11, seed, 1.0)) - 0.5) + 0.5 * (vnoise(vec3(along * 0.4, seed, 4.0)) - 0.5);
    float there = smoothstep(0.46, 0.62, vnoise(vec3(along * 0.085 + seed * 3.0, seed, 7.0)));   // only stretches of it
    float w = mix(0.16, 0.34, vnoise(vec3(along * 0.2, seed, 9.0)));
    return ruts(r, w) * there * mix(0.5, 1.0, vnoise(vec3(along * 0.3, seed, 12.0)));
}

// A lane of tracks along z that drifts sideways: from x0 at z0 to x1 at z1 (yard coordinates), wandering a little.
float trackLane(vec2 c, float z0, float z1, float x0, float x1, float seed)
{
    float t = clamp((c.y - z0) / (z1 - z0), 0.0, 1.0);
    float x = mix(x0, x1, t * t * (3.0 - 2.0 * t)) + 1.1 * (vnoise(vec3(c.y * 0.13, seed, 2.0)) - 0.5);
    float inside = step(min(z0, z1), c.y) * step(c.y, max(z0, z1));
    float there = smoothstep(0.30, 0.50, vnoise(vec3(c.y * 0.12 + seed, seed, 5.0)));
    return ruts(c.x - x, mix(0.16, 0.30, vnoise(vec3(c.y * 0.25, seed, 8.0)))) * inside * mix(0.45, 1.0, there);
}

// p: world position on the ground. Returns a brightness factor around 1: blotchy dirt, streaks that follow the
// traffic round the pad, speckle, paler worn dust round the pad and at the gates, a darker band along the foot of the
// walls (inside and out), and broken tyre tracks: arcs round the pad, lanes through the gates.
float groundDetail(vec3 p)
{
    vec2 q = p.xz;
    vec2 c = q - GROUND_CENTER.xz;                       // from the pad
    vec2 y = c - YARD_OFFSET;                            // from the yard's middle
    float r = length(c * vec2(1.0, 1.18));
    float ang = atan(c.y, c.x);
    // blotches, broad and then finer
    float n1 = vnoise(vec3(q * 0.075, 1.0)), n2 = vnoise(vec3(q * 0.21, 7.0)), n3 = vnoise(vec3(q * 0.7, 3.0));
    float g = 1.0 + DIRT * (1.3 * (n1 - 0.5) + 0.9 * (n2 - 0.5) + 0.5 * (n3 - 0.5)) * 2.0;
    // streaks dragged round the pad by the traffic
    float streak = vnoise(vec3(ang * 5.0 + n1 * 2.0, r * 0.55, 11.0)) * vnoise(vec3(ang * 13.0, r * 0.22, 17.0));
    g *= 1.0 - DIRT * 1.6 * smoothstep(0.22, 0.55, streak);
    // speckle: small dark flecks and a few pale ones
    float fleck = vnoise(vec3(q * 3.3, 23.0));
    g *= 1.0 - 0.07 * smoothstep(0.72, 0.86, fleck) + 0.04 * smoothstep(0.20, 0.08, fleck);
    // worn, paler dust: an uneven apron round the pad, and fans at the front gate and the two back gates
    float worn = smoothstep(TRACK_RADIUS * 1.25, TRACK_RADIUS * 0.55, r + 3.0 * (n2 - 0.5));
    vec2 fg = (y - vec2(GATE_X, YARD_HALF.y)) * vec2(0.22, 0.16);
    worn = max(worn, exp(-dot(fg, fg)));
    worn = max(worn, 0.8 * exp(-dot((y - vec2(BACK_GATES.x, -YARD_HALF.y)) * vec2(0.24, 0.17), (y - vec2(BACK_GATES.x, -YARD_HALF.y)) * vec2(0.24, 0.17))));
    worn = max(worn, 0.8 * exp(-dot((y - vec2(BACK_GATES.y, -YARD_HALF.y)) * vec2(0.24, 0.17), (y - vec2(BACK_GATES.y, -YARD_HALF.y)) * vec2(0.24, 0.17))));
    g *= 1.0 + WORN * worn * (0.55 + 0.9 * n3);
    // a darker band where the dirt meets the walls, on both sides of them
    vec2 e = abs(abs(y) - YARD_HALF);
    float onLine = step(abs(y.x), YARD_HALF.x + 2.5) * step(abs(y.y), YARD_HALF.y + 2.5);
    float rim = onLine * exp(-min(e.x, e.y) / (1.1 + 0.8 * n2));
    g *= 1.0 - RIM * rim;
    // tyre tracks
    float t = trackArc(c, vec2(0.6, -0.4), TRACK_RADIUS, 1.0) + trackArc(c, vec2(-1.8, 1.2), TRACK_RADIUS * 1.42, 2.0)
            + 0.8 * trackArc(c, vec2(1.5, 2.0), TRACK_RADIUS * 1.85, 3.0);
    t *= step(abs(y.x), YARD_HALF.x - 1.0) * step(abs(y.y), YARD_HALF.y - 1.0);
    float gx = GATE_X;
    t += trackLane(y, YARD_HALF.y + 14.0, 7.0, gx + 1.0, gx - 3.5, 4.0);                              // in through the front gate, bending left of the pad
    t += 0.8 * trackLane(y, YARD_HALF.y + 14.0, 9.0, gx - 0.6, gx + 6.5, 5.0);                        // and another bending right
    t += 0.8 * trackLane(y, -8.0, -YARD_HALF.y - 12.0, BACK_GATES.x + 4.0, BACK_GATES.x, 6.0);        // out through the back gates
    t += 0.7 * trackLane(y, -7.0, -YARD_HALF.y - 12.0, BACK_GATES.y - 5.0, BACK_GATES.y, 7.0);
    return g * (1.0 - TRACKS * clamp(t, 0.0, 1.0) * (0.6 + 0.6 * n3));
}

// ---------------------------------------------------------------- the walls' bricks
// Faint joints on the yard's walls, fixed to the world: level courses and staggered upright joints. A pixel takes
// them when it is on an upright face (the normal from the depth's own slope), pale like the plaster, and stands
// within reach of the yard's edge (YARD_OFFSET / YARD_HALF). Returns a brightness factor.
float wallBricks(vec3 p, vec3 col)
{
    if (BRICKS <= 0.0) return 1.0;
    vec2 c = p.xz - GROUND_CENTER.xz - YARD_OFFSET;
    vec2 e = abs(abs(c) - YARD_HALF);
    float nearWall = smoothstep(2.6, 1.6, min(e.x, e.y)) * step(0.06, p.y - GROUND_CENTER.y) * step(p.y - GROUND_CENTER.y, 4.0);
    if (nearWall <= 0.0) return 1.0;
    vec3 n = normalize(cross(dFdx(p), dFdy(p)));
    float upright = smoothstep(0.55, 0.25, abs(n.y));
    float mx = max(col.r, max(col.g, col.b)), mn = min(col.r, min(col.g, col.b));
    float plaster = smoothstep(0.45, 0.25, (mx - mn) / max(mx, 1e-3)) * smoothstep(0.25, 0.45, mx);
    float along = abs(n.x) > abs(n.z) ? p.z : p.x;          // the direction the face runs in
    float course = (p.y - GROUND_CENTER.y) / BRICK_SIZE.y;
    float row = floor(course);
    float fy = abs(fract(course) - 0.5) * 2.0;               // 1 on a course line
    float fx = abs(fract(along / BRICK_SIZE.x + 0.5 * mod(row, 2.0)) - 0.5) * 2.0;
    float cellx = floor(along / BRICK_SIZE.x + 0.5 * mod(row, 2.0));
    float h1 = hash11(row * 7.0 + cellx * 3.0), h2 = hash11(row * 13.0 + cellx * 5.0 + 2.0);
    // only here and there: a short stretch of a course line, an odd upright joint
    float joint = max(smoothstep(0.84, 0.95, fy) * step(0.80, h1), smoothstep(0.90, 0.97, fx) * step(0.86, h2));
    return 1.0 - BRICKS * joint * upright * plaster * nearWall;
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
    float px = 2.0 * tanHalf / iResolution.y;

    float skyDepth = (far > 0.0 ? far : 1e6) * 0.999;
    bool isSky = depth <= 0.0 || depth >= skyDepth;
    float dist = isSky ? 1e9 : depth * rayLen;

    vec3 world = ro + rd * dist;
    vec2 fromYard = world.xz - GROUND_CENTER.xz;
    // how far out towards the rim this point is: 0 in the yard .. 1 at the rim and beyond
    float out_ = max(-fromYard.y - (RIM_BACK - FAR_FADE), length(fromYard) - (RIM_RADIUS - FAR_FADE)) / FAR_FADE;
    float onFloor = smoothstep(0.45, 0.12, world.y - GROUND_CENTER.y);
    // the bare ground past the rim is not there; standing things last until they are simply too far
    float back = isSky ? 1.0 : max(onFloor * step(1.0, out_), smoothstep(BACKDROP_START - BACKDROP_BLEND, BACKDROP_START, dist));

    vec3 col = vec3(0.0);
    if (back < 1.0) {
        col = scene;
        // only the ground itself: level with the yard and seen from above
        float onGround = smoothstep(0.10, 0.03, abs(world.y - GROUND_CENTER.y));
        col *= mix(1.0, groundDetail(world), onGround);
        // the walls' brick joints: on upright, pale faces standing on the yard's edge
        col *= wallBricks(world, col);
        col = min(pow(col, GRADE_GAMMA) * GRADE_GAIN, vec3(1.0));
        col += (col * col * (3.0 - 2.0 * col) - col) * GRADE_CONTRAST;
        col = clamp(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, GRADE_SATURATION), 0.0, 1.0);
        col = 1.0 - (1.0 - col) * (1.0 - GRADE_LIFT);
        // a warm cast on the pale, unsaturated mid tones (walls, crates, the pad): the picture's are cream, not grey
        float mid = dot(col, vec3(0.2126, 0.7152, 0.0722)); mid = 4.0 * mid * (1.0 - mid);
        float mx = max(col.r, max(col.g, col.b)), mn = min(col.r, min(col.g, col.b));
        col *= mix(vec3(1.0), GRADE_WARM, mid * smoothstep(0.30, 0.75, 1.0 - (mx - mn) / max(mx, 1e-3)));
        // aerial perspective, fixed to the ground: towards the rim everything pales to the far desert's pink
        float air = smoothstep(0.0, 1.0, out_);
        col = mix(col, FAR_FLOOR * (0.82 + 0.36 * dot(col, vec3(0.2126, 0.7152, 0.0722)) / 0.5), air * mix(0.22, 0.92, onFloor));
    }
    if (back > 0.0) col = mix(col, backdropAlong(rd, px), back);

    // a gentle vignette
    vec2 vn = uv * 2.0 - 1.0;
    float vg = dot(vn, vn) * 0.5;
    col = mix(col, VIGNETTE_COLOR, VIGNETTE * vg * vg);

    col += (hash33(vec3(fragCoord, 1.0)).x - 0.5) / 255.0;
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
