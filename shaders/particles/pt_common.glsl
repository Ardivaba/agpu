/* pt_common.glsl — the particle system's own kernels and draw programs (src/particles). Internal space: meters, +Y up.
   Binding table (set 0, push descriptors), shared by every particle pipeline; a program declares what it uses. */
#ifndef PT_COMMON_GLSL
#define PT_COMMON_GLSL

#define PT_B_QUEUE      0    /* SgParticleQueue (sgpu_particles.glsl): requests, emitter states, entity map */
#define PT_B_PARTS      1    /* PtParticle[capacity] */
#define PT_B_DEAD       2    /* free slot stack: uint[capacity] */
#define PT_B_COUNTERS   3    /* uint: PT_C_* */
#define PT_B_EMITTERS   4    /* PtEmitter[] (CPU-built) */
#define PT_B_INSTANCES  5    /* the scene's SgInstance[] (emitter transforms) */
#define PT_B_FRAME      6    /* the render's frame constants (uniform) */
#define PT_B_LIGHTS     7    /* the scene's SgLight[] */
#define PT_B_SHADOW     8    /* sun shadow map */
#define PT_B_KEYS       9    /* uint[capacity]: depth bin per particle (SG_NONE = not drawn) */
#define PT_B_DRAWS     10    /* PtDraw[capacity]: sorted draw records */
#define PT_B_BINS      11    /* uint[2 * PT_BINS]: histogram, then running offsets */
#define PT_B_DEPTH     12    /* draw: the render's depth (reverse-Z) */
#define PT_B_TEX       13    /* particle textures (sampler2DArray) */
#define PT_B_BODIES    14    /* physics bodies (SgBody[]) */
#define PT_B_PHYSCNT   15    /* physics counters */
#define PT_B_GRID      16    /* collider grid: uint words (PT_G_*) */
#define PT_B_COLDEPTH  17    /* depth collision: the last main render's camera + half-res linear depth (floats) */
#define PT_B_FLOCK     18    /* flock grid: cells x 8 ints (count, position-in-cell sums, velocity sums) */

#define PT_BINS 65536u
#define PT_NONE 0xFFFFFFFFu

/* counters */
#define PT_C_DEAD     0u    /* free slots on the stack */
#define PT_C_DRAWN    1u    /* particles drawn by the last binned render */
#define PT_C_SPAWNED  2u    /* total spawned */
#define PT_C_STARVED  3u    /* spawns that found no free slot */
#define PT_C_SPAWN_ARGS 4u  /* 4..6: indirect dispatch of the spawn kernel (groups = requests) */
#define PT_C_DRAW_ARGS  8u  /* 8..11: VkDrawIndirectCommand (6 vertices per particle) */
#define PT_C_COLLISIONS 12u /* total collision responses */
#define PT_C_WORDS    16u

/* emitter flags (PtEmitter.life.w bits) */
#define PT_F_LOOP        1u
#define PT_F_ADDITIVE    2u
#define PT_F_LIT         4u
#define PT_F_SOFT        8u
#define PT_F_VELOCITY   16u   /* quads stretched along the velocity */
#define PT_F_FLAT       32u   /* quads lie flat, facing up */
#define PT_F_COL_PLANE  64u
#define PT_F_COL_PHYS  128u
#define PT_F_COL_DEPTH 256u
#define PT_F_DIE       512u   /* die on the first collision */
#define PT_F_SURFACE  1024u   /* spawn on the shape's surface only */
#define PT_F_ENABLED  2048u
#define PT_F_RANDOM_FRAME 4096u
#define PT_F_LOCAL_DIR 8192u  /* direction / box / cone follow the emitter's rotation */
#define PT_F_ALONG_PATH 16384u /* rate spawns spread along the emitter's motion this frame */
#define PT_F_NEIGHBOURS 32768u /* its particles go into the flock grid (sgParticleFlock in OnParticle) */

/* shapes */
#define PT_SHAPE_POINT  0u
#define PT_SHAPE_SPHERE 1u
#define PT_SHAPE_BOX    2u
#define PT_SHAPE_CONE   3u
#define PT_SHAPE_RING   4u

struct PtEmitter {
    vec4 spawn;      /* rate (/s), burst count, burst interval (s, 0 = once), duration (s, 0 = forever) */
    vec4 life;       /* lifetime min, max (s), start delay (s), flags (uint bits) */
    vec4 shape;      /* type (uint bits), radius (m), cone half angle (rad), ring thickness (0..1) */
    vec4 box;        /* half extents (m), inherit velocity (0..1) */
    vec4 dir;        /* direction (unit, local or world), speed min (m/s) */
    vec4 speed;      /* speed max, random velocity (m/s), drag (1/s), collision radius (m) */
    vec4 gravity;    /* acceleration (m/s², world), turbulence (m/s²) */
    vec4 turb;       /* turbulence frequency (1/m), turbulence speed, size random (0..1), velocity stretch (s) */
    vec4 rot;        /* start rotation min, max (rad), spin min, max (rad/s) */
    vec4 sizeT;      /* size curve key times (0..1) */
    vec4 sizeV;      /* size curve values: quad diameter (m) */
    vec4 color0, color1, color2, color3;   /* colour gradient keys (linear rgba, alpha = opacity) */
    vec4 colorT;     /* key times */
    vec4 colorAlt;   /* per-particle random tint: colour * mix(1, colorAlt, random) */
    vec4 sheet;      /* texture layer, sheet columns, rows, frames per second (0 = the sheet spans the lifetime) */
    vec4 render;     /* frame count, soft depth range (m), brightness, lighting amount (0..1) */
    vec4 plane;      /* collision plane: world normal xyz, w = n.p of its points */
    vec4 collide;    /* bounce (0..1), friction (0..1), emitter spawned on collisions (uint bits, PT_NONE), count */
    vec4 collide2;   /* min impact speed (m/s), chance (0..1), depth thickness (m), sub-emitter speed scale */
    vec4 entity;     /* x entity id, y scene instance slot (uint bits, PT_NONE = world origin), z shadow amount, w alpha cutoff */
};

/* 64 bytes per particle */
struct PtParticle {
    vec4  p0;        /* position, age (s) */
    vec4  p1;        /* velocity (m/s), lifetime (s; <= 0: dead slot) */
    uvec4 p2;        /* x emitter | first frame << 16, y seed, z/w colour (half rg, half ba) */
    vec4  p3;        /* size multiplier, rotation (rad), spin (rad/s), sub-emitter cooldown */
};

/* 64 bytes per drawn particle, written per render in back-to-front order: everything the vertex shader needs, so it
   does no per-vertex work beyond c + ax * x + ay * y */
struct PtDraw {
    vec4  center;    /* quad centre (world), w = soft depth range (m, 0 = hard) */
    vec4  ax;        /* half extent along the quad's x (world), w = uv scale x */
    vec4  ay;        /* half extent along the quad's y, w = uv scale y */
    uvec4 col;       /* x/y: lit colour (half rgba), z: texture layer | flags << 16, w: uv offset (half2) */
};

uint ptHash(uint x)
{
    x ^= x >> 16; x *= 0x7feb352du;
    x ^= x >> 15; x *= 0x846ca68bu;
    x ^= x >> 16;
    return x;
}
float ptRand(inout uint s) { s = ptHash(s + 0x9e3779b9u); return float(s >> 8) * (1.0 / 16777216.0); }
vec3 ptRandDir(inout uint s)
{
    float z = ptRand(s) * 2.0 - 1.0, a = ptRand(s) * 6.28318530718;
    float r = sqrt(max(1.0 - z * z, 0.0));
    return vec3(r * cos(a), z, r * sin(a));
}

vec3 ptQuatRotate(vec4 q, vec3 v) { vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }

/* any unit vector perpendicular to n, and the third */
void ptBasis(vec3 n, out vec3 t, out vec3 b)
{
    vec3 a = abs(n.y) < 0.99 ? vec3(0, 1, 0) : vec3(1, 0, 0);
    t = normalize(cross(a, n));
    b = cross(n, t);
}

float ptCurve(vec4 t, vec4 v, float x)
{
    if (x <= t.x) return v.x;
    if (x <= t.y) return mix(v.x, v.y, (x - t.x) / max(t.y - t.x, 1e-5));
    if (x <= t.z) return mix(v.y, v.z, (x - t.y) / max(t.z - t.y, 1e-5));
    if (x <= t.w) return mix(v.z, v.w, (x - t.z) / max(t.w - t.z, 1e-5));
    return v.w;
}

vec4 ptGradient(PtEmitter e, float x)
{
    vec4 t = e.colorT;
    if (x <= t.x) return e.color0;
    if (x <= t.y) return mix(e.color0, e.color1, (x - t.x) / max(t.y - t.x, 1e-5));
    if (x <= t.z) return mix(e.color1, e.color2, (x - t.y) / max(t.z - t.y, 1e-5));
    if (x <= t.w) return mix(e.color2, e.color3, (x - t.z) / max(t.w - t.z, 1e-5));
    return e.color3;
}

/* divergence-free turbulence: the analytic curl of three octaves of sine potentials (cheap curl noise) */
vec3 ptCurl(vec3 p, float t)
{
    vec3 v = vec3(0.0);
    float amp = 1.0;
    for (int o = 0; o < 3; o++) {
        vec3 A = vec3(1.13, 0.71, -0.48), B = vec3(-0.62, 1.21, 0.87), C = vec3(0.79, -0.53, 1.17);
        float ph = t * (1.0 + 0.37 * float(o)) + float(o) * 1.7;
        float cx = cos(dot(p, A) + ph), cy = cos(dot(p, B) + ph * 1.3), cz = cos(dot(p, C) + ph * 0.7);
        v += amp * vec3(C.y * cz - B.z * cy, A.z * cx - C.x * cz, B.x * cy - A.y * cx);
        p = vec3(p.y * 1.9 + 3.1, p.z * 2.1 - 1.3, p.x * 2.03 + 0.7);
        amp *= 0.5;
    }
    return v * (1.0 / 2.6);
}

#endif
