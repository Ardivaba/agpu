/*
 * InstrumentBodies.glsl: the engine calls that rooms 8 and 9 (Code/Rooms/Instrument.gs, Singularity.gs) need and
 * GPU# has no API for: spawning a sphere, or a static box, into an explicit physics body slot. A show spawns its
 * bodies once (its first wake) into its own reserved slots (Instrument 1280..1311, Singularity 1312..2591) and never
 * destroys them, so they never reach the free list and can't collide with another room's slots. Shared code (no
 * fields): GPU# reaches it through [GlslBuiltins] Hc (Instrument.gs).
 */
#ifndef INSTRUMENT_BODIES_GLSL
#define INSTRUMENT_BODIES_GLSL 1

#if defined(SGPU_PHYSICS_GLSL) && !defined(SG_PHYS_NO_BUFFERS)
/* a dynamic sphere in slot `slot` (s&box units: inches, kg, in/s), meeting everything */
void hcSpawnBall(uint slot, vec3 pos, float radius, float mass, float friction, float restitution, vec3 vel, float gravityScale)
{
    sgSpawnBodyEx(slot, SG_BODY_DYNAMIC, SG_SHAPE_SPHERE, sgSboxToWorld(pos), vec4(0.0, 0.0, 0.0, 1.0), vec3(radius) * SG_SBOX_M,
                  -mass, friction, restitution, sgSboxToWorld(vel), vec3(0.0), gravityScale, 0u, 0u, 0u);
    sgSetCollisionFilter(slot, 0u, 1u | (0xFFFFu << 16));
}
/* a static box (half extents in inches, axis aligned) in slot `slot` */
void hcSpawnSlab(uint slot, vec3 pos, vec3 halfExtents, float friction, float restitution)
{
    sgSpawnBodyEx(slot, SG_BODY_STATIC, SG_SHAPE_BOX, sgSboxToWorld(pos), vec4(0.0, 0.0, 0.0, 1.0), sgSboxExtentsToWorld(halfExtents),
                  1000.0, friction, restitution, vec3(0.0), vec3(0.0), 1.0, 0u, 0u, 0u);
    sgSetCollisionFilter(slot, 0u, 1u | (0xFFFFu << 16));
}
/* a static box turned by rot (s&box quaternion), half extents in inches (its own axes) */
void hcSpawnBox(uint slot, vec3 pos, vec4 rot, vec3 halfExtents, float friction, float restitution)
{
    sgSpawnBodyEx(slot, SG_BODY_STATIC, SG_SHAPE_BOX, sgSboxToWorld(pos), sgSboxQuatToWorld(rot), sgSboxExtentsToWorld(halfExtents),
                  1000.0, friction, restitution, vec3(0.0), vec3(0.0), 1.0, 0u, 0u, 0u);
    sgSetCollisionFilter(slot, 0u, 1u | (0xFFFFu << 16));
}
/* damping and gravity of a body (parking: heavy damping, no gravity) */
void hcSetMaterial(uint slot, float friction, float restitution, float gravityScale, float damping)
{
    sgSetMaterial(slot, friction, restitution, gravityScale, damping, damping);
}
bool hcAlive(uint slot) { return sgBodyAlive(slot); }
#else
void hcSpawnBall(uint slot, vec3 pos, float radius, float mass, float friction, float restitution, vec3 vel, float gravityScale) {}
void hcSpawnSlab(uint slot, vec3 pos, vec3 halfExtents, float friction, float restitution) {}
void hcSpawnBox(uint slot, vec3 pos, vec4 rot, vec3 halfExtents, float friction, float restitution) {}
void hcSetMaterial(uint slot, float friction, float restitution, float gravityScale, float damping) {}
bool hcAlive(uint slot) { return false; }
#endif

#endif
