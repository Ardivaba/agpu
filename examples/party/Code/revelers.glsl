/* revelers.glsl — what Revelers.gs needs of the engine in the engine's own space (metres, +Y up, a body faces +Z):
   clip playback with a crossfade, a body's place, turn and size, where a joint of it is, and the turns it is given. */
#ifndef REVELERS_GLSL
#define REVELERS_GLSL

#if defined(SG_CLIP_idle_m)
uint rvClip(int k) { return k < 0 || k >= RV_CLIPS ? SG_NONE : SG_CLIP_idle_m + uint(k); }
#else
uint rvClip(int k) { return SG_NONE; }
#endif
float rvSeconds(int k) { return RV_SECONDS[clamp(k, 0, RV_CLIPS - 1)]; }
float rvPace(int k) { return RV_PACE[clamp(k, 0, RV_CLIPS - 1)]; }
float rvHeight(int body) { return RV_HEIGHT[clamp(body, 0, RV_BODIES - 1)]; }
int rvFeminine(int body) { return RV_FEMININE[clamp(body, 0, RV_BODIES - 1)]; }
int rvCrowdFeminine(int who) { return RV_CROWD_FEMININE[who % RV_CROWD]; }
float rvNow() { return sg_skin_now; }
bool rvThere(uint slot) { return slot < uint(sg_instances.length()); }
/* a look's numbers (revelers_data.glsl): how light a body's own skin, hair, legs and shoes are, its skull beside the
   first body's, and how a thing worn on a head or a face stands on the head joint */
vec4 rvLight(int body) { return RV_LIGHT[clamp(body, 0, RV_BODIES - 1)]; }
vec4 rvSkull(int body) { return RV_SKULL[clamp(body, 0, RV_BODIES - 1)]; }
vec4 rvHeadFit(int k) { return RV_HEAD_FIT[clamp(k, 0, RV_HEADS - 1)]; }
vec4 rvFaceFit(int k) { return RV_FACE_FIT[clamp(k, 0, RV_FACES - 1)]; }

vec4 rvTurnMul(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
vec4 rvTurnAbout(vec3 axis, float angle) { return vec4(normalize(axis) * sin(angle * 0.5), cos(angle * 0.5)); }
vec3 rvTurned(vec4 turn, vec3 v) { return sgQuatRotate(turn, v); }
/* the least turn that takes straight up to up + lean */
vec4 rvLeaning(vec2 lean)
{
    vec3 to = normalize(vec3(lean.x, 1.0, lean.y));
    return normalize(vec4(cross(vec3(0.0, 1.0, 0.0), to), 1.0 + to.y));
}
/* the turn that stands a thing up with its +Z along ahead */
vec4 rvFacing(vec3 ahead, vec3 up)
{
    vec3 z = normalize(ahead), x = normalize(cross(up, z)), y = cross(z, x);
    float t = x.x + y.y + z.z;
    vec4 q = t > 0.0 ? vec4(y.z - z.y, z.x - x.z, x.y - y.x, 1.0 + t)
        : x.x > y.y && x.x > z.z ? vec4(1.0 + x.x - y.y - z.z, y.x + x.y, z.x + x.z, y.z - z.y)
        : y.y > z.z ? vec4(y.x + x.y, 1.0 + y.y - x.x - z.z, z.y + y.z, z.x - x.z)
        : vec4(z.x + x.z, z.y + y.z, 1.0 + z.z - x.x - y.y, x.y - y.x);
    return normalize(q);
}
vec3 rvJoint(uint slot, uint joint)
{
    if (!rvThere(slot) || joint >= sgJointCount(slot)) return vec3(0.0);
    return sg_instances[slot].position.xyz + sgQuatRotate(sg_instances[slot].rotation, sgJointModel(slot, joint)[3].xyz * sg_instances[slot].scale.x);
}
bool rvRigged(uint slot) { return rvThere(slot) && RV_HEAD < sgJointCount(slot); }

/* The street's rows: clips played one after another, each for its own length (+ 1000 a time more), and at a row's end
   (-1) round again from the entry RV_AGAIN names. Rows: the winner, second, third; the heap once it is up, by who;
   the heap once the winner is crowned; the crowd waiting, watching the shaft, and after the crown. */
#define RV_ROW 12
#define RV_ROW_WINNER 0
#define RV_ROW_HEAP 3
#define RV_ROW_CROWNED 8
#define RV_ROWS_HEAP 5
#define RV_ROW_WAITING 13
#define RV_ROW_WATCHING 16
#define RV_ROW_ERUPTS 19
#define RV_ROWS_WAITING 3
#define RV_ROWS_ERUPTS 5
#define RV_ROWS 24
const int RV_SCRIPT[RV_ROWS * RV_ROW] = int[](
    RV_CHEER_1, RV_BACKFLIP, RV_DANCE_1, RV_BOW, RV_KISS, RV_GUITAR, RV_POINT, RV_CHEST, RV_DANCE_3, RV_FLEX, RV_GUNS, -1,
    RV_CLAP, RV_LOOK_UP, RV_CHEER_0, RV_THUMBS, RV_DANCE_0, RV_WAVE, RV_NOD, RV_DANCE_2, -1, -1, -1, -1,
    RV_HEART, RV_WAVE, RV_THUMB, RV_DANCE_2, RV_CLAP, RV_CHEER_0, RV_DANCE_0, -1, -1, -1, -1, -1,

    RV_DUST, RV_FACEPALM, RV_SLUMP + 1000, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_FIST, RV_TANTRUM, RV_GRUMPY, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_HEADSHAKE, RV_SHRUG, RV_KICK, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_SIT_GROUND + 2000, RV_CRY, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_DUST, RV_SHRUG, RV_THUMBDOWN, -1, -1, -1, -1, -1, -1, -1, -1, -1,

    RV_SLOWCLAP, RV_GRUMPY, RV_KICK, RV_HEADSHAKE, RV_GRUMPY + 1000, -1, -1, -1, -1, -1, -1, -1,
    RV_CLAP, RV_CHEER_0, RV_WAVE, RV_CLAP, RV_DANCE_2, RV_THUMBS, -1, -1, -1, -1, -1, -1,
    RV_FACEPALM, RV_CRY, RV_SLUMP + 1000, RV_SHRUG, RV_CLAP, -1, -1, -1, -1, -1, -1, -1,
    RV_SIT_GROUND + 2000, RV_HEADSHAKE, RV_SIT_GROUND + 1000, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_THUMBDOWN, RV_FIST, RV_TANTRUM, RV_GRUMPY + 1000, RV_KICK, RV_SLOWCLAP, -1, -1, -1, -1, -1, -1,

    RV_FOLDED + 1000, RV_SHIFT, RV_IDLE, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_HIPS + 1000, RV_SHIFT, RV_FOLDED, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_IDLE, RV_PHOTO, RV_SHIFT, -1, -1, -1, -1, -1, -1, -1, -1, -1,

    RV_LOOK_UP, RV_POINT, RV_LOOK_UP, RV_FILM + 1000, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_FILM + 2000, RV_LOOK_UP, RV_POINT, -1, -1, -1, -1, -1, -1, -1, -1, -1,
    RV_POINT, RV_LOOK_UP + 1000, RV_PHOTO, -1, -1, -1, -1, -1, -1, -1, -1, -1,

    RV_JUMP + 2000, RV_CHEER_0, RV_CLAP, RV_JUMP + 1000, RV_WAVE_BOTH + 1000, RV_CHEER_1, -1, -1, -1, -1, -1, -1,
    RV_CHEER_1, RV_JUMP + 1000, RV_FILM + 1000, RV_CHEER_0, RV_CLAP, RV_JUMP, -1, -1, -1, -1, -1, -1,
    RV_CHEER_0, RV_CLAP, RV_WAVE_BIG + 1000, RV_JUMP + 1000, RV_CHEER_1, RV_DANCE_0, -1, -1, -1, -1, -1, -1,
    RV_JUMP, RV_FILM + 2000, RV_CHEER_0, RV_JUMP + 1000, RV_CLAP, RV_PHOTO, -1, -1, -1, -1, -1, -1,
    RV_JUMP + 1000, RV_DANCE_0, RV_CHEER_1, RV_WAVE_BOTH + 1000, RV_DANCE_2, RV_CLAP, -1, -1, -1, -1, -1, -1);
const int RV_AGAIN[RV_ROWS] = int[](5, 3, 3, 2, 2, 2, 0, 1, 1, 0, 1, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

/* what a row is at, t seconds into it: x the clip, y when that began, z which of its turns this is */
vec3 rvAct(int row, float t)
{
    int base = clamp(row, 0, RV_ROWS - 1) * RV_ROW, k = 0;
    float began = 0.0;
    for (int n = 0; n < 64; n++)
    {
        int entry = RV_SCRIPT[base + k];
        if (k >= RV_ROW - 1 || entry < 0) { k = RV_AGAIN[row]; entry = RV_SCRIPT[base + k]; }
        int clip = entry % 1000;
        float span = rvSeconds(clip) * float(1 + entry / 1000);
        if (t < began + span) return vec3(float(clip), began, float(n));
        began += span;
        k++;
    }
    return vec3(float(RV_SCRIPT[base] % 1000), began, 0.0);
}

#ifndef SG_SCENE_READONLY_INSTANCES
void rvPlay(uint slot, int clip, float rate, bool loop, float fade, float from)
{
    uint id = rvClip(clip);
    if (id != SG_NONE) sgAnimPlayAt(slot, id, sg_skin_now, rate, loop, fade, from);
}
/* is the engine playing this clip on the body: the scene's own writes (a mesh or a skeleton arriving after the first
   frames) put a body back in its rest pose with nothing playing, and what was asked for has to be asked for again */
bool rvPlays(uint slot, int clip) { return !rvThere(slot) || rvClip(clip) == SG_NONE || sgAnimClip(slot) == rvClip(clip); }
/* a seat's entity takes the mesh (and so the materials) of the one on the rack: the body it wears, the thing on its head */
bool rvWear(uint slot, uint rack)
{
    if (!rvThere(slot) || !rvThere(rack)) return false;
    if (sg_instances[slot].mesh != sg_instances[rack].mesh) { sg_instances[slot].mesh = sg_instances[rack].mesh; sg_instances[slot].material = sg_instances[rack].material; }
    return true;
}
void rvPlace(uint slot, vec3 at, vec4 turn, float size, bool shown)
{
    if (!rvThere(slot)) return;
    sg_instances[slot].position.xyz = at;
    sg_instances[slot].rotation = normalize(turn);
    sg_instances[slot].scale.xyz = vec3(size);
    uint seen = SG_INSTANCE_VISIBLE | SG_INSTANCE_SHADOW;
    sg_instances[slot].flags = shown ? sg_instances[slot].flags | seen : sg_instances[slot].flags & ~seen;
}
/* a body pressed out of shape: a size of its own along each of its axes */
void rvPress(uint slot, vec3 size) { if (rvThere(slot)) sg_instances[slot].scale.xyz = size; }
void rvStop(uint slot) { if (rvThere(slot)) sgAnimStop(slot); }
/* a thing held: placed and shown, casting no shadow */
void rvHold(uint slot, vec3 at, vec4 turn, float size, bool shown)
{
    if (!rvThere(slot)) return;
    sg_instances[slot].position.xyz = at;
    sg_instances[slot].rotation = normalize(turn);
    sg_instances[slot].scale.xyz = vec3(size);
    sg_instances[slot].flags = shown ? sg_instances[slot].flags | SG_INSTANCE_VISIBLE : sg_instances[slot].flags & ~(SG_INSTANCE_VISIBLE | SG_INSTANCE_SHADOW);
}
#else
bool rvPlays(uint slot, int clip) { return true; }
bool rvWear(uint slot, uint rack) { return false; }
void rvHold(uint slot, vec3 at, vec4 turn, float size, bool shown) { }
void rvPlay(uint slot, int clip, float rate, bool loop, float fade, float from) { }
void rvPress(uint slot, vec3 size) { }
void rvStop(uint slot) { }
void rvPlace(uint slot, vec3 at, vec4 turn, float size, bool shown) { }
#endif

#endif
