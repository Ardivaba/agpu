// The island: shared by every pass. Units are metres, y is up, the sea surface at rest is y = 0.

// ---- sg_state layout (32-bit words) --------------------------------------------------------------------------------
#define S_INIT      0
#define S_FEET      1    // vec3: the player's feet
#define S_VEL       4    // vec3
#define S_YAW       7
#define S_PITCH     8
#define S_GROUND    9    // 1 on the ground
#define S_STRIDE    10   // metres walked since the last footprint
#define S_SIDE      11   // the next foot: 0 left, 1 right
#define S_WIND      12   // vec2: wind direction (unit, xz)
#define S_WINDSTR   14   // wind speed, m/s
#define S_RAIN      15   // 0..1
#define S_MODE      16   // weather: 0 auto, 1 clear, 2 windy, 3 storm
#define S_STAMP     17   // vec4: the last footprint (x, z, yaw, side)
#define S_STAMPTICK 21   // the tick it was made on
#define S_SWIM      22   // 1 swimming
#define S_BOB       23   // walk bob phase
#define S_TIME      24   // weather clock, seconds
#define S_FLASH     25   // lightning, 0..1
#define S_VIEW      26   // the viewpoint V last jumped to
#define S_TREES     32   // NTREES x vec4 (x, z, height, seed)
#define NTREES      46
#define S_FPGRID    320  // the footprint grid: FP_N * FP_N * 2 words (depth, tile tag)
#define FP_N        2048
#define FP_CELL     0.025 // metres per cell: a 51 m window that follows the player

// ---- the world ------------------------------------------------------------------------------------------------------
#define TERR_EXT    320.0                               // the terrain buffer covers [-EXT, EXT]^2
#define LA          233.0                               // ocean cascade sizes (metres)
#define LB          37.0
const vec3 SUN_DIR = vec3(0.7907, 0.3796, 0.4805);     // normalize(0.75, 0.36, 0.45): a late afternoon sun
#define EYE_H       1.65

// ---- hashes and noise -----------------------------------------------------------------------------------------------
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec2  hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }

float vnoise(vec2 p)
{
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}

float vnoise3(vec3 p)
{
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float a = hash13(i), b = hash13(i + vec3(1, 0, 0)), c = hash13(i + vec3(0, 1, 0)), d = hash13(i + vec3(1, 1, 0));
    float e = hash13(i + vec3(0, 0, 1)), f1 = hash13(i + vec3(1, 0, 1)), g = hash13(i + vec3(0, 1, 1)), h = hash13(i + vec3(1, 1, 1));
    return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z);
}

const mat2 ROT2 = mat2(1.6, 1.2, -1.2, 1.6);
float fbm2(vec2 p, int oct)
{
    float s = 0.0, a = 0.5;
    for (int i = 0; i < oct; i++) { s += a * vnoise(p); p = ROT2 * p; a *= 0.5; }
    return s / (1.0 - pow(0.5, float(oct)));
}

// ---- the island's shape ---------------------------------------------------------------------------------------------
// A warped, slightly elongated island ~120 m in radius: hills inland, a wide beach, a turquoise lagoon shelf, then the
// drop-off into deep water.
float islandHeight(vec2 p)
{
    vec2 q = p * 0.0045;
    vec2 warp = vec2(fbm2(q + vec2(1.7, 9.2), 3), fbm2(q + vec2(8.3, 2.8), 3)) - 0.5;
    float r = length(p * vec2(1.0, 1.25) + warp * 110.0);
    float d = r / 150.0;
    float hills = fbm2(p * 0.011 + 4.0, 5);
    float inland = 1.0 - smoothstep(0.12, 0.74, d);
    float h = mix(2.6, -2.2, smoothstep(0.58, 1.0, d));                    // beach down to the lagoon shelf
    h += inland * inland * (3.0 + 30.0 * hills * hills);                    // hills
    h -= 24.0 * smoothstep(1.0, 1.7, d);                                    // the drop-off
    h += (fbm2(p * 0.08, 2) - 0.5) * 0.7 * smoothstep(1.05, 0.6, d);         // dunes and hummocks
    return h;
}

// vegetation: where the island rises above the beach (soil and grass instead of sand)
float vegMask(vec2 p, float h) { return smoothstep(3.2, 6.0, h + 2.5 * (fbm2(p * 0.05, 3) - 0.5)); }
float groundHeight(vec2 p) { return islandHeight(p); }
