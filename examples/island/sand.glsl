#include "world.glsl"
// The sand: a 2048 x 2048 grid of 2.5 cm cells holding how far the sand is pressed down (negative) or pushed up (the rim
// of a footprint, positive). It wraps round and follows the player: a cell stands for the world point nearest the
// player that maps to it, and its tag says which, so cells that scroll in from 51 m away start flat. Waves washing up
// the beach smooth prints away fast; rain slowly.

uint tileTag(ivec2 I)
{
    ivec2 tile = ivec2(floor(vec2(I) / float(FP_N)));
    return uint((tile.x + 512) | ((tile.y + 512) << 10));
}

// a bare foot, in the foot's frame (x across, y forward, metres): heel, the ball of the foot and the toes
float footShape(vec2 q, float side)
{
    q /= 1.15;                                           // a man's bare foot, ~28 cm
    q.x *= side > 0.5 ? -1.0 : 1.0;                      // the right foot is the left one mirrored
    q.x -= q.y * 0.12;                                   // feet point a little outwards
    float heel = length((q - vec2(0.0, -0.085)) / vec2(0.042, 0.052));
    float arch = length((q - vec2(0.012, -0.01)) / vec2(0.03, 0.06));
    float ball = length((q - vec2(0.004, 0.065)) / vec2(0.05, 0.045));
    float toe1 = length((q - vec2(-0.03, 0.125)) / vec2(0.016, 0.018));
    float toes = length((q - vec2(0.012, 0.118)) / vec2(0.034, 0.012));
    float d = min(min(heel, ball), min(min(toe1, toes), arch * 0.95));
    return d;   // < 1 inside
}

void mainCompute(uvec3 id)
{
    uint i = id.x;
    if (i >= uint(FP_N * FP_N)) return;
    ivec2 g = ivec2(int(i % uint(FP_N)), int(i / uint(FP_N)));
    vec3 feet = sgStateV3(S_FEET);
    vec2 pc = feet.xz / FP_CELL;
    ivec2 I = g + FP_N * ivec2(round((pc - vec2(g)) / float(FP_N)));   // the world cell nearest the player
    uint tag = tileTag(I);
    int base = S_FPGRID + int(i) * 2;
    float dep = sgStateU(base + 1) == tag ? sgStateF(base) : 0.0;
    vec2 w = vec2(I) * FP_CELL;

    // a new footprint this tick
    if (sgStateI(S_STAMPTICK) == iTick)
    {
        vec4 s = sgStateV4(S_STAMP);
        vec2 dlt = w - s.xy;
        if (dot(dlt, dlt) < 0.09)
        {
            float c = cos(s.z), sn = sin(s.z);
            vec2 q = vec2(dot(dlt, vec2(c, -sn)), dot(dlt, vec2(sn, c)));   // into the foot's frame (forward = yaw)
            float d = footShape(q, s.w);
            float press = -0.019 * (1.0 - smoothstep(0.4, 1.3, d));        // pressed in: a soft floor, gently sloping walls
            float rim = 0.008 * smoothstep(1.0, 1.4, d) * (1.0 - smoothstep(1.4, 2.4, d));   // the pushed-up rim
            float toeDig = -0.008 * (1.0 - smoothstep(0.0, 1.0, length((q - vec2(0.0, 0.11)) / vec2(0.05, 0.03))));
            dep = min(dep, press + toeDig) + (press > -0.001 ? rim : 0.0);
        }
    }

    if (dep != 0.0)
    {
        float t = iTime;
        float ground = islandHeight(w);
        // the swash: waves run up the beach to about 0.4 m and smooth what they cover
        float runup = 0.25 + 0.2 * sin(t * 1.1 + w.x * 0.05 + w.y * 0.04) + 0.15 * sin(t * 0.37 + w.y * 0.02);
        float decay = 0.0;
        if (ground < runup) decay += 2.0;
        decay += rainAmount() * 0.02;
        decay += 0.0004 + windSpeed() * 0.00004;   // the wind evens the sand out over many minutes
        dep *= exp(-decay * iTickDelta);
        if (abs(dep) < 1e-4) dep = 0.0;
    }
    sgSetF(base, dep);
    sgSetU(base + 1, tag);
}
