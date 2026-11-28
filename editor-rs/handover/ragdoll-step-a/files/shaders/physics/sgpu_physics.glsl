/*
 * sgpu_physics.glsl — gameplay access to the GPU rigid-body physics (GLSL 4.50, any stage).
 *
 * Bindings (set 0, push descriptors; the physics range 9..15 of shaders/include/sgpu.glsl). Override any with a
 * #define before including, or define SG_PHYS_NO_BUFFERS to get only the structs and constants.
 *
 *   SG_PHYS_BINDING_BODIES       9   SgBody sg_bodies[]          read only   body state (after the last step)
 *   SG_PHYS_BINDING_STATE       10   uint   sg_phys_counters[]   read only   counters (SG_PHYS_C_*)
 *   SG_PHYS_BINDING_CMDS        11   command queue               append      applied at the start of the next step
 *   SG_PHYS_BINDING_CMD_RESULTS 12   uvec4  sg_phys_cmd_results[] read only  per command slot (spawned body id ...)
 *   SG_PHYS_BINDING_QUERIES     13   query queue                 append      executed after the step
 *   SG_PHYS_BINDING_RESULTS     14   query results               read only   per query slot
 *   SG_PHYS_BINDING_JOINTS      15   float  sg_joints[]          read only   joint records (32 floats)
 *
 * Timing (game layer order per tick): gameplay passes → physics: apply commands → step → queries → transform
 * export → frame passes / render. So a command or query written in tick N is applied/answered in tick N, and its
 * result (sgPhysCmdResult / sgRaycastResult with the slot returned by the call) is readable from the end of
 * tick N's physics step: by frame passes of the same frame and by tick N+1's gameplay passes. Slots are reused
 * every tick; keep the slot (e.g. in sg_state) and read the result in the next tick.
 *
 * Units: meters, seconds, kilograms; +Y up; quaternions xyzw. The layout must match
 * shaders/physics/physics_layout.h (checked by tests/physics).
 */
#ifndef SGPU_PHYSICS_GLSL
#define SGPU_PHYSICS_GLSL 1

#define SG_PHYS_LAYOUT_VERSION 1
#ifndef SG_NONE
#define SG_NONE 0xFFFFFFFFu
#endif

#define SG_BODY_FREE      (-1)
#define SG_BODY_STATIC    0
#define SG_BODY_KINEMATIC 1
#define SG_BODY_DYNAMIC   2

#define SG_SHAPE_SPHERE  0u
#define SG_SHAPE_CAPSULE 1u   /* along local Y: dims = (radius, half height of the segment) */
#define SG_SHAPE_BOX     2u   /* dims = half extents */
#define SG_SHAPE_MESH    3u   /* static triangle mesh, dims.x = mesh id */

#define SG_BODYF_HIDDEN  1u
#define SG_BODYF_RAGDOLL_OWNER 2048u   /* the instance this body drives is a ragdoll right now (its export is paused) */
#define SG_BODYF_NOSLEEP 4u

/* body record: 16 vec4 = 256 bytes (physics_layout.h BO_*) */
struct SgBody {
    vec4 posType;        /* xyz position (centre of mass), w type (SG_BODY_*) */
    vec4 rot;            /* quaternion */
    vec4 velShape;       /* xyz linear velocity, w shape (SG_SHAPE_*) */
    vec4 angVelSleep;    /* xyz angular velocity (world), w sleep counter */
    vec4 dimsFlags;      /* xyz shape dims, w flags (floatBitsToUint) */
    vec4 dposInvMass;    /* solver internal xyz, w 1/mass */
    vec4 drot;           /* solver internal */
    vec4 invIGravity;    /* xyz local inverse inertia, w gravity scale */
    vec4 invIw0LinDamp;  /* world inverse inertia column 0, w linear damping */
    vec4 invIw1AngDamp;  /* column 1, w angular damping */
    vec4 invIw2Friction; /* column 2, w friction */
    vec4 forceRest;      /* xyz force accumulator, w restitution */
    vec4 torqueUser;     /* xyz torque accumulator, w user id (floatBitsToUint) */
    vec4 ktPosEntity;    /* xyz kinematic target, w entity id (floatBitsToUint; 0 = none) */
    vec4 ktRot;          /* kinematic target rotation */
    vec4 misc;           /* uint bits: x generation, y mesh id, z collision group, w filter */
};

struct SgPhysCmd { uvec4 head; vec4 a; vec4 b; vec4 c; vec4 d; vec4 e; };   /* 96 bytes */
struct SgPhysQuery { uvec4 head; vec4 a; vec4 b; vec4 c; };                  /* 64 bytes */
struct SgPhysResult { uvec4 head; vec4 a; vec4 b; uvec4 ids0; uvec4 ids1; };  /* 80 bytes */

#define SG_PHYS_CMD_SPAWN            1u
#define SG_PHYS_CMD_DESTROY          2u
#define SG_PHYS_CMD_SET_TRANSFORM    3u
#define SG_PHYS_CMD_SET_VELOCITY     4u
#define SG_PHYS_CMD_APPLY_IMPULSE    5u
#define SG_PHYS_CMD_APPLY_FORCE      6u
#define SG_PHYS_CMD_SET_KINEMATIC    7u
#define SG_PHYS_CMD_CREATE_JOINT     8u
#define SG_PHYS_CMD_DESTROY_JOINT    9u
#define SG_PHYS_CMD_SET_MATERIAL     10u
#define SG_PHYS_CMD_WAKE             11u
#define SG_PHYS_CMD_SET_TYPE         12u
#define SG_PHYS_CMD_SET_FILTER       13u
#define SG_PHYS_CMD_APPLY_TORQUE     14u
#define SG_PHYS_CMD_APPLY_ANG_IMPULSE 15u
#define SG_PHYS_CMD_SET_FLAGS        16u
#define SG_PHYS_CMD_RAGDOLL          17u
#define SG_PHYS_CMD_JOINT_PARAMS     18u
#define SG_RAGDOLL_START             1u
#define SG_RAGDOLL_STOP              2u
#define SG_RAGDOLL_BLEND             3u

#define SG_PHYS_QUERY_RAYCAST        1u
#define SG_PHYS_QUERY_SPHERE_OVERLAP 2u
#define SG_PHYS_QUERY_BOX_OVERLAP    3u
#define SG_PHYS_QUERY_SPHERE_CAST    4u

/* counters (physics_layout.h SGC_*) */
#define SG_PHYS_C_PAIRS     0
#define SG_PHYS_C_CONTACTS  7
#define SG_PHYS_C_ALIVE     24
#define SG_PHYS_C_AWAKE     25
#define SG_PHYS_C_JOINTS    29
#define SG_PHYS_C_HWM       40
#define SG_PHYS_C_STEP      41
#define SG_PHYS_C_ALLOC_LIMIT 48
#define SG_PHYS_C_RAG_HWM   55

/* joint record offsets (physics_layout.h JO_*) */
#define SG_JOINT_FLOATS 64
#define SG_JOINT_ACTIVE 20
#define SG_JOINT_IMPULSE 26

#ifndef SG_PHYS_NO_BUFFERS
#  ifndef SG_PHYS_SET
#    define SG_PHYS_SET 0
#  endif
#  ifndef SG_PHYS_BINDING_BODIES
#    define SG_PHYS_BINDING_BODIES 9
#  endif
#  ifndef SG_PHYS_BINDING_STATE
#    define SG_PHYS_BINDING_STATE 10
#  endif
#  ifndef SG_PHYS_BINDING_CMDS
#    define SG_PHYS_BINDING_CMDS 11
#  endif
#  ifndef SG_PHYS_BINDING_CMD_RESULTS
#    define SG_PHYS_BINDING_CMD_RESULTS 12
#  endif
#  ifndef SG_PHYS_BINDING_QUERIES
#    define SG_PHYS_BINDING_QUERIES 13
#  endif
#  ifndef SG_PHYS_BINDING_RESULTS
#    define SG_PHYS_BINDING_RESULTS 14
#  endif
#  ifndef SG_PHYS_BINDING_JOINTS
#    define SG_PHYS_BINDING_JOINTS 15
#  endif

layout(std430, set = SG_PHYS_SET, binding = SG_PHYS_BINDING_BODIES) readonly buffer SgPhysBodies { SgBody sg_bodies[]; };
layout(std430, set = SG_PHYS_SET, binding = SG_PHYS_BINDING_STATE) readonly buffer SgPhysState { uint sg_phys_counters[]; };
layout(std430, set = SG_PHYS_SET, binding = SG_PHYS_BINDING_CMDS) buffer SgPhysCmds {
    uint sg_phys_cmd_count;      /* atomically incremented by writers, reset by the step */
    uint sg_phys_cmd_capacity;
    uint sg_phys_cmd_dropped;
    uint sg_phys_cmd_generation; /* +1 per applied batch */
    SgPhysCmd sg_phys_cmds[];
};
layout(std430, set = SG_PHYS_SET, binding = SG_PHYS_BINDING_CMD_RESULTS) readonly buffer SgPhysCmdResults { uvec4 sg_phys_cmd_results[]; };
layout(std430, set = SG_PHYS_SET, binding = SG_PHYS_BINDING_QUERIES) buffer SgPhysQueries {
    uint sg_phys_query_count;
    uint sg_phys_query_capacity;
    uint sg_phys_query_dropped;
    uint sg_phys_query_generation;
    SgPhysQuery sg_phys_queries[];
};
layout(std430, set = SG_PHYS_SET, binding = SG_PHYS_BINDING_RESULTS) readonly buffer SgPhysResults { SgPhysResult sg_phys_results[]; };
layout(std430, set = SG_PHYS_SET, binding = SG_PHYS_BINDING_JOINTS) readonly buffer SgPhysJoints { float sg_joints[]; };

/* ------------------------------------------------------------------ body state */
uint  sgBodyCount()                { return sg_phys_counters[SG_PHYS_C_HWM]; }   /* slots [0, n) may be alive (not the ragdoll pool) */
/* ragdoll parts live in a pool above the live bodies: slots [sgRagdollBodyBase(), + sgRagdollBodyCount()) may be alive
   (the span covers the pool blocks in use; 0 while no ragdoll is limp) */
uint  sgRagdollBodyBase()          { uint l = sg_phys_counters[SG_PHYS_C_ALLOC_LIMIT]; return l != 0u ? l - 1u : sgBodyCount(); }
uint  sgRagdollBodyCount()         { return sg_phys_counters[SG_PHYS_C_ALLOC_LIMIT] != 0u ? sg_phys_counters[SG_PHYS_C_RAG_HWM] : 0u; }
/* every slot that may be alive, ragdoll parts included: for (t < sgAllBodyCount()) { uint b = sgAllBody(t); ... } */
uint  sgAllBodyCount()             { return sgBodyCount() + sgRagdollBodyCount(); }
uint  sgAllBody(uint t)            { uint n = sgBodyCount(); return t < n ? t : sgRagdollBodyBase() + (t - n); }
uint  sgBodyAliveCount()           { return sg_phys_counters[SG_PHYS_C_ALIVE]; }
uint  sgBodyAwakeCount()           { return sg_phys_counters[SG_PHYS_C_AWAKE]; }
uint  sgContactCount()             { return sg_phys_counters[SG_PHYS_C_CONTACTS]; }
uint  sgPhysicsStep()              { return sg_phys_counters[SG_PHYS_C_STEP]; }
int   sgBodyType(uint i)           { return int(sg_bodies[i].posType.w); }
bool  sgBodyAlive(uint i)          { return (i < sgBodyCount() || i - sgRagdollBodyBase() < sgRagdollBodyCount()) && sg_bodies[i].posType.w >= 0.0; }
uint  sgBodyShape(uint i)          { return uint(sg_bodies[i].velShape.w); }
vec3  sgBodyPosition(uint i)       { return sg_bodies[i].posType.xyz; }
vec4  sgBodyRotation(uint i)       { return sg_bodies[i].rot; }
vec3  sgBodyVelocity(uint i)       { return sg_bodies[i].velShape.xyz; }
vec3  sgBodyAngularVelocity(uint i){ return sg_bodies[i].angVelSleep.xyz; }
vec3  sgBodyDims(uint i)           { return sg_bodies[i].dimsFlags.xyz; }
uint  sgBodyFlags(uint i)          { return floatBitsToUint(sg_bodies[i].dimsFlags.w); }
uint  sgBodyUser(uint i)           { return floatBitsToUint(sg_bodies[i].torqueUser.w); }
uint  sgBodyGeneration(uint i)     { return floatBitsToUint(sg_bodies[i].misc.x); }
float sgBodyMass(uint i)           { float im = sg_bodies[i].dposInvMass.w; return im > 0.0 ? 1.0 / im : 0.0; }
/* scene / editor entity id of a body (0 = none, e.g. bodies spawned from shaders) */
uint  sgBodyEntity(uint i)         { return floatBitsToUint(sg_bodies[i].ktPosEntity.w); }
/* body of a scene / editor entity (SG_NONE if it has none or it was destroyed): hash map in the counters buffer */
#define SG_PHYS_EMAP       64
#define SG_PHYS_EMAP_PAIRS 68
uint  sgFindBody(uint entityId)
{
    uint cap = sg_phys_counters[SG_PHYS_EMAP];
    if (entityId == 0u || cap == 0u) return SG_NONE;
    uint mask = cap - 1u;
    uint h = (entityId * 2654435761u) & mask;
    for (uint k = 0u; k < cap; k++, h = (h + 1u) & mask) {
        uint id = sg_phys_counters[SG_PHYS_EMAP_PAIRS + h * 2u];
        if (id == 0u) return SG_NONE;
        if (id == entityId) {
            uint b = sg_phys_counters[SG_PHYS_EMAP_PAIRS + h * 2u + 1u];
            return sgBodyAlive(b) && sgBodyEntity(b) == entityId ? b : SG_NONE;
        }
    }
    return SG_NONE;
}
float sgBodyInvMass(uint i)        { return sg_bodies[i].dposInvMass.w; }
float sgBodySleepCounter(uint i)   { return sg_bodies[i].angVelSleep.w; }
/* velocity of a world point attached to the body */
vec3  sgBodyPointVelocity(uint i, vec3 p) { return sgBodyVelocity(i) + cross(sgBodyAngularVelocity(i), p - sgBodyPosition(i)); }

vec3 sgPhysRotate(vec4 q, vec3 v)    { vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
vec3 sgPhysInvRotate(vec4 q, vec3 v) { return sgPhysRotate(vec4(-q.xyz, q.w), v); }
/* body local -> world */
vec3 sgBodyToWorld(uint i, vec3 local) { return sgBodyPosition(i) + sgPhysRotate(sgBodyRotation(i), local); }
vec3 sgBodyToLocal(uint i, vec3 world) { return sgPhysInvRotate(sgBodyRotation(i), world - sgBodyPosition(i)); }

/* ------------------------------------------------------------------ commands */
/* Appends a command; returns its slot (for sgPhysCmdResult next tick) or SG_NONE when the queue is full. */
uint sgPhysCommand(uint op, uint body, uint arg, uint user, vec4 a, vec4 b, vec4 c, vec4 d, vec4 e)
{
    uint k = atomicAdd(sg_phys_cmd_count, 1u);
    if (k >= sg_phys_cmd_capacity) { atomicAdd(sg_phys_cmd_dropped, 1u); return SG_NONE; }
    sg_phys_cmds[k] = SgPhysCmd(uvec4(op, body, arg, user), a, b, c, d, e);
    return k;
}
uint sgPhysCommand(uint op, uint body, vec4 a, vec4 b)
{
    return sgPhysCommand(op, body, 0u, 0u, a, b, vec4(0.0), vec4(0.0), vec4(0.0));
}
/* x = body (or joint) index, SG_NONE on failure; y = generation; z = opcode; w = user. Valid after the step. */
uvec4 sgPhysCmdResult(uint slot) { return sg_phys_cmd_results[slot]; }

/* Spawns a body. slot = body index to (re)use or SG_NONE to allocate one (read it with sgPhysCmdResult).
   density > 0 kg/m^3, or pass -mass (kg). For SG_SHAPE_MESH, dims.x = mesh id (static only). */
uint sgSpawnBodyEx(uint slot, int type, uint shape, vec3 pos, vec4 rot, vec3 dims, float density, float friction,
                   float restitution, vec3 linVel, vec3 angVel, float gravityScale, uint flags, uint group, uint user)
{
    uint arg = uint(max(type, 0)) | (shape << 4) | ((flags & 255u) << 8) | (group << 16);
    return sgPhysCommand(SG_PHYS_CMD_SPAWN, slot, arg, user, vec4(pos, density), rot, vec4(dims, friction),
                         vec4(linVel, restitution), vec4(angVel, gravityScale));
}
uint sgSpawnBody(int type, uint shape, vec3 pos, vec4 rot, vec3 dims, vec3 linVel, uint user)
{
    return sgSpawnBodyEx(SG_NONE, type, shape, pos, rot, dims, 1000.0, 0.6, 0.0, linVel, vec3(0.0), 1.0, 0u, 0u, user);
}
uint sgSpawnSphere(vec3 pos, float radius, vec3 linVel, uint user)
{
    return sgSpawnBody(SG_BODY_DYNAMIC, SG_SHAPE_SPHERE, pos, vec4(0, 0, 0, 1), vec3(radius), linVel, user);
}
uint sgSpawnBox(vec3 pos, vec4 rot, vec3 halfExtents, vec3 linVel, uint user)
{
    return sgSpawnBody(SG_BODY_DYNAMIC, SG_SHAPE_BOX, pos, rot, halfExtents, linVel, user);
}
uint sgDestroyBody(uint body)                         { return sgPhysCommand(SG_PHYS_CMD_DESTROY, body, vec4(0.0), vec4(0.0)); }
uint sgSetTransform(uint body, vec3 pos, vec4 rot)    { return sgPhysCommand(SG_PHYS_CMD_SET_TRANSFORM, body, vec4(pos, 0.0), rot); }
uint sgSetVelocity(uint body, vec3 lin, vec3 ang)     { return sgPhysCommand(SG_PHYS_CMD_SET_VELOCITY, body, vec4(lin, 0.0), vec4(ang, 0.0)); }
uint sgSetVelocity(uint body, vec3 lin)               { return sgSetVelocity(body, lin, sgBodyAngularVelocity(body)); }
/* impulse (N s) at a world point / at the centre of mass */
uint sgApplyImpulse(uint body, vec3 impulse, vec3 point) { return sgPhysCommand(SG_PHYS_CMD_APPLY_IMPULSE, body, vec4(impulse, 0.0), vec4(point, 0.0)); }
uint sgApplyImpulse(uint body, vec3 impulse)          { return sgPhysCommand(SG_PHYS_CMD_APPLY_IMPULSE, body, vec4(impulse, 0.0), vec4(0.0, 0.0, 0.0, 1.0)); }
uint sgApplyAngularImpulse(uint body, vec3 impulse)   { return sgPhysCommand(SG_PHYS_CMD_APPLY_ANG_IMPULSE, body, vec4(impulse, 0.0), vec4(0.0)); }
/* force (N) for the next step, at a world point / at the centre of mass */
uint sgApplyForce(uint body, vec3 force, vec3 point)  { return sgPhysCommand(SG_PHYS_CMD_APPLY_FORCE, body, vec4(force, 0.0), vec4(point, 0.0)); }
uint sgApplyForce(uint body, vec3 force)              { return sgPhysCommand(SG_PHYS_CMD_APPLY_FORCE, body, vec4(force, 0.0), vec4(0.0, 0.0, 0.0, 1.0)); }
uint sgApplyTorque(uint body, vec3 torque)            { return sgPhysCommand(SG_PHYS_CMD_APPLY_TORQUE, body, vec4(torque, 0.0), vec4(0.0)); }
/* Kinematic body: reach (pos, rot) at the end of this tick's step, pushing dynamic bodies on the way. One-shot:
   send it every tick while moving; without a new target the body stops exactly at the last one. */
uint sgSetKinematicTarget(uint body, vec3 pos, vec4 rot) { return sgPhysCommand(SG_PHYS_CMD_SET_KINEMATIC, body, vec4(pos, 0.0), rot); }
uint sgSetMaterial(uint body, float friction, float restitution, float gravityScale, float linDamp, float angDamp)
{
    return sgPhysCommand(SG_PHYS_CMD_SET_MATERIAL, body, vec4(friction, restitution, gravityScale, linDamp), vec4(angDamp, 0.0, 0.0, 0.0));
}
uint sgWakeBody(uint body)                            { return sgPhysCommand(SG_PHYS_CMD_WAKE, body, vec4(0.0), vec4(0.0)); }
uint sgWakeRegion(vec3 lo, vec3 hi)                   { return sgPhysCommand(SG_PHYS_CMD_WAKE, SG_NONE, vec4(lo, 0.0), vec4(hi, 0.0)); }
/* type change; density used when becoming dynamic (0 = keep the previous mass) */
uint sgSetBodyType(uint body, int type, float density)
{
    return sgPhysCommand(SG_PHYS_CMD_SET_TYPE, body, uint(max(type, 0)), 0u, vec4(density, 0.0, 0.0, 0.0), vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0));
}
/* bodies sharing a nonzero group never collide; filterBits = category (low 16 bits) | collide mask (high 16 bits) */
uint sgSetCollisionFilter(uint body, uint group, uint filterBits)
{
    return sgPhysCommand(SG_PHYS_CMD_SET_FILTER, body, group, 0u, vec4(uintBitsToFloat(filterBits), 0.0, 0.0, 0.0), vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0));
}
uint sgSetBodyFlags(uint body, uint setFlags, uint clearFlags)
{
    return sgPhysCommand(SG_PHYS_CMD_SET_FLAGS, body, setFlags, 0u, vec4(uintBitsToFloat(clearFlags), 0.0, 0.0, 0.0), vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0));
}

/* Spherical joint between bodies a and b at a world anchor (computed against the bodies' state at the start of
   the step, so bodies spawned in the same tick are fine). frame = world joint frame (x axis = twist axis).
   swing = cone half angle (0 = free), twist limits used when twistOn, breakSpeed 0 = unbreakable.
   slot = joint index or SG_NONE to allocate. Returns the command slot. */
uint sgCreateJointEx(uint slot, uint a, uint b, vec3 worldAnchor, vec4 worldFrame, float swing, bool twistOn,
                     float twistMin, float twistMax, float breakSpeed, uint user)
{
    float mode = 2.0 + (twistOn ? 1.0 : 0.0);
    return sgPhysCommand(SG_PHYS_CMD_CREATE_JOINT, slot, a, b, vec4(worldAnchor, swing), vec4(0.0, 0.0, 0.0, twistMin),
                         worldFrame, worldFrame, vec4(twistMax, mode, breakSpeed, uintBitsToFloat(user)));
}
uint sgCreateJoint(uint a, uint b, vec3 worldAnchor)
{
    return sgCreateJointEx(SG_NONE, a, b, worldAnchor, vec4(0, 0, 0, 1), 0.0, false, 0.0, 0.0, 0.0, 0u);
}
/* local-anchor variant: anchors and frames in each body's local space */
uint sgCreateJointLocal(uint slot, uint a, uint b, vec3 localA, vec3 localB, vec4 frameA, vec4 frameB, float swing,
                        bool twistOn, float twistMin, float twistMax, float breakSpeed, uint user)
{
    return sgPhysCommand(SG_PHYS_CMD_CREATE_JOINT, slot, a, b, vec4(localA, swing), vec4(localB, twistMin), frameA, frameB,
                         vec4(twistMax, twistOn ? 1.0 : 0.0, breakSpeed, uintBitsToFloat(user)));
}
uint sgDestroyJoint(uint joint)    { return sgPhysCommand(SG_PHYS_CMD_DESTROY_JOINT, joint, vec4(0.0), vec4(0.0)); }
bool sgJointActive(uint joint)     { return sg_joints[joint * SG_JOINT_FLOATS + SG_JOINT_ACTIVE] > 0.5; }
float sgJointImpulse(uint joint)   { return sg_joints[joint * SG_JOINT_FLOATS + SG_JOINT_IMPULSE]; }

/* ------------------------------------------------------------------ ragdolls
   slot = the scene instance slot of a skinned entity (as sgAnimPlay; sgSceneFindEntity(id)). Every skinned entity can go
   limp (a description from the scene / editor, or one generated from its skeleton). It starts from the current pose with
   the pose's motion as velocity, on this tick's physics step; the bones follow the bodies from the next frame on.
   Ragdoll bodies have user id = slot and collide with the world, never with their own ragdoll's parts. */
uint sgRagdollStart(uint slot)
{
    return sgPhysCommand(SG_PHYS_CMD_RAGDOLL, slot, SG_RAGDOLL_START, 0u, vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0));
}
/* impulse (N s) on the part nearest to the world point; starting an active ragdoll only applies the impulse */
uint sgRagdollStart(uint slot, vec3 impulse, vec3 point)
{
    return sgPhysCommand(SG_PHYS_CMD_RAGDOLL, slot, SG_RAGDOLL_START, 0u, vec4(impulse, 1.0), vec4(point, 1.0), vec4(0.0), vec4(0.0), vec4(0.0));
}
/* impulse at the root part's centre */
uint sgRagdollStart(uint slot, vec3 impulse)
{
    return sgPhysCommand(SG_PHYS_CMD_RAGDOLL, slot, SG_RAGDOLL_START, 0u, vec4(impulse, 1.0), vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0));
}
/* back to animation: the blend weight fades to 0 over fadeSeconds (0 = at once), then the bodies are removed */
uint sgRagdollStop(uint slot, float fadeSeconds)
{
    return sgPhysCommand(SG_PHYS_CMD_RAGDOLL, slot, SG_RAGDOLL_STOP, 0u, vec4(0.0), vec4(0.0), vec4(fadeSeconds, 0.0, 0.0, 0.0), vec4(0.0), vec4(0.0));
}
uint sgRagdollStop(uint slot) { return sgRagdollStop(slot, 0.0); }
/* ragdoll <-> animation blend of an active ragdoll: 1 = physics, 0 = animation (the bodies keep simulating) */
uint sgRagdollBlend(uint slot, float w)
{
    return sgPhysCommand(SG_PHYS_CMD_RAGDOLL, slot, SG_RAGDOLL_BLEND, 0u, vec4(0.0), vec4(0.0), vec4(w, 0.0, 0.0, 0.0), vec4(0.0), vec4(0.0));
}
/* true while the physics drives the bones (macro: expands where sgpu_scene.glsl's sgSkinOf exists) */
#define sgRagdollActive(slot) ((sgSkinOf(slot).flags & 8u) != 0u)

/* ------------------------------------------------------------------ queries */
/* Appends a query; returns its slot or SG_NONE. ignoreBody: excluded body (SG_NONE = none). categoryMask: only
   bodies whose category bits intersect it (0 = all). */
uint sgPhysQuery(uint type, uint ignoreBody, uint categoryMask, uint user, vec4 a, vec4 b, vec4 c)
{
    uint k = atomicAdd(sg_phys_query_count, 1u);
    if (k >= sg_phys_query_capacity) { atomicAdd(sg_phys_query_dropped, 1u); return SG_NONE; }
    sg_phys_queries[k] = SgPhysQuery(uvec4(type, ignoreBody, categoryMask, user), a, b, c);
    return k;
}
/* Explicit-slot variants: the request goes to query slot `slot` (< query capacity) so its result index is known
   up front (e.g. player * 3 + k). Slots nobody wrote this tick answer "no hit". Use a slot range that the atomic
   variants (sgRaycast ...) don't also use in the same tick. */
uint sgPhysQueryAt(uint slot, uint type, uint ignoreBody, uint categoryMask, uint user, vec4 a, vec4 b, vec4 c)
{
    if (slot >= sg_phys_query_capacity) return SG_NONE;
    atomicMax(sg_phys_query_count, slot + 1u);
    sg_phys_queries[slot] = SgPhysQuery(uvec4(type, ignoreBody, categoryMask, user), a, b, c);
    return slot;
}
uint sgRaycastAt(uint slot, vec3 origin, vec3 dir, float maxDist, uint ignoreBody)
{
    return sgPhysQueryAt(slot, SG_PHYS_QUERY_RAYCAST, ignoreBody, 0u, 0u, vec4(origin, maxDist), vec4(dir, 0.0), vec4(0.0));
}
uint sgSphereCastAt(uint slot, vec3 origin, vec3 dir, float maxDist, float radius, uint ignoreBody)
{
    return sgPhysQueryAt(slot, SG_PHYS_QUERY_SPHERE_CAST, ignoreBody, 0u, 0u, vec4(origin, maxDist), vec4(dir, radius), vec4(0.0));
}
uint sgSphereOverlapAt(uint slot, vec3 center, float radius, uint ignoreBody)
{
    return sgPhysQueryAt(slot, SG_PHYS_QUERY_SPHERE_OVERLAP, ignoreBody, 0u, 0u, vec4(center, radius), vec4(0.0), vec4(0.0));
}
uint sgRaycast(vec3 origin, vec3 dir, float maxDist, uint ignoreBody)
{
    return sgPhysQuery(SG_PHYS_QUERY_RAYCAST, ignoreBody, 0u, 0u, vec4(origin, maxDist), vec4(dir, 0.0), vec4(0.0));
}
uint sgRaycast(vec3 origin, vec3 dir, float maxDist) { return sgRaycast(origin, dir, maxDist, SG_NONE); }
uint sgSphereCast(vec3 origin, vec3 dir, float maxDist, float radius, uint ignoreBody)
{
    return sgPhysQuery(SG_PHYS_QUERY_SPHERE_CAST, ignoreBody, 0u, 0u, vec4(origin, maxDist), vec4(dir, radius), vec4(0.0));
}
uint sgSphereOverlap(vec3 center, float radius, uint ignoreBody)
{
    return sgPhysQuery(SG_PHYS_QUERY_SPHERE_OVERLAP, ignoreBody, 0u, 0u, vec4(center, radius), vec4(0.0), vec4(0.0));
}
uint sgBoxOverlap(vec3 center, vec3 halfExtents, vec4 rot, uint ignoreBody)
{
    return sgPhysQuery(SG_PHYS_QUERY_BOX_OVERLAP, ignoreBody, 0u, 0u, vec4(center, 0.0), vec4(halfExtents, 0.0), rot);
}

struct SgRayHit {
    bool  hit;
    uint  body;      /* SG_NONE when no hit */
    uint  user;      /* the body's user id */
    uint  feature;   /* triangle index for meshes */
    vec3  point;     /* hit point (ray) / sphere centre at impact (sphere cast) */
    vec3  normal;    /* surface normal at the hit */
    float fraction;  /* distance / maxDist */
    float distance;
};
SgRayHit sgRaycastResult(uint slot)
{
    SgPhysResult r = sg_phys_results[slot];
    return SgRayHit(r.head.x != 0u, r.head.y, r.head.z, r.head.w, r.a.xyz, r.b.xyz, r.a.w, r.b.w);
}
/* overlap results: total count (may exceed 8) and the first 8 bodies */
uint sgOverlapCount(uint slot)            { return sg_phys_results[slot].head.x; }
uint sgOverlapBody(uint slot, uint k)     { return k < 4u ? sg_phys_results[slot].ids0[k] : sg_phys_results[slot].ids1[k - 4u]; }

/* ------------------------------------------------------------------ s&box space
   Components written against s&box conventions (inches, +Z up, +X forward, +Y left) use these. Physics itself is
   meters / +Y up / -Z forward:  point (x, y, z)_sbox -> (-y, z, -x) * 0.0254;  quaternion (x, y, z, w) -> (-y, z, -x, w).
   Masses are kg in both. Linear quantities (positions, velocities, impulses kg*in/s, forces kg*in/s^2) scale by
   0.0254; angular velocities (rad/s) only change axes; torques / angular impulses scale by 0.0254^2. */
#define SG_SBOX_M 0.0254
vec3 sgSboxToWorld(vec3 p)     { return vec3(-p.y, p.z, -p.x) * SG_SBOX_M; }   /* point / linear vector */
vec3 sgWorldToSbox(vec3 p)     { return vec3(-p.z, -p.x, p.y) / SG_SBOX_M; }
vec3 sgSboxDirToWorld(vec3 d)  { return vec3(-d.y, d.z, -d.x); }               /* unit directions, angular velocity */
vec3 sgWorldDirToSbox(vec3 d)  { return vec3(-d.z, -d.x, d.y); }
vec4 sgSboxQuatToWorld(vec4 q) { return vec4(-q.y, q.z, -q.x, q.w); }
vec4 sgWorldQuatToSbox(vec4 q) { return vec4(-q.z, -q.x, q.y, q.w); }
vec3 sgSboxExtentsToWorld(vec3 e) { return e.yzx * SG_SBOX_M; }               /* local box sizes: axes permute */

vec3 sgBodyPositionSbox(uint i)        { return sgWorldToSbox(sgBodyPosition(i)); }
vec4 sgBodyRotationSbox(uint i)        { return sgWorldQuatToSbox(sgBodyRotation(i)); }
vec3 sgBodyVelocitySbox(uint i)        { return sgWorldToSbox(sgBodyVelocity(i)); }
vec3 sgBodyAngularVelocitySbox(uint i) { return sgWorldDirToSbox(sgBodyAngularVelocity(i)); }

uint sgSetTransformSbox(uint body, vec3 pos, vec4 rot)       { return sgSetTransform(body, sgSboxToWorld(pos), sgSboxQuatToWorld(rot)); }
uint sgSetVelocitySbox(uint body, vec3 lin, vec3 ang)        { return sgSetVelocity(body, sgSboxToWorld(lin), sgSboxDirToWorld(ang)); }
uint sgApplyImpulseSbox(uint body, vec3 impulse, vec3 point) { return sgApplyImpulse(body, sgSboxToWorld(impulse), sgSboxToWorld(point)); }
uint sgApplyImpulseSbox(uint body, vec3 impulse)             { return sgApplyImpulse(body, sgSboxToWorld(impulse)); }
uint sgRagdollStartSbox(uint slot, vec3 impulse, vec3 point) { return sgRagdollStart(slot, sgSboxToWorld(impulse), sgSboxToWorld(point)); }
uint sgRagdollStartSbox(uint slot, vec3 impulse)             { return sgRagdollStart(slot, sgSboxToWorld(impulse)); }
uint sgApplyForceSbox(uint body, vec3 force, vec3 point)     { return sgApplyForce(body, sgSboxToWorld(force), sgSboxToWorld(point)); }
uint sgApplyForceSbox(uint body, vec3 force)                 { return sgApplyForce(body, sgSboxToWorld(force)); }
uint sgApplyTorqueSbox(uint body, vec3 torque)               { return sgApplyTorque(body, sgSboxDirToWorld(torque) * (SG_SBOX_M * SG_SBOX_M)); }
uint sgSetKinematicTargetSbox(uint body, vec3 pos, vec4 rot) { return sgSetKinematicTarget(body, sgSboxToWorld(pos), sgSboxQuatToWorld(rot)); }
/* half extents / radius / half height in inches */
uint sgSpawnBoxSbox(vec3 pos, vec4 rot, vec3 halfExtents, vec3 linVel, uint user)
{
    return sgSpawnBox(sgSboxToWorld(pos), sgSboxQuatToWorld(rot), sgSboxExtentsToWorld(halfExtents), sgSboxToWorld(linVel), user);
}
uint sgSpawnSphereSbox(vec3 pos, float radius, vec3 linVel, uint user)
{
    return sgSpawnSphere(sgSboxToWorld(pos), radius * SG_SBOX_M, sgSboxToWorld(linVel), user);
}
/* a box of any type with its mass (kg; <= 0 = water density), material and velocities (in/s, rad/s); returns the
   command slot (the body: sgPhysCmdResult(slot).x after the step) */
uint sgSpawnBoxSboxEx(int type, vec3 pos, vec4 rot, vec3 halfExtents, vec3 linVel, vec3 angVel, float mass, float friction,
                      float restitution, float gravityScale)
{
    return sgSpawnBodyEx(SG_NONE, type, SG_SHAPE_BOX, sgSboxToWorld(pos), sgSboxQuatToWorld(rot), sgSboxExtentsToWorld(halfExtents),
                         mass > 0.0 ? -mass : 1000.0, friction, restitution, sgSboxToWorld(linVel), sgSboxDirToWorld(angVel),
                         gravityScale, 0u, 0u, 0u);
}
uint sgRaycastSbox(vec3 origin, vec3 dir, float maxDist, uint ignoreBody)
{
    return sgRaycast(sgSboxToWorld(origin), sgSboxDirToWorld(dir), maxDist * SG_SBOX_M, ignoreBody);
}
uint sgRaycastAtSbox(uint slot, vec3 origin, vec3 dir, float maxDist, uint ignoreBody)
{
    return sgRaycastAt(slot, sgSboxToWorld(origin), sgSboxDirToWorld(dir), maxDist * SG_SBOX_M, ignoreBody);
}
uint sgSphereCastSbox(vec3 origin, vec3 dir, float maxDist, float radius, uint ignoreBody)
{
    return sgSphereCast(sgSboxToWorld(origin), sgSboxDirToWorld(dir), maxDist * SG_SBOX_M, radius * SG_SBOX_M, ignoreBody);
}
uint sgSphereCastAtSbox(uint slot, vec3 origin, vec3 dir, float maxDist, float radius, uint ignoreBody)
{
    return sgSphereCastAt(slot, sgSboxToWorld(origin), sgSboxDirToWorld(dir), maxDist * SG_SBOX_M, radius * SG_SBOX_M, ignoreBody);
}
uint sgSphereOverlapSbox(vec3 center, float radius, uint ignoreBody) { return sgSphereOverlap(sgSboxToWorld(center), radius * SG_SBOX_M, ignoreBody); }
uint sgBoxOverlapSbox(vec3 center, vec3 halfExtents, vec4 rot, uint ignoreBody)
{
    return sgBoxOverlap(sgSboxToWorld(center), sgSboxExtentsToWorld(halfExtents), sgSboxQuatToWorld(rot), ignoreBody);
}
/* hit point / normal / distance in s&box space */
SgRayHit sgRaycastResultSbox(uint slot)
{
    SgRayHit h = sgRaycastResult(slot);
    h.point = sgWorldToSbox(h.point);
    h.normal = sgWorldDirToSbox(h.normal);
    h.distance /= SG_SBOX_M;
    return h;
}

#endif /* SG_PHYS_NO_BUFFERS */
#endif
