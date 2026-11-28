// pushover_shared.glsl — helpers shared by Pushover's components and its HUD. Not a component (no fields or
// lifecycle functions), so components and passes #include it. Everything is in s&box units: inches, Z up.
#ifndef PUSHOVER_SHARED_GLSL
#define PUSHOVER_SHARED_GLSL

#define PO_PHASE_WARMUP 0
#define PO_PHASE_PLAY   1
#define PO_PHASE_OVER   2

// sg_state words: per-machine values that are NOT replicated ("state" isn't in sgpu.net.replicate)
// words 0..2 were this machine's own view on a client; PushoverPlayer's [Predicted] Yaw/Pitch replace them
#define PO_LOCAL_INST_CUR 3   // BoxSpawner: client-side render instance cursor
#define PO_LOCAL_FPS      4   // smoothed FPS of this machine

bool poIsClient() { return iNetRole == 2; }

// Sounds: indices into "sgpu.events.sounds" in project.json
#define PO_SND_FIRE  0
#define PO_SND_HIT   1
#define PO_SND_SCORE 2
#define PO_SND_ROUND 3

// The round state lives on the one PushoverRound component in the scene.
bool  poHasRound()      { return PushoverRound_Count() > 0u; }
int   poRound()         { return poHasRound() ? PushoverRound_Get_Round(0u) : 1; }
int   poPhase()         { return poHasRound() ? PushoverRound_Get_Phase(0u) : PO_PHASE_PLAY; }
float poTimeLeft()      { return poHasRound() ? PushoverRound_Get_TimeLeft(0u) : 0.0; }

// The PushoverPlayer instance that belongs to a player slot, or SG_NONE.
uint poFindPlayer(int slot)
{
    for (uint i = 0u; i < PushoverPlayer_Count(); i++)
        if (PushoverPlayer_Get_Slot(i) == slot) return i;
    return SG_NONE;
}

vec3 poColor(int slot)
{
    const vec3 c[8] = vec3[](vec3(1.0, 0.35, 0.3), vec3(0.3, 0.6, 1.0), vec3(0.4, 0.95, 0.45), vec3(1.0, 0.85, 0.3),
                             vec3(0.85, 0.45, 1.0), vec3(0.3, 0.95, 0.95), vec3(1.0, 0.6, 0.2), vec3(0.9, 0.9, 0.9));
    return c[slot & 7];
}

uint poHash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float poRand(uint seed) { return float(poHash(seed) & 0xFFFFFFu) / 16777216.0; }

// Look direction from yaw (degrees around Z, 0 = +X) and pitch (degrees, positive = up).
vec3 poLookDir(float yaw, float pitch)
{
    float y = radians(yaw), p = radians(pitch);
    return vec3(cos(p) * cos(y), cos(p) * sin(y), sin(p));
}

#endif
