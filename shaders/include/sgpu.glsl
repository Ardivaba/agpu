// sgpu.glsl — A&GPU gameplay include. Auto-included in every pass after Common (so Common can't use it, pass code
// can). Everything here is prefixed sg/SG so it never collides with Shadertoy code.
//
// Descriptor bindings (set 0, push descriptors; the same table for every pass, fragment and compute):
//
//   binding | what                         | declared by
//   --------+------------------------------+-------------------------------------------------------------
//    0      | SG_Uniforms (UBO, std140)    | pass header: Shadertoy uniforms + iTick, iTickDelta, iMouseDelta,
//           |                              | iPlayer, iPlayerCount, iNetRole, iEditor, iPlatform (0 native, 1 web)
//    1..4   | iChannel0..3                 | pass header (sampler2D / samplerCube / sampler3D per channel)
//    5      | sg_state  (SSBO, std430)     | here: persistent game state, "sgpu":{"state":{"bytes":N}}
//    6      | sg_events (SSBO, std430)     | here: GPU→CPU event ring, read back asynchronously
//    7      | sg_keyboard (sampler2D)      | here: local keyboard, 256x3 R8 (row 0 held, 1 pressed, 2 toggled)
//    8      | sg_players  (sampler2D)      | here: all players' input, RGBA32F 256 x (4 * players)
//    9..15  | physics module               | src/physics (bodies, commands, queries, ...)
//   16..23  | scene module                 | src/scene
//   24..31  | other modules (net, audio)   | the module's own GLSL
//
// Keyboard semantics: in "frame" passes "pressed" means since the previous frame; in "tick" passes it means since the
// previous tick (only the first tick of a frame sees new presses), so every press is seen exactly once either way.
#ifndef SGPU_GLSL
#define SGPU_GLSL 1

// ------------------------------------------------------------------ persistent state
// Raw 32-bit words; use the helpers to store floats. Survives resizes and (layout-compatible) hot reloads.
layout(set = 0, binding = 5, std430) buffer SG_StateBuffer { uint sg_state[]; };

uint  sgStateU(int i)               { return sg_state[i]; }
int   sgStateI(int i)               { return int(sg_state[i]); }
float sgStateF(int i)               { return uintBitsToFloat(sg_state[i]); }
vec2  sgStateV2(int i)              { return vec2(sgStateF(i), sgStateF(i + 1)); }
vec3  sgStateV3(int i)              { return vec3(sgStateF(i), sgStateF(i + 1), sgStateF(i + 2)); }
vec4  sgStateV4(int i)              { return vec4(sgStateF(i), sgStateF(i + 1), sgStateF(i + 2), sgStateF(i + 3)); }
void  sgSetU(int i, uint v)         { sg_state[i] = v; }
void  sgSetI(int i, int v)          { sg_state[i] = uint(v); }
void  sgSetF(int i, float v)        { sg_state[i] = floatBitsToUint(v); }
void  sgSetV2(int i, vec2 v)        { sgSetF(i, v.x); sgSetF(i + 1, v.y); }
void  sgSetV3(int i, vec3 v)        { sgSetF(i, v.x); sgSetF(i + 1, v.y); sgSetF(i + 2, v.z); }
void  sgSetV4(int i, vec4 v)        { sgSetF(i, v.x); sgSetF(i + 1, v.y); sgSetF(i + 2, v.z); sgSetF(i + 3, v.w); }
int   sgStateWords()                { return sg_state.length(); }

// ------------------------------------------------------------------ events (GPU → CPU)
// A record is uvec4(type, a, b, c) + vec4 payload, 32 bytes, matching sg_event in sgpu.h. The ring is emptied every
// frame after it is copied for readback; records past the capacity are counted in sg_event_dropped and lost.
#define SG_EVENT_NONE  0u
#define SG_EVENT_SOUND 1u     // a = sound index ("sgpu.events.sounds" / legacy "events.sounds"), b = flags
                              // (bit 0: flat/2D), c = floatBits(pitch); payload = (x, y, z, volume)
#define SG_EVENT_LOG   2u     // a, b, c and payload are printed by the host
#define SG_EVENT_SCENE 32u    // a = the index of the scene to load ("sgpu.scenes"): see sgLoadScene
#define SG_EVENT_CLONE 33u    // a = source entity, b = count, c = tag, payload = (position, 1) or 0: see sgCloneEntity
#define SG_EVENT_USER  1024u  // user types start here

struct SG_EventRecord { uvec4 head; vec4 data; };
layout(set = 0, binding = 6, std430) buffer SG_EventBuffer {
    uint sg_event_count;
    uint sg_event_capacity;
    uint sg_event_dropped;
    uint sg_event_pad;
    SG_EventRecord sg_events[];
};

void sgEmit(uint type, uint a, uint b, uint c, vec4 data)
{
    uint i = atomicAdd(sg_event_count, 1u);
    if (i < sg_event_capacity) sg_events[i] = SG_EventRecord(uvec4(type, a, b, c), data);
    else atomicAdd(sg_event_dropped, 1u);
}
void sgEmit(uint type, uint a, uint b)               { sgEmit(type, a, b, 0u, vec4(0.0)); }
void sgEmit(uint type, uint a, uint b, vec4 data)    { sgEmit(type, a, b, 0u, data); }
void sgEmit(int type, int a, int b)                  { sgEmit(uint(type), uint(a), uint(b), 0u, vec4(0.0)); }

// Play sound `id` (index into the project's sound list) at `pos` (shader units: x right, y up, z ahead of the listener).
void sgSound(int id, vec3 pos, float volume, float pitch)
{
    sgEmit(SG_EVENT_SOUND, uint(id), 0u, floatBitsToUint(pitch), vec4(pos, volume));
}
// A sound without a place (UI, music stingers): the same in both ears.
void sgSound2D(int id, float volume, float pitch)
{
    sgEmit(SG_EVENT_SOUND, uint(id), 1u, floatBitsToUint(pitch), vec4(0.0, 0.0, 0.0, volume));
}
void sgLog(uint a, uint b, vec4 data) { sgEmit(SG_EVENT_LOG, a, b, 0u, data); }

// ------------------------------------------------------------------ input
layout(set = 0, binding = 7) uniform sampler2D sg_keyboard;
layout(set = 0, binding = 8) uniform sampler2D sg_players;

// JavaScript key codes (as Shadertoy); the mouse buttons are keys 1 (left), 2 (right) and 4 (middle).
float sgKey(int code)        { return texelFetch(sg_keyboard, ivec2(code & 255, 0), 0).x; }
float sgKeyPressed(int code) { return texelFetch(sg_keyboard, ivec2(code & 255, 1), 0).x; }
float sgKeyToggled(int code) { return texelFetch(sg_keyboard, ivec2(code & 255, 2), 0).x; }
bool  sgKeyDown(int code)    { return sgKey(code) > 0.5; }

#define SG_KEY_LEFT  37
#define SG_KEY_UP    38
#define SG_KEY_RIGHT 39
#define SG_KEY_DOWN  40
#define SG_KEY_SPACE 32
#define SG_KEY_SHIFT 16
#define SG_KEY_CTRL  17
#define SG_KEY_ESC   27
#define SG_MOUSE_LEFT   1
#define SG_MOUSE_RIGHT  2
#define SG_MOUSE_MIDDLE 4

// sg_players: player p owns rows 4p .. 4p+3. Rows 4p+0..2 are its keyboard (as sg_keyboard, value in .x); row 4p+3
// texel 0 = its iMouse, texel 1 = (mouse delta x, mouse delta y, buttons bitmask, connected 0/1).
struct SG_Input { vec4 mouse; vec2 mouseDelta; int buttons; bool connected; };
int   sgPlayerCount()                   { return textureSize(sg_players, 0).y / 4; }
float sgPlayerKey(int p, int code)      { return texelFetch(sg_players, ivec2(code & 255, 4 * p + 0), 0).x; }
float sgPlayerKeyPressed(int p, int code) { return texelFetch(sg_players, ivec2(code & 255, 4 * p + 1), 0).x; }
float sgPlayerKeyToggled(int p, int code) { return texelFetch(sg_players, ivec2(code & 255, 4 * p + 2), 0).x; }
SG_Input sgInput(int p)
{
    vec4 a = texelFetch(sg_players, ivec2(0, 4 * p + 3), 0);
    vec4 b = texelFetch(sg_players, ivec2(1, 4 * p + 3), 0);
    return SG_Input(a, b.xy, int(b.z), b.w > 0.5);
}

// ------------------------------------------------------------------ misc
// Which kind of pass is running: true in "tick" rate passes.
bool sgIsTick() { return (sg_internal.y & 1u) == 1u; }

// ------------------------------------------------------------------ scenes ("sgpu.scenes" in project.json)
// The scene that is loaded: its index in "sgpu.scenes" (0 when the project has one unnamed scene).
#define iScene int(sg_internal.y >> 8u)
// Asks the host to replace the scene with scene `index` of "sgpu.scenes". It happens between frames, two or three frames
// later (the request travels through the event ring), and the game starts over in the new scene: every component starts
// again, physics is rebuilt, iTick and iFrame restart at 0. Asking for the loaded scene restarts it.
void sgLoadScene(int index) { sgEmit(SG_EVENT_SCENE, uint(index), 0u, 0u, vec4(0.0)); }
// Asks the host to clone scene entity `source` `count` times (sg_game_clone_entity): between frames, two or three frames
// later, through the event ring. Each clone copies the source's scene entry (mesh, skin with its own bones, animation,
// body, components) with a new id; its components start fresh, and fields named CloneIndex (0..count-1), CloneTag (tag)
// and CloneSource (source) are set for them, so a clone's own code makes it different. Every call is a request: call it
// once (OnStart, or behind a flag), not every frame. position: native metres (sgCloneEntityAt), else the source's place.
void sgCloneEntity(uint source, uint count, uint tag) { sgEmit(SG_EVENT_CLONE, source, max(count, 1u), tag, vec4(0.0)); }
void sgCloneEntityAt(uint source, uint count, uint tag, vec3 position) { sgEmit(SG_EVENT_CLONE, source, max(count, 1u), tag, vec4(position, 1.0)); }

#endif
