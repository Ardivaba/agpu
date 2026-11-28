// sg_state layout: 4 words per player p at 4p: position.xy (floats), active flag, unused
#define MAX_PLAYERS 4
#define SPEED 0.5          // pixels per tick
#define KEY_W 87
#define KEY_A 65
#define KEY_S 83
#define KEY_D 68

vec2 startPosition(int p, vec2 res) { return vec2(res.x * (0.25 + 0.25 * float(p % 3)), res.y * 0.5); }

vec3 playerColor(int p)
{
    if (p == 0) return vec3(1.0, 0.0, 0.0);
    if (p == 1) return vec3(0.0, 0.0, 1.0);
    if (p == 2) return vec3(0.0, 1.0, 0.0);
    return vec3(1.0, 1.0, 0.0);
}
