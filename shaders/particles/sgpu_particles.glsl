/*
 * sgpu_particles.glsl — GPU particles for gameplay: emit and burst from any pass or GPU component (GLSL 4.50, any
 * stage). Appended to every pass of a scene project by the particles module (src/particles); GPU# reaches it through
 * Sandbox.Gpu.Particles (docs/gsharp.md "Particles").
 *
 * Binding (set 0, push descriptor): SG_PARTICLES_BINDING (default 26, the modules range of sgpu.glsl) =
 * SgParticleQueue, one buffer of 32-bit words owned by the particles module:
 *
 *   [0, 16)          header (SG_PQ_*: request count, capacity, dropped, emitter count, map, bases, active)
 *   map              entity id -> (first emitter | emitter count << 16), open addressing, pairs = power of two
 *   emitter states   16 words per emitter (transform, spawn carry, gameplay overrides: SG_PE_S_*)
 *   requests         16 words per request (SG_PQ_REQ_WORDS): appended with one atomic, spawned before the next render
 *
 * Requests are spawned by the next scene render (the particle system simulates there, also in the editor): a request
 * written in OnFixedUpdate / OnCollisionStart / OnUpdate appears in the same frame's image. Units: the *Sbox functions
 * take s&box space (inches, Z up); the others take the internal space (meters, +Y up). Nothing here reads back.
 */
#ifndef SGPU_PARTICLES_GLSL
#define SGPU_PARTICLES_GLSL 1

#ifndef SG_PARTICLES_BINDING
#define SG_PARTICLES_BINDING 26
#endif
#ifndef SG_NONE
#define SG_NONE 0xFFFFFFFFu
#endif

layout(std430, set = 0, binding = SG_PARTICLES_BINDING) buffer SgParticleQueue { uint sg_pq[]; };

#define SG_PQ_COUNT      0u   /* requests appended since the last spawn (may exceed the capacity: the rest is dropped) */
#define SG_PQ_CAPACITY   1u   /* request records */
#define SG_PQ_DROPPED    2u   /* requests lost to a full queue (total) */
#define SG_PQ_EMITTERS   3u   /* emitter records in use (index 0 = the default style of sgParticlesEmit) */
#define SG_PQ_MAP_PAIRS  4u   /* entity map pairs (power of two), 0 = no map */
#define SG_PQ_MAP_BASE   5u
#define SG_PQ_STATE_BASE 6u
#define SG_PQ_REQ_BASE   7u
#define SG_PQ_ACTIVE     8u   /* 0 = the particle system is off in this game: requests are ignored */
#define SG_PQ_MAX_COUNT  9u   /* the largest request count since the last spawn (the spawn dispatch's height) */
#define SG_PQ_REQ_WORDS  16u
#define SG_PQ_STATE_WORDS 32u

/* request flags: what the request sets instead of the emitter's own spawn rules */
#define SG_PQ_F_POS   1u     /* words 4..6: spawn position (else the emitter's shape) */
#define SG_PQ_F_VEL   2u     /* words 8..10: velocity (else the emitter's direction and speed) */
#define SG_PQ_F_DIR   4u     /* words 8..10: the cone / direction axis, world space (with the emitter's speed) */
#define SG_PQ_F_COLOR 8u     /* words 12..13: colour (half floats), multiplies the emitter's gradient */
#define SG_PQ_F_SIZE  16u    /* word 7: size multiplier (m for the default style) */
#define SG_PQ_F_LIFE  32u    /* word 11: lifetime (s) */

/* emitter state words (SG_PQ_STATE_BASE + 32 * emitter + k) gameplay may write */
#define SG_PE_S_CLEAR    12u  /* nonzero = kill every particle of the emitter at the next simulation (sgParticlesClear) */
#define SG_PE_S_DISABLED 13u  /* nonzero = stopped by gameplay (sgParticlesSetEnabled) */
#define SG_PE_S_RATE     14u  /* rate multiplier (float bits, starts at 1) */
#define SG_PE_S_TINT     15u  /* colour multiplier (packUnorm4x8, starts white) */

/* emitter records of an entity: first index in the low 16 bits, count in the high 16 (0 = none) */
uint sgParticleEmittersOf(uint entity)
{
    uint pairs = sg_pq[SG_PQ_MAP_PAIRS];
    if (entity == 0u || pairs == 0u) return 0u;
    uint base = sg_pq[SG_PQ_MAP_BASE], mask = pairs - 1u;
    uint h = (entity * 2654435761u) & mask;
    for (uint i = 0u; i < 64u; i++) {
        uint k = sg_pq[base + 2u * h];
        if (k == entity) return sg_pq[base + 2u * h + 1u];
        if (k == 0u) return 0u;
        h = (h + 1u) & mask;
    }
    return 0u;
}

/* the first emitter of an entity (SG_NONE without one) */
uint sgParticleEmitter(uint entity)
{
    uint r = sgParticleEmittersOf(entity);
    return (r >> 16) == 0u ? SG_NONE : (r & 0xFFFFu);
}

bool sgParticleHasEmitter(uint entity) { return (sgParticleEmittersOf(entity) >> 16) != 0u; }

/* the general request: count particles of an emitter's style; flags (SG_PQ_F_*) say which arguments replace its rules */
void sgParticleRequest(uint emitter, uint count, uint flags, vec3 pos, float size, vec3 vel, float life, vec4 color)
{
    if (sg_pq[SG_PQ_ACTIVE] == 0u || count == 0u || emitter >= sg_pq[SG_PQ_EMITTERS]) return;
    uint i = atomicAdd(sg_pq[SG_PQ_COUNT], 1u);
    if (i >= sg_pq[SG_PQ_CAPACITY]) { atomicAdd(sg_pq[SG_PQ_DROPPED], 1u); return; }
    atomicMax(sg_pq[SG_PQ_MAX_COUNT], min(count, 1048576u));
    uint b = sg_pq[SG_PQ_REQ_BASE] + i * SG_PQ_REQ_WORDS;
    sg_pq[b + 0u] = emitter;
    sg_pq[b + 1u] = min(count, 1048576u);
    sg_pq[b + 2u] = flags;
    sg_pq[b + 3u] = i * 747796405u + 2891336453u;
    sg_pq[b + 4u] = floatBitsToUint(pos.x);
    sg_pq[b + 5u] = floatBitsToUint(pos.y);
    sg_pq[b + 6u] = floatBitsToUint(pos.z);
    sg_pq[b + 7u] = floatBitsToUint(size);
    sg_pq[b + 8u] = floatBitsToUint(vel.x);
    sg_pq[b + 9u] = floatBitsToUint(vel.y);
    sg_pq[b + 10u] = floatBitsToUint(vel.z);
    sg_pq[b + 11u] = floatBitsToUint(life);
    sg_pq[b + 12u] = packHalf2x16(color.rg);
    sg_pq[b + 13u] = packHalf2x16(color.ba);
    sg_pq[b + 14u] = 0u;
    sg_pq[b + 15u] = 0u;
}

/* ---- internal space (meters, +Y up) */

/* one particle of the default style (soft round sprite, alpha blended, fades out): size = diameter in m */
void sgParticlesEmit(vec3 pos, vec3 vel, vec4 color, float size, float life)
{
    sgParticleRequest(0u, 1u, SG_PQ_F_POS | SG_PQ_F_VEL | SG_PQ_F_COLOR | SG_PQ_F_SIZE | SG_PQ_F_LIFE, pos, size, vel, life, color);
}

/* count particles from each emitter of the entity, from its shape (what the emitter's Burst does) */
void sgParticlesBurst(uint entity, uint count)
{
    uint r = sgParticleEmittersOf(entity);
    for (uint k = 0u; k < (r >> 16) && k < 16u; k++) sgParticleRequest((r & 0xFFFFu) + k, count, 0u, vec3(0), 1.0, vec3(0), 0.0, vec4(1));
}

/* count particles from each emitter of the entity at a world point, its direction axis turned to `dir` (a contact
   normal: sparks off a hit) */
void sgParticlesBurstAt(uint entity, uint count, vec3 pos, vec3 dir)
{
    uint r = sgParticleEmittersOf(entity);
    float l = length(dir);
    uint f = SG_PQ_F_POS | (l > 1e-6 ? SG_PQ_F_DIR : 0u);
    for (uint k = 0u; k < (r >> 16) && k < 16u; k++) sgParticleRequest((r & 0xFFFFu) + k, count, f, pos, 1.0, l > 1e-6 ? dir / l : vec3(0), 0.0, vec4(1));
}

/* one particle of the entity's (first) emitter's style at pos with velocity vel */
void sgParticlesEmitFrom(uint entity, vec3 pos, vec3 vel)
{
    uint e = sgParticleEmitter(entity);
    if (e != SG_NONE) sgParticleRequest(e, 1u, SG_PQ_F_POS | SG_PQ_F_VEL, pos, 1.0, vel, 0.0, vec4(1));
}

uint _sgpStateWord(uint emitter, uint k) { return sg_pq[SG_PQ_STATE_BASE] + emitter * SG_PQ_STATE_WORDS + k; }

/* gameplay overrides of every emitter of an entity (kept until changed again; a scene reload resets them) */
void sgParticlesSetRate(uint entity, float scale)
{
    uint r = sgParticleEmittersOf(entity);
    for (uint k = 0u; k < (r >> 16) && k < 16u; k++) sg_pq[_sgpStateWord((r & 0xFFFFu) + k, SG_PE_S_RATE)] = floatBitsToUint(max(scale, 0.0));
}
void sgParticlesSetEnabled(uint entity, bool on)
{
    uint r = sgParticleEmittersOf(entity);
    for (uint k = 0u; k < (r >> 16) && k < 16u; k++) sg_pq[_sgpStateWord((r & 0xFFFFu) + k, SG_PE_S_DISABLED)] = on ? 0u : 1u;
}
void sgParticlesSetTint(uint entity, vec4 tint)
{
    uint r = sgParticleEmittersOf(entity);
    for (uint k = 0u; k < (r >> 16) && k < 16u; k++) sg_pq[_sgpStateWord((r & 0xFFFFu) + k, SG_PE_S_TINT)] = packUnorm4x8(clamp(tint, 0.0, 1.0));
}
float sgParticlesRate(uint entity)
{
    uint e = sgParticleEmitter(entity);
    return e == SG_NONE ? 0.0 : uintBitsToFloat(sg_pq[_sgpStateWord(e, SG_PE_S_RATE)]);
}
bool sgParticlesEnabled(uint entity)
{
    uint e = sgParticleEmitter(entity);
    return e != SG_NONE && sg_pq[_sgpStateWord(e, SG_PE_S_DISABLED)] == 0u;
}
/* emitter statistics of the last simulation (published floats, internal space): particles alive, mean speed (m/s),
   nearby = sum over particles of 1 / (1 + (d / 2.5 m)^2) from the render camera, mean speed of those (weighted),
   centre (m). Readable everywhere, OnAudio included. */
#define SG_PE_S_COUNT    24u
#define SG_PE_S_SPEED    25u
#define SG_PE_S_NEAR     26u
#define SG_PE_S_NEAR_SPEED 27u
#define SG_PE_S_CENTRE   28u
float _sgpStat(uint entity, uint k)
{
    uint r = sgParticleEmittersOf(entity);
    float s = 0.0;
    for (uint q = 0u; q < (r >> 16) && q < 16u; q++) s += uintBitsToFloat(sg_pq[_sgpStateWord((r & 0xFFFFu) + q, k)]);
    return s;
}
float sgParticlesCount(uint entity) { return _sgpStat(entity, SG_PE_S_COUNT); }
float sgParticlesNearby(uint entity) { return _sgpStat(entity, SG_PE_S_NEAR); }
float sgParticlesSpeedSbox(uint entity) { uint e = sgParticleEmitter(entity); return e == SG_NONE ? 0.0 : uintBitsToFloat(sg_pq[_sgpStateWord(e, SG_PE_S_SPEED)]) / 0.0254; }
float sgParticlesNearbySpeedSbox(uint entity) { uint e = sgParticleEmitter(entity); return e == SG_NONE ? 0.0 : uintBitsToFloat(sg_pq[_sgpStateWord(e, SG_PE_S_NEAR_SPEED)]) / 0.0254; }
vec3 sgParticlesCentreSbox(uint entity)
{
    uint e = sgParticleEmitter(entity);
    if (e == SG_NONE) return vec3(0.0);
    uint w = _sgpStateWord(e, SG_PE_S_CENTRE);
    vec3 c = vec3(uintBitsToFloat(sg_pq[w]), uintBitsToFloat(sg_pq[w + 1u]), uintBitsToFloat(sg_pq[w + 2u]));
    return vec3(-c.z, -c.x, c.y) / 0.0254;
}
/* kill every particle of the entity's emitters at the next simulation (a show going to sleep) */
void sgParticlesClear(uint entity)
{
    uint r = sgParticleEmittersOf(entity);
    for (uint k = 0u; k < (r >> 16) && k < 16u; k++) sg_pq[_sgpStateWord((r & 0xFFFFu) + k, SG_PE_S_CLEAR)] = 1u;
}

/* ---- OnParticle (a component's per-particle hook, comp_particle_code): the particle in s&box space. Writable: position,
   velocity (in/s), lifetime (s; at or below age = dies), color (multiplies the emitter's gradient), scale (size
   multiplier), rotation (degrees). */
struct SgParticle {
    vec3  position;
    vec3  velocity;
    float age;
    float lifetime;
    vec4  color;
    float scale;
    float rotation;
    uint  index;      /* pool slot */
    uint  seed;       /* random bits fixed at spawn */
    uint  emitter;    /* emitter record */
    uint  entity;     /* its GameObject */
};
struct SgFlock { vec3 centre; vec3 velocity; vec3 away; float count; };
#ifndef SG_PARTICLE_HOOK_PROGRAM
/* stubs outside OnParticle programs (sgpu_particle_hook.glsl has the real ones) */
SgFlock sgParticleFlock(vec3 posSbox) { return SgFlock(posSbox, vec3(0.0), vec3(0.0), 0.0); }
float sgParticleDeltaTime() { return 0.0; }
#endif

/* requests lost to a full queue since the game started */
uint sgParticlesDropped() { return sg_pq[SG_PQ_DROPPED]; }

/* ---- s&box space (inches, X forward, Y left, Z up): what GPU# calls */
vec3 _sgpFromSbox(vec3 p)    { return vec3(-p.y, p.z, -p.x) * 0.0254; }
vec3 _sgpDirFromSbox(vec3 d) { return vec3(-d.y, d.z, -d.x); }

/* size: diameter in inches */
void sgParticlesEmitSbox(vec3 pos, vec3 vel, vec4 color, float size, float life)
{
    sgParticlesEmit(_sgpFromSbox(pos), _sgpFromSbox(vel), color, size * 0.0254, life);
}
void sgParticlesBurstAtSbox(uint entity, uint count, vec3 pos, vec3 dir) { sgParticlesBurstAt(entity, count, _sgpFromSbox(pos), _sgpDirFromSbox(dir)); }
void sgParticlesEmitFromSbox(uint entity, vec3 pos, vec3 vel) { sgParticlesEmitFrom(entity, _sgpFromSbox(pos), _sgpFromSbox(vel)); }

#endif
