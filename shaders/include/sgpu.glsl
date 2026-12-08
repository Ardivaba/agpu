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

// Rollback: a tick that re-simulates (sg_internal.w bit 0 in tick passes) already emitted its events the first time it
// ran: they fire once, so they are dropped here (sounds, particles, logs, UI, user events).
bool sgNetResimulating() { return (sg_internal.y & 1u) == 1u && (sg_internal.w & 1u) == 1u; }
void sgEmit(uint type, uint a, uint b, uint c, vec4 data)
{
    if (sgNetResimulating()) return;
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

// ------------------------------------------------------------------ networked input (rollback, src/net/rollback_module.c)
// Each seat's input for the tick being simulated (confirmed or predicted; the same in re-simulation), in the seat's
// input row (4p+3): texel 64 = (slot flags, resimulating, predicted ticks, input delay), texel 65 = (confirmed tick low
// 16 bits, high 16 bits, desyncs, rollback active), texels 68.. = the input words as exact 16-bit halves, two words a
// texel. Offline and outside rollback mode everything reads 0 (sgNetSlotFlags says connected for seat 0 when offline).
#define SG_NET_CONNECTED 1u   // the seat is in the game at this tick
#define SG_NET_PREDICTED 2u   // its input for this tick is a prediction (not confirmed yet)
#define SG_NET_JOINED    4u   // the seat joined at this tick (every peer sees it at the same tick)
#define SG_NET_LEFT      8u   // the seat left at this tick
#define SG_NET_LOCAL     16u  // one of this machine's seats
#define SG_NET_TEXEL     64
uint sgNetSlotFlags(int slot)      { return uint(texelFetch(sg_players, ivec2(SG_NET_TEXEL, 4 * slot + 3), 0).x); }
uint sgNetInputWord(int slot, int w)
{
    vec4 t = texelFetch(sg_players, ivec2(SG_NET_TEXEL + 4 + (w >> 1), 4 * slot + 3), 0);
    vec2 h = (w & 1) == 0 ? t.xy : t.zw;
    return uint(h.x) | (uint(h.y) << 16u);
}
int  sgNetPredictedTicks()         { return int(texelFetch(sg_players, ivec2(SG_NET_TEXEL, 3), 0).z); }
int  sgNetInputDelay()             { return int(texelFetch(sg_players, ivec2(SG_NET_TEXEL, 3), 0).w); }
int  sgNetConfirmedTick()          { vec4 t = texelFetch(sg_players, ivec2(SG_NET_TEXEL + 1, 3), 0); return int(uint(t.x) | (uint(t.y) << 16u)); }
int  sgNetDesyncs()                { return int(texelFetch(sg_players, ivec2(SG_NET_TEXEL + 1, 3), 0).z); }
bool sgNetRollbackActive()         { return texelFetch(sg_players, ivec2(SG_NET_TEXEL + 1, 3), 0).w > 0.5; }

// ------------------------------------------------------------------ touch (docs/touch.md, src/game/touch.h)
// The local player's fingers, gestures and device motion: texels 2.. of its input row. Positions are pixels with a
// bottom-left origin (like iMouse); a finger's phase is SG_TOUCH_BEGAN / MOVED / ENDED / CANCELLED (the began and the
// end are each seen by the frame passes once and by the tick passes once).
#define SG_TOUCH_BEGAN     0
#define SG_TOUCH_MOVED     1
#define SG_TOUCH_ENDED     2
#define SG_TOUCH_CANCELLED 3
#define SG_EVENT_KEYBOARD  34u   // a = 1 show the on-screen keyboard, 0 hide it: see sgShowKeyboard
vec4  sgTouchTexel(int k)       { return texelFetch(sg_players, ivec2(2 + k, 4 * iPlayer + 3), 0); }
int   sgTouchCount()            { return int(sgTouchTexel(0).x); }
int   sgTouchFlags()            { return int(sgTouchTexel(0).y); }
bool  sgTouchScreen()           { return (sgTouchFlags() & 1) != 0; }   // the host has a touch screen
bool  sgTouchControls()         { return (sgTouchFlags() & 2) != 0; }   // the engine's on-screen controls are shown
vec2  sgTouchStick()            { return sgTouchTexel(0).zw; }          // the on-screen stick, -1..1 (y up)
vec2  sgTouchPos(int i)         { return sgTouchTexel(10 + 3 * i).xy; }
int   sgTouchId(int i)          { return int(sgTouchTexel(10 + 3 * i).z); }
int   sgTouchPhase(int i)       { return int(sgTouchTexel(10 + 3 * i).w); }
bool  sgTouchDown(int i)        { return i < sgTouchCount() && sgTouchPhase(i) <= SG_TOUCH_MOVED; }
vec2  sgTouchStart(int i)       { return sgTouchTexel(11 + 3 * i).xy; }
vec2  sgTouchDelta(int i)       { return sgTouchTexel(11 + 3 * i).zw; }
float sgTouchPressure(int i)    { return sgTouchTexel(12 + 3 * i).x; }
float sgTouchRadius(int i)      { return sgTouchTexel(12 + 3 * i).y; }
float sgTouchTime(int i)        { return sgTouchTexel(12 + 3 * i).z; }  // seconds since it began
// motion: m/s^2 and rad/s in screen axes (x right, y up, z out of the screen); zero without a sensor
vec3  sgGravity()               { return sgTouchTexel(1).xyz; }
vec3  sgAcceleration()          { return sgTouchTexel(2).xyz; }
vec3  sgRotationRate()          { return sgTouchTexel(3).xyz; }
bool  sgHasMotion()             { return sgTouchTexel(1).w > 0.5; }
vec3  sgTilt()                  { return sgTouchTexel(1).xyz / 9.81; } // gravity in g: (0, -1, 0) held upright, (0, 0, -1) flat
// gestures (over the fingers the on-screen controls didn't take)
bool  sgTapped()                { return sgTouchTexel(4).z > 0.5; }
vec2  sgTapPos()                { return sgTouchTexel(4).xy; }
int   sgTapCount()              { return int(sgTouchTexel(4).z); }      // 1 single, 2 double
bool  sgSwiped()                { return sgTouchTexel(5).w > 0.5; }
vec2  sgSwipeDir()              { return sgTouchTexel(5).xy; }
float sgSwipeSpeed()            { return sgTouchTexel(5).z; }
bool  sgPanning()               { return sgTouchTexel(6).w > 0.5; }
vec2  sgPanDelta()              { return sgTouchTexel(6).xy; }
int   sgPanFingers()            { return int(sgTouchTexel(6).z); }
bool  sgPinching()              { return sgTouchTexel(7).w > 0.5; }
float sgPinchDelta()            { return sgTouchTexel(7).x; }           // scale factor since the last frame (1 = none)
float sgPinchScale()            { return sgTouchTexel(7).y; }           // since the pinch began
float sgPinchRotation()         { return sgTouchTexel(7).z; }           // degrees since the last frame, counter-clockwise
vec2  sgPinchCenter()           { return sgTouchTexel(8).xy; }
bool  sgLongPressed()           { return sgTouchTexel(9).z > 0.5; }
vec2  sgLongPressPos()          { return sgTouchTexel(9).xy; }
int   sgTypedChar()             { return int(sgTouchTexel(9).w); }      // the character typed this frame (0 none)
bool  sgKeyboardShown()         { return (sgTouchFlags() & 24) != 0; }   // asked for by the game, or a UI text field has the focus
// Asks the host for (or away with) the on-screen keyboard. Call it from one thread; it only sends an event while the
// host's state differs (a frame or two), so calling it every frame is fine.
void  sgShowKeyboard(bool on)   { if (on != ((sgTouchFlags() & 8) != 0)) sgEmit(SG_EVENT_KEYBOARD, on ? 1u : 0u, 0u, 0u, vec4(0.0)); }
// The engine's on-screen controls: which = 1 stick, 2 buttons, 4 menu button, 8 look area (or several; 15 all). They
// also step aside by themselves while a modal UI is up. Calling it every frame is fine (an event only on a change).
#define SG_EVENT_TOUCH_CONTROLS 35u
int   sgTouchHidden()           { return (sgTouchFlags() >> 5) & 15; }
void  sgSetTouchControls(int which, bool on) { int h = sgTouchHidden(); if (on ? (h & which) != 0 : (h & which) != which) sgEmit(SG_EVENT_TOUCH_CONTROLS, uint(which), on ? 1u : 0u, 0u, vec4(0.0)); }

// ------------------------------------------------------------------ web pages ("web:<w>x<h>:<url>" textures, src/web)
// slot: the page texture's slot (T_Get_<Field>(i), GPU# {texslot}). Events reach the page two or three frames later.
#define SG_EVENT_WEB 40u   // a = slot, b = 0 show, 1 pointer, 2 wheel, 3 focus, 4 navigate; c = argument; data.xy = uv
// The page is drawn: made on the first call, kept painting while called (an event every 30 frames), hidden 3 s after.
void sgWebShow(uint slot)                         { if ((iFrame % 30) == 0) sgEmit(SG_EVENT_WEB, slot, 0u, 0u, vec4(0.0)); }
// The pointer on the page: uv (0, 0) top left .. (1, 1); buttons bit 0 left, 1 right, 2 middle (held). Presses and
// releases are found by the change. sgWebLeave when it goes off the page.
void sgWebPointer(uint slot, vec2 uv, uint buttons) { sgEmit(SG_EVENT_WEB, slot, 1u, (buttons & 7u) | 256u, vec4(uv, 0.0, 0.0)); }
void sgWebLeave(uint slot)                        { sgEmit(SG_EVENT_WEB, slot, 1u, 0u, vec4(0.0)); }
// The wheel over the page at uv: notches, positive away from the user (scrolls up).
void sgWebWheel(uint slot, vec2 uv, float notches) { sgEmit(SG_EVENT_WEB, slot, 2u, 0u, vec4(uv, notches, 0.0)); }
// The keyboard: on, the host's keys go to the page and the game sees none (until off, or the window loses the focus).
void sgWebFocus(uint slot, bool on)               { sgEmit(SG_EVENT_WEB, slot, 3u, on ? 1u : 0u, vec4(0.0)); }
// 0 the page's own address again, 1 back, 2 forward, 3 reload, 4 stop, 5 go to what was typed (sgWebChar: a bare name
// gets https://, words are searched for).
void sgWebNav(uint slot, uint what)               { sgEmit(SG_EVENT_WEB, slot, 4u, what, vec4(0.0)); }
// An address typed in the game, a character at a time: 0 begins it, then its characters, then sgWebNav(slot, 5u).
void sgWebChar(uint slot, uint c)                 { sgEmit(SG_EVENT_WEB, slot, 5u, c, vec4(0.0)); }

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
