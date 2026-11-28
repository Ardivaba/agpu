/* sgpu_particle_hook.glsl — what a component's OnParticle program sees (comp_particle_code, src/components): the
   particle pool, the emitter table and the flock grid through buffer addresses in push constants. Included only by
   those programs, after the component prefix (s&box conversions); every other program gets the stubs of
   sgpu_particles.glsl. Layouts: shaders/particles/pt_common.glsl (PtParticle = 4 vec4, PtEmitter = 23 vec4). */
#ifndef SGPU_PARTICLE_HOOK_GLSL
#define SGPU_PARTICLE_HOOK_GLSL
layout(push_constant) uniform SgParticleHookPush {
    uvec2 parts;      /* PtParticle[capacity] */
    uvec2 emitters;   /* PtEmitter[] */
    uvec2 flock;      /* flock grid: cells x 8 ints (count, offset sums, velocity sums), 0 = none */
    uint  capacity;
    uint  emitterCount;
    float dt;
    float cell;       /* flock cell size (m) */
    uint  cells;      /* flock cells (power of two) */
    uint  pad;
} sg_ph;
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgPhVec4 { vec4 v[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgPhInt { int v[]; };
/* the integer words of a particle (emitter, seed, packed colour) go through an integer view: as floats they may be
   denormals, which a float store is free to flush */
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgPhUVec4 { uvec4 v[]; };

float sgParticleDeltaTime() { return sg_ph.dt; }

uint _sgpCellHash(ivec3 c) { return (uint(c.x) * 73856093u ^ uint(c.y) * 19349663u ^ uint(c.z) * 83492791u) & (sg_ph.cells - 1u); }

/* the particles around a point (s&box space), from the grid of the emitters with Neighbours set: the 27 cells around it,
   each weighted by a smooth kernel of 1.5 cells (the Neighbours radius). centre / velocity = their weighted average,
   count = the weighted number of neighbours, away = a unit push from their centre scaled by the crowding (count / 8,
   at most 4): steer with it to keep apart */
SgFlock sgParticleFlock(vec3 posSbox)
{
    SgFlock r = SgFlock(posSbox, vec3(0.0), vec3(0.0), 0.0);
    if (sg_ph.flock == uvec2(0u) || sg_ph.cells == 0u) return r;
    SgPhInt g = SgPhInt(sg_ph.flock);
    vec3 p = sgFromSbox(posSbox);
    ivec3 c0 = ivec3(floor(p / sg_ph.cell));
    float h2 = 2.25 * sg_ph.cell * sg_ph.cell;
    float n = 0.0;
    vec3 sp = vec3(0.0), sv = vec3(0.0);
    for (int z = -1; z <= 1; z++)
        for (int y = -1; y <= 1; y++)
            for (int x = -1; x <= 1; x++) {
                ivec3 c = c0 + ivec3(x, y, z);
                uint b = _sgpCellHash(c) * 8u;
                float k = float(g.v[b]);
                if (k <= 0.0) continue;
                vec3 centre = (vec3(c) + vec3(g.v[b + 1u], g.v[b + 2u], g.v[b + 3u]) / (k * 1024.0)) * sg_ph.cell;
                vec3 vel = vec3(g.v[b + 4u], g.v[b + 5u], g.v[b + 6u]) / (k * 256.0);
                vec3 d = p - centre;
                float q = max(1.0 - dot(d, d) / h2, 0.0);
                float w = k * q * q;
                n += w;
                sp += centre * w;
                sv += vel * w;
            }
    if (n <= 1e-4) return r;
    vec3 centre = sp / n, d = p - centre;
    float l = length(d);
    r.centre = sgToSbox(centre);
    r.velocity = sgDirToSbox(sv / n) / SG_INCH;
    r.away = l > 1e-5 ? sgDirToSbox(d / l) * min(n / 8.0, 4.0) : vec3(0.0);
    r.count = n;
    return r;
}

/* pool slot i → the particle in s&box space (false: a dead slot), and the entity of its emitter */
bool _sgpLoad(uint i, out SgParticle p, out uint entity)
{
    SgPhVec4 b = SgPhVec4(sg_ph.parts);
    vec4 p0 = b.v[4u * i], p1 = b.v[4u * i + 1u], p3 = b.v[4u * i + 3u];
    uvec4 p2 = SgPhUVec4(sg_ph.parts).v[4u * i + 2u];
    p = SgParticle(vec3(0.0), vec3(0.0), 0.0, 0.0, vec4(0.0), 0.0, 0.0, i, 0u, 0u, 0u);
    entity = 0u;
    if (p1.w <= 0.0) return false;
    uint e = p2.x & 0xFFFFu;
    if (e >= sg_ph.emitterCount) return false;
    entity = SgPhUVec4(sg_ph.emitters).v[23u * e + 22u].x;
    p.position = sgToSbox(p0.xyz);
    p.velocity = sgDirToSbox(p1.xyz) / SG_INCH;
    p.age = p0.w;
    p.lifetime = p1.w;
    p.color = vec4(unpackHalf2x16(p2.z), unpackHalf2x16(p2.w));
    p.scale = p3.x;
    p.rotation = degrees(p3.y);
    p.seed = p2.y;
    p.emitter = e;
    p.entity = entity;
    return true;
}

void _sgpStore(uint i, SgParticle p)
{
    SgPhVec4 b = SgPhVec4(sg_ph.parts);
    b.v[4u * i] = vec4(sgFromSbox(p.position), b.v[4u * i].w);
    b.v[4u * i + 1u] = vec4(sgDirFromSbox(p.velocity) * SG_INCH, p.lifetime);
    SgPhUVec4 u = SgPhUVec4(sg_ph.parts);
    u.v[4u * i + 2u].zw = uvec2(packHalf2x16(p.color.rg), packHalf2x16(p.color.ba));
    vec4 p3 = b.v[4u * i + 3u];
    b.v[4u * i + 3u] = vec4(max(p.scale, 0.0), radians(p.rotation), p3.zw);
}
#endif
