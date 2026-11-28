// image.glsl — Landslide's HUD over the GPU-rendered scene: live physics counters straight from the GPU.
#include "landslide.glsl"
#include "sgpu_text.glsl"
#include "sgpu_physics.glsl"

vec3 over(vec3 col, vec3 c, float a) { return mix(col, c, clamp(a, 0.0, 1.0)); }

// label + number on one line
float stat(vec2 f, vec2 at, float px, const int label[8], int n)
{
    float t = 0.0;
    for (int i = 0; i < 8; i++) t = max(t, sgChar(f, at + vec2(float(i) * 8.0 * px, 0.0), px, label[i]));
    return max(t, sgPrintInt(f, at + vec2(72.0 * px, 0.0), px, n, 1));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord / iResolution.xy;
    vec3 col = texture(iChannel0, uv).rgb;
    float px = max(2.0, floor(iResolution.y / 270.0));
    vec2 c = iResolution.xy * 0.5;

    // crosshair
    vec2 d = abs(fragCoord - c);
    if ((d.x < px * 0.5 && d.y > px * 2.0 && d.y < px * 6.0) || (d.y < px * 0.5 && d.x > px * 2.0 && d.x < px * 6.0)) col = over(col, vec3(1.0), 0.9);

    // title
    const int title[] = int[](76, 65, 78, 68, 83, 76, 73, 68, 69);           // LANDSLIDE
    float sh = 0.0, tx = 0.0;
    SG_PRINT(sh, fragCoord + vec2(-px, px), vec2(8.0 * px, iResolution.y - 12.0 * px), px * 1.5, title);
    SG_PRINT(tx, fragCoord, vec2(8.0 * px, iResolution.y - 12.0 * px), px * 1.5, title);
    col = over(col, vec3(0.0), sh * 0.6);
    col = over(col, vec3(1.0, 0.75, 0.2), tx);

    // live physics counters (read on the GPU, no CPU involved)
    const int lBodies[8]   = int[](66, 79, 68, 73, 69, 83, 32, 32);         // BODIES
    const int lAwake[8]    = int[](65, 87, 65, 75, 69, 32, 32, 32);         // AWAKE
    const int lContacts[8] = int[](67, 79, 78, 84, 65, 67, 84, 83);         // CONTACTS
    const int lFps[8]      = int[](70, 80, 83, 32, 32, 32, 32, 32);         // FPS
    float fps = FlyCamera_Count() > 0u ? FlyCamera_Get_Fps(0u) : iFrameRate;
    vec2 at = vec2(8.0 * px, iResolution.y - 28.0 * px);
    float t = stat(fragCoord, at, px, lBodies, int(sgBodyAliveCount()));
    t = max(t, stat(fragCoord, at - vec2(0.0, 10.0 * px), px, lAwake, int(sgBodyAwakeCount())));
    t = max(t, stat(fragCoord, at - vec2(0.0, 20.0 * px), px, lContacts, int(sgContactCount())));
    t = max(t, stat(fragCoord, at - vec2(0.0, 30.0 * px), px, lFps, int(fps + 0.5)));
    col = over(col, vec3(0.8, 1.0, 0.8), t);

    // controls
    const int hint[] = int[](77, 79, 85, 83, 69, 32, 76, 79, 79, 75, 32, 32, 87, 65, 83, 68, 32, 70, 76, 89, 32, 32,
                             83, 80, 65, 67, 69, 47, 67, 32, 85, 80, 47, 68, 79, 87, 78, 32, 32, 76, 77, 66, 32, 87, 82,
                             69, 67, 75, 73, 78, 71, 32, 66, 65, 76, 76);
    float h = 0.0;
    SG_PRINT(h, fragCoord, vec2(8.0 * px, 8.0 * px), px, hint);
    col = over(col, vec3(0.9), h * 0.85);

    fragColor = vec4(col, 1.0);
}
