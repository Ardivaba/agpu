// sound.glsl — the sounds' slot rows (project.json "events": Buffer A, row 0, 16 slots, three texels each:
// (sound, mode, volume, pitch) (x, y, z, stamp) (cut, fade, mono, -)), read by the audio every frame. Two loops per
// player slot, from the Starfighters (GPU components): its ship's engines and its jetpack. This machine's own are heard
// flat (mode 4), the other players' where they are (mode 3, metres from the listener: x right, y up, z ahead).
// As Ringgate's: the engines follow the main engines' spool, higher and louder with the afterburner, and the lift
// jets; the jetpack hisses while it burns.

#include "Code/rg_common.glsl"

#ifndef SG_NONE
#define SG_NONE 0xFFFFFFFFu
#endif

#define SND_ENGINE 1.0
#define SND_JET 2.0

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    int x = int(fragCoord.x);
    int slot = x / 3;
    int k = x - slot * 3;
    int player = slot / 2;
    bool jetSlot = (slot & 1) == 1;
    fragColor = k == 2 ? vec4(0.0, 0.4, 0.0, 0.0) : vec4(0.0);
    if (int(fragCoord.y) != 0) return;
    uint me = SG_NONE;
    uint it = SG_NONE;
    for (uint i = 0u; i < Starfighter_Count(); i++) {
        if (Starfighter_Get_Slot(i) == iPlayer) me = i;
        if (Starfighter_Get_Slot(i) == player) it = i;
    }
    if (it == SG_NONE || me == SG_NONE || !Starfighter_Get_Connected(it)) return;
    int mode = Starfighter_Get_Mode(it);
    bool mine = it == me;
    vec4 s0 = vec4(0.0);
    vec3 at = vec3(0.0);
    if (!jetSlot) {
        if (mode != 1) return;
        vec2 sp = Starfighter_Get_Spool(it);
        float spool = clamp(abs(sp.x), 0.0, 4.0);
        float burn = max(spool - 1.0, 0.0) / 3.0;
        float push = min(spool, 1.0);
        float vert = clamp(abs(sp.y), 0.0, 1.0);
        s0 = vec4(SND_ENGINE, mine ? 4.0 : 3.0, 0.35 + 0.6 * push + 0.45 * burn + 0.2 * vert, 0.86 + 0.1 * push + 0.12 * burn + 0.03 * vert);
        at = Starfighter_Get_Prev(it)[0].xyz;
    } else {
        if (mode != 2 || Starfighter_Get_Gait(it).y < 0.5) return;
        s0 = vec4(SND_JET, mine ? 4.0 : 3.0, mine ? 0.45 : 0.8, 1.15);
        at = Starfighter_Get_Av(it)[0].xyz;
    }
    vec3 rel = vec3(0.0);
    if (!mine) {
        // where it is from the listener (this machine's camera), metres
        vec4 cam[5] = Starfighter_Get_Cam(me);
        vec3 q = (at - cam[0].xyz) * 0.0254;
        vec4 r = cam[1];
        rel = vec3(dot(q, rgQuatRotate(r, vec3(0.0, -1.0, 0.0))), dot(q, rgQuatRotate(r, vec3(0.0, 0.0, 1.0))),
                   dot(q, rgQuatRotate(r, vec3(1.0, 0.0, 0.0))));
    }
    fragColor = k == 0 ? s0 : (k == 1 ? vec4(rel, 0.0) : vec4(0.0, 0.4, 0.0, 0.0));
}
