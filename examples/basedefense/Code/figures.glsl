/* figures.glsl — what Figures.gs needs of the engine in the engine's own space (metres, +Y up, a body faces +Z):
   clip playback with a crossfade, an instance's mesh and tint, and a hand's place for what it holds. */
#ifndef FIGURES_GLSL
#define FIGURES_GLSL

#if defined(SG_CLIP_z_walk)
uint fgClip(int k) { return k < 0 || k >= FG_CLIPS ? SG_NONE : SG_CLIP_z_walk + uint(k); }
#else
uint fgClip(int k) { return SG_NONE; }
#endif
float fgSeconds(int k) { return FG_SECONDS[clamp(k, 0, FG_CLIPS - 1)]; }
float fgPace(int k) { return FG_PACE[clamp(k, 0, FG_CLIPS - 1)]; }
float fgHeight(int body) { return FG_HEIGHT[clamp(body, 0, FG_BODIES - 1)]; }
float fgPitch(int k) { return FG_PITCH[clamp(k, 0, 2)]; }
float fgNow() { return sg_skin_now; }
int fgMesh(uint slot) { return slot < uint(sg_instances.length()) ? int(sg_instances[slot].mesh) : -1; }
vec4 fgQuatToSbox(vec4 q) { return sgQuatToSbox(q); }

vec4 fgQuatMul(vec4 a, vec4 b)
{
    return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}
vec4 fgQuatOf(mat3 m)
{
    float tr = m[0][0] + m[1][1] + m[2][2];
    vec4 q;
    if (tr > 0.0) { float s = sqrt(tr + 1.0) * 2.0; q = vec4((m[1][2] - m[2][1]) / s, (m[2][0] - m[0][2]) / s, (m[0][1] - m[1][0]) / s, 0.25 * s); }
    else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { float s = sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2.0; q = vec4(0.25 * s, (m[1][0] + m[0][1]) / s, (m[2][0] + m[0][2]) / s, (m[1][2] - m[2][1]) / s); }
    else if (m[1][1] > m[2][2]) { float s = sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2.0; q = vec4((m[1][0] + m[0][1]) / s, 0.25 * s, (m[2][1] + m[1][2]) / s, (m[2][0] - m[0][2]) / s); }
    else { float s = sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2.0; q = vec4((m[2][0] + m[0][2]) / s, (m[2][1] + m[1][2]) / s, 0.25 * s, (m[0][1] - m[1][0]) / s); }
    return normalize(q);
}
/* what the right hand of the body in slot holds, of the kind of survivor it is: where the weapon's origin is, how
   the weapon is turned, and where a shot leaves it */
void fgHand(uint slot, int kind, out vec3 at, out vec4 turn, out vec3 muzzle)
{
    at = vec3(0.0); turn = vec4(0.0, 0.0, 0.0, 1.0); muzzle = vec3(0.0);
    if (slot >= uint(sg_instances.length()) || FG_HAND >= sgJointCount(slot)) return;
    int k = clamp(kind, 0, 5);
    mat4 joint = sgJointModel(slot, FG_HAND);
    vec4 body = sg_instances[slot].rotation;
    float size = sg_instances[slot].scale.x;
    vec4 hand = normalize(fgQuatMul(body, fgQuatOf(mat3(normalize(joint[0].xyz), normalize(joint[1].xyz), normalize(joint[2].xyz)))));
    vec3 wrist = sg_instances[slot].position.xyz + sgQuatRotate(body, joint[3].xyz * size);
    turn = normalize(fgQuatMul(hand, FG_GRIP_TURN[k]));
    at = wrist + sgQuatRotate(hand, FG_GRIP_AT[k]) * size;
    muzzle = wrist + sgQuatRotate(hand, FG_MUZZLE[k]) * size;
}

#ifndef SG_SCENE_READONLY_INSTANCES
void fgPlay(uint slot, int clip, float rate, bool loop, float fade, float from)
{
    uint id = fgClip(clip);
    if (id != SG_NONE) sgAnimPlayAt(slot, id, sg_skin_now, rate, loop, fade, from);
}
void fgSetMesh(uint slot, int mesh) { if (slot < uint(sg_instances.length()) && mesh >= 0) sg_instances[slot].mesh = uint(mesh); }
void fgTint(uint slot, vec3 tint) { if (slot < uint(sg_instances.length())) sg_instances[slot].scale.w = uintBitsToFloat(packUnorm4x8(vec4(clamp(tint, 0.0, 1.0), 1.0))); }
#else
void fgPlay(uint slot, int clip, float rate, bool loop, float fade, float from) { }
void fgSetMesh(uint slot, int mesh) { }
void fgTint(uint slot, vec3 tint) { }
#endif

#endif
