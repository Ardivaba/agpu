/*
 * sgpu_components.glsl — runtime support for GPU components (src/components). Included by every generated component
 * program after the scene / physics GLSL. Component code works in s&box space: inches, X forward, Y left, Z up
 * (the numbers the s&box inspector shows); the scene and physics run in meters, +Y up. Conversion (one place):
 *   point     (x, y, z)_sbox -> (-y, z, -x) * 0.0254      quaternion (x, y, z, w) -> (-y, z, -x, w)
 *   scale     (x, y, z)_sbox -> (y, z, x)                 (scene meshes are already in meters)
 */
#ifndef SGPU_COMPONENTS_GLSL
#define SGPU_COMPONENTS_GLSL 1

#extension GL_EXT_buffer_reference : require
#extension GL_EXT_buffer_reference_uvec2 : require

#ifndef SG_NONE
#define SG_NONE 0xFFFFFFFFu
#endif

/* binding 24 (module range). Four global uvec4, then four per component type t (SG_COMP_TABLE_BASE + 4t + k):
     sg_comp_table[0]       = message inbox being written (address lo, hi, capacity in records, 0)   ([Message] / [Rpc])
     sg_comp_table[1]       = message inbox being applied this tick (lo, hi, capacity, 0)
     sg_comp_table[2]       = outgoing RPC ring (lo, hi, capacity, 0); read back and shipped by the net module
     sg_comp_table[3]       = RPC records received over the net for this tick (lo, hi, count, 0)
     sg_comp_table[4+4t]    = (instances address lo, hi, instance count, capacity)
     sg_comp_table[4+4t+1]  = (entity map address lo, hi, map pairs (power of two), 0)
     sg_comp_table[4+4t+2]  = ([Local] fields buffer lo, hi, [Buffer] blocks lo, hi): instance i's block at zw + i * block size
     sg_comp_table[4+4t+3]  = (message list heads lo, hi, place in the order of execution from 1, 0): one head
                               per instance, SG_NONE = empty */
#define SG_COMP_TABLE_BASE 4u
#ifndef SG_COMP_BINDING_TABLE
#define SG_COMP_BINDING_TABLE 24
#endif
layout(std430, set = 0, binding = SG_COMP_BINDING_TABLE) readonly buffer SgComponentTable { uvec4 sg_comp_table[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgCompMap { uint d[]; };

/* a + i * stride + off as a 64-bit device address (uvec2 lo, hi): instance i's block of a [Buffer] field */
uvec2 sgCompAddr(uvec2 a, uint i, uint stride, uint off)
{
    uint hi, lo, c0, c1;
    umulExtended(i, stride, hi, lo);
    lo = uaddCarry(lo, off, c0);
    uint x = uaddCarry(a.x, lo, c1);
    return uvec2(x, a.y + hi + c0 + c1);
}

/* GPU#'s frame invariants (gsc Unit.FrameSlots): the Prelude kernels write words of the components module's frame user
   buffer (its address in the table's global entries 0 and 1, .w); graphics programs read the same words from the scene's
   frame uniform buffer (sgFrameWord, comp_codegen.c), where they cost no registers. */
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgFrameUserW { uint d[]; };
void sgFrameWordSet(uint o, uint v)
{
    uvec2 a = uvec2(sg_comp_table[0].w, sg_comp_table[1].w);
    if (a.x != 0u || a.y != 0u) SgFrameUserW(a).d[o] = v;
}
/* compute programs load the frame invariants the Prelude computed for this stage (graphics ones read the uniform copy) */
uint sgFrameWordC(uint o)
{
    uvec2 a = uvec2(sg_comp_table[0].w, sg_comp_table[1].w);
    return SgFrameUserW(a).d[o];
}

/* instance header flags */
#define SG_COMP_ALIVE   1u
#define SG_COMP_ENABLED 2u
#define SG_COMP_STARTED 4u
#define SG_COMP_DESTROY 8u

/* entity id -> instance index (SG_NONE if the entity has no instance of type t) */
uint sgCompFind(uint t, uint entity)
{
    uvec4 m = sg_comp_table[SG_COMP_TABLE_BASE + 4u * t + 1u];
    uint n = m.z;
    if (n == 0u || entity == 0u) return SG_NONE;
    SgCompMap map = SgCompMap(m.xy);
    uint h = (entity * 2654435761u) & (n - 1u);
    for (uint i = 0u; i < n; i++) {
        uint k = map.d[h * 2u];
        if (k == entity) return map.d[h * 2u + 1u];
        if (k == 0u) return SG_NONE;
        h = (h + 1u) & (n - 1u);
    }
    return SG_NONE;
}

/* ------------------------------------------------------------------ messages ([Message] / [Rpc] functions)
 *
 * A send appends one 64-byte record to the inbox being written: w0 = target type << 16 | method id, w1 = target
 * entity, w2 = sending event << 28 | sender type << 16 | tick (or frame) tag, w3 = sender instance, w4 = sequence of
 * that sender, w5..w15 = packed arguments. Before the next tick the module swaps the inboxes, links every record of the
 * applied one into its target instance's list (heads in the table, next pointers after the records) and runs each
 * type's message program, one thread per target instance, which applies its messages in key order (w2, w3, w4). The
 * generated T_Send_M(entity, args) functions call sgMsgPost / sgRpcSend; component programs set the sender globals. */
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgCompMsgBuf { uint count; uint dropped; uint lost; uint pad; uint w[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgCompHeads { uint d[]; };
#define SG_MSG_WORDS 16u
#define SG_MSG_EVENT_EXTERNAL 6u   /* a send from a hand-written pass */
#define SG_RPC_ALL 0u
#define SG_RPC_OWNER 1u
#define SG_RPC_OTHERS 2u
#define SG_RPC_HOST 3u
uint _sgSendEvent = SG_MSG_EVENT_EXTERNAL;   /* component programs set these for the running instance */
uint _sgSendType = 0xFFFu;
uint _sgSendInst = SG_NONE;
uint _sgSendSeq = 0u;
int  _sgSendOwner = -1;                      /* the sender's [Owner] slot (-1 = none: the host controls it) */

uint _sgMsgAppend(uvec4 g, uint w0, uint entity, uint w2, uint w3, uint w4, uint a[11])
{
    if (g.z == 0u) return SG_NONE;
    SgCompMsgBuf b = SgCompMsgBuf(g.xy);
    uint i = atomicAdd(b.count, 1u);
    if (i >= g.z) { atomicAdd(b.dropped, 1u); return SG_NONE; }
    uint o = i * SG_MSG_WORDS;
    b.w[o] = w0; b.w[o + 1u] = entity; b.w[o + 2u] = w2; b.w[o + 3u] = w3 == SG_NONE ? i : w3; b.w[o + 4u] = w4;
    for (uint k = 0u; k < 11u; k++) b.w[o + 5u + k] = a[k];
    return i;
}
uint _sgMsgKey() { return (_sgSendEvent << 28) | ((_sgSendType & 0xFFFu) << 16) | (uint(_sgSendEvent == 2u ? iFrame : iTick) & 0xFFFFu); }
/* this machine, applied before the next tick */
void sgMsgPost(uint w0, uint entity, uint a[11])
{
    _sgMsgAppend(sg_comp_table[0], w0, entity, _sgMsgKey(), _sgSendInst, _sgSendSeq, a);
    _sgSendSeq++;
}
/* the machine controlling slot p: p itself when it is a connected client, else the host (0) */
int sgControllingSlot(int p) { return (p <= 0 || p >= sgPlayerCount() || !sgInput(p).connected) ? 0 : p; }
/* every machine runs the same gameplay: an RPC is emitted only by the machine controlling the sender */
bool sgRpcMayEmit() { return iNetRole == 0 || sgControllingSlot(_sgSendOwner) == iPlayer; }
void sgRpcSend(uint mode, int owner, uint w0, uint entity, uint a[11])
{
    if (!sgRpcMayEmit()) return;
    uint flags = mode & 0xFF000000u;   /* bit 24: unreliable (a datagram) */
    mode &= 0xFFu;
    int dest = sgControllingSlot(owner);
    bool here, there;
    if (iNetRole == 0) { here = mode != SG_RPC_OTHERS; there = false; }
    else {
        here = mode == SG_RPC_ALL || (mode == SG_RPC_OWNER && dest == iPlayer) || (mode == SG_RPC_HOST && iNetRole == 1);
        there = mode == SG_RPC_OTHERS || mode == SG_RPC_ALL || (mode == SG_RPC_OWNER && dest != iPlayer) || (mode == SG_RPC_HOST && iNetRole == 2);
    }
    if (here) _sgMsgAppend(sg_comp_table[0], w0, entity, _sgMsgKey(), _sgSendInst, _sgSendSeq, a);
    /* the net module routes by w2: bits 0-7 = mode, 8-15 = destination slot (Owner), 16-23 origin, 24 unreliable */
    if (there) _sgMsgAppend(sg_comp_table[2], w0, entity, mode | (uint(dest) << 8) | flags, _sgSendInst, _sgSendSeq, a);
    _sgSendSeq++;
}
/* messages lost since the start: inbox full (dropped) or no such target instance */
uint sgMessagesDropped()
{
    uint n = 0u;
    for (uint k = 0u; k < 2u; k++) { uvec4 g = sg_comp_table[k]; if (g.z != 0u) { SgCompMsgBuf b = SgCompMsgBuf(g.xy); n += b.dropped + b.lost; } }
    return n;
}

/* ------------------------------------------------------------------ s&box <-> internal space */

const float SG_INCH = 0.0254;
vec3 sgToSbox(vec3 p)          { return vec3(-p.z, -p.x, p.y) / SG_INCH; }
vec3 sgFromSbox(vec3 p)        { return vec3(-p.y, p.z, -p.x) * SG_INCH; }
vec3 sgDirToSbox(vec3 d)       { return vec3(-d.z, -d.x, d.y); }
vec3 sgDirFromSbox(vec3 d)     { return vec3(-d.y, d.z, -d.x); }
vec4 sgQuatToSbox(vec4 q)      { return vec4(-q.z, -q.x, q.y, q.w); }
vec4 sgQuatFromSbox(vec4 q)    { return vec4(-q.y, q.z, -q.x, q.w); }
vec3 sgScaleToSbox(vec3 s)     { return vec3(s.z, s.x, s.y); }
vec3 sgScaleFromSbox(vec3 s)   { return vec3(s.y, s.z, s.x); }

/* s&box-space quaternion helpers (same math as the scene ones; provided so component code reads naturally) */
vec4 sgRotationAxisAngle(vec3 axis, float degrees) { return vec4(normalize(axis) * sin(radians(degrees) * 0.5), cos(radians(degrees) * 0.5)); }
vec3 sgRotate(vec4 q, vec3 v) { vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
vec4 sgRotationMul(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
/* s&box Rotation.Forward / Left / Up of a rotation */
vec3 sgForward(vec4 q) { return sgRotate(q, vec3(1, 0, 0)); }
vec3 sgLeft(vec4 q)    { return sgRotate(q, vec3(0, 1, 0)); }
vec3 sgUp(vec4 q)      { return sgRotate(q, vec3(0, 0, 1)); }
/* rotation that looks along dir (s&box space, Z up) */
vec4 sgRotationLookAt(vec3 dir)
{
    vec3 f = normalize(dir);
    vec3 l = cross(vec3(0, 0, 1), f);
    if (dot(l, l) < 1e-8) l = vec3(0, 1, 0);
    l = normalize(l);
    vec3 u = cross(f, l);
    mat3 m = mat3(f, l, u);   /* columns: local X (forward), Y (left), Z (up) */
    float tr = m[0][0] + m[1][1] + m[2][2];
    vec4 q;
    if (tr > 0.0) { float s = sqrt(tr + 1.0) * 2.0; q = vec4((m[1][2] - m[2][1]) / s, (m[2][0] - m[0][2]) / s, (m[0][1] - m[1][0]) / s, 0.25 * s); }
    else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { float s = sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2.0; q = vec4(0.25 * s, (m[1][0] + m[0][1]) / s, (m[2][0] + m[0][2]) / s, (m[1][2] - m[2][1]) / s); }
    else if (m[1][1] > m[2][2]) { float s = sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2.0; q = vec4((m[1][0] + m[0][1]) / s, 0.25 * s, (m[2][1] + m[1][2]) / s, (m[2][0] - m[0][2]) / s); }
    else { float s = sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2.0; q = vec4((m[2][0] + m[0][2]) / s, (m[2][1] + m[1][2]) / s, 0.25 * s, (m[0][1] - m[1][0]) / s); }
    return normalize(q);
}

/* ------------------------------------------------------------------ other entities' transforms (s&box space) */
#ifdef SGPU_SCENE_GLSL
uint sgEntitySlot(uint entity) { return sgSceneFindEntity(entity); }
bool sgEntityExists(uint entity) { return sgSceneFindEntity(entity) != SG_NONE; }
vec3 sgEntityPosition(uint entity) { uint s = sgSceneFindEntity(entity); return s == SG_NONE ? vec3(0) : sgToSbox(sg_instances[s].position.xyz); }
vec4 sgEntityRotation(uint entity) { uint s = sgSceneFindEntity(entity); return s == SG_NONE ? vec4(0, 0, 0, 1) : sgQuatToSbox(sg_instances[s].rotation); }
vec3 sgEntityScale(uint entity)    { uint s = sgSceneFindEntity(entity); return s == SG_NONE ? vec3(1) : sgScaleToSbox(sg_instances[s].scale.xyz); }
void sgSetEntityPosition(uint entity, vec3 p) { uint s = sgSceneFindEntity(entity); if (s != SG_NONE) sg_instances[s].position.xyz = sgFromSbox(p); }
void sgSetEntityRotation(uint entity, vec4 q) { uint s = sgSceneFindEntity(entity); if (s != SG_NONE) sg_instances[s].rotation = sgQuatFromSbox(q); }
void sgSetEntityVisible(uint entity, bool v)
{
    uint s = sgSceneFindEntity(entity);
    if (s == SG_NONE) return;
    if (v) sg_instances[s].flags |= SG_INSTANCE_VISIBLE; else sg_instances[s].flags &= ~SG_INSTANCE_VISIBLE;
}
/* The render material the entity is drawn with: a scene material index (0 = "default", then the scene file's
   "materials" in order), SG_NONE = the mesh's own. What it looks like only: the acoustic material is Acoustics.SetMaterial. */
void sgSetEntityMaterial(uint entity, uint material) { uint s = sgSceneFindEntity(entity); if (s != SG_NONE) sg_instances[s].material = material; }
uint sgEntityBody(uint entity) { uint s = sgSceneFindEntity(entity); return s == SG_NONE ? SG_NONE : sgSceneBody(s); }
/* The copies of the entity's copied virtual-geometry mesh that are live this frame (flag bits 16..31 = count + 1):
   only those are seeded and drawn (scene_vg_select.glsl sgVgLiveCopies). */
void sgSetEntityVirtualCopies(uint entity, int count)
{
    uint s = sgSceneFindEntity(entity);
    if (s == SG_NONE) return;
    uint c = uint(clamp(count, 0, 65534)) + 1u;
    sg_instances[s].flags = (sg_instances[s].flags & 0xFFFFu) | (c << 16u);
}
void sgSetEntityCurvedBounds(uint entity, bool enabled)
{
    uint s = sgSceneFindEntity(entity);
    if (s == SG_NONE) return;
    if (enabled) sg_instances[s].flags |= SG_INSTANCE_CURVED_BOUNDS;
    else sg_instances[s].flags &= ~SG_INSTANCE_CURVED_BOUNDS;
}

/* Drive the game camera from a component (s&box space: rot looks along its forward = +X with +Z up, like a
   CameraComponent's GameObject). near/far in inches. Call it every frame (OnUpdate) or tick. */
void sgSetCameraSbox(vec3 eye, vec4 rot, float fovDeg, float znear, float zfar)
{
    sgSetCamera(sgFromSbox(eye), normalize(sgQuatFromSbox(rot)), fovDeg, znear * SG_INCH, zfar * SG_INCH);
}
#endif

/* Physics in s&box space: shaders/physics/sgpu_physics.glsl provides sgBodyPositionSbox, sgBodyVelocitySbox,
   sgSboxToWorld, ... when the physics module is on (Body = this entity's body or SG_NONE). */

/* ---- deterministic randomness: integer hashes, bit for bit the same on every GPU, driver and API. A sin hash
   (fract(sin(x) * 43758.5)) is not: GPU sin of large arguments differs between drivers, which desyncs native and web
   runs or the machines of a net game. GPU#: Random.Hash / Float / Int / Direction / InSphere. */
uint sgHash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }   /* lowbias32 */
uint sgHash2(uint a, uint b) { return sgHash(a ^ (sgHash(b) + 0x9e3779b9u + (a << 6) + (a >> 2))); }
float sgRandom(uint seed) { return float(sgHash(seed) >> 8) * (1.0 / 16777216.0); }                 /* [0, 1), exact */
float sgRandomRange(uint seed, float lo, float hi) { return lo + (hi - lo) * sgRandom(seed); }
int sgRandomInt(uint seed, int lo, int hiExclusive) { uint n = uint(max(hiExclusive - lo, 1)); return lo + int(sgHash(seed) % n); }
vec3 sgRandomDirection(uint seed)
{
    float z = 1.0 - 2.0 * sgRandom(seed), a = 6.2831853 * sgRandom(sgHash2(seed, 1u));
    float r = sqrt(max(0.0, 1.0 - z * z));
    return vec3(r * cos(a), r * sin(a), z);
}
vec3 sgRandomInSphere(uint seed) { return sgRandomDirection(seed) * pow(sgRandom(sgHash2(seed, 2u)), 1.0 / 3.0); }

/* ---- collisions (s&box space).
 void OnCollisionStart(SgCollision c) / OnCollisionStop(SgCollision c) in a component
   are delivered like messages before the next tick (comp_collide_code); the contact list of the last physics step is
   walked with sgContactFirst/Next/At (physics_layout.h "contact events"; on while some type listens or uses them). */
struct SgCollisionSource { uint gameObject; uint body; };   /* entity id (0 = none: a GPU-spawned body), body slot */
struct SgCollisionContact {
    vec3  point;     /* world position (inches) */
    vec3  normal;    /* unit, from self towards other */
    float speed;     /* approach speed along the normal when the step began (inches/s, >= 0) */
    float impulse;   /* the normal impulse the step applied between the two (kg inch/s) */
};
struct SgCollision { SgCollisionSource self; SgCollisionSource other; SgCollisionContact contact; };
SgCollision sgCollision(uint selfEntity, uint selfBody, uint otherEntity, uint otherBody, vec3 point, vec3 normal, float speed, float impulse)
{
    SgCollision c;
    c.self = SgCollisionSource(selfEntity, selfBody);
    c.other = SgCollisionSource(otherEntity, otherBody);
    c.contact = SgCollisionContact(point, normal, speed, impulse);
    return c;
}
#define SG_CONTACTS_MAX_WALK 64u
#if defined(SGPU_PHYSICS_GLSL) && !defined(SG_PHYS_NO_BUFFERS)
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgPhysEvents { uint w[]; };
uvec2 _sgEvAddr() { return uvec2(sg_phys_counters[56], sg_phys_counters[57]); }   /* SGC_EV_ADDR_LO / HI */
/* the body's first contact record of the last step (SG_NONE: none, or events are off) */
uint sgContactFirst(uint body)
{
    uvec2 a = _sgEvAddr();
    if (body == SG_NONE || (a.x == 0u && a.y == 0u)) return SG_NONE;
    SgPhysEvents e = SgPhysEvents(a);
    if (body >= e.w[7]) return SG_NONE;                       /* EVH_BODY_CAP */
    return e.w[e.w[11] + body];                               /* EVH_O_HEADS */
}
uint sgContactNext(uint k, uint body)
{
    SgPhysEvents e = SgPhysEvents(_sgEvAddr());
    uint o = e.w[9] + k * 16u;                                /* EVH_O_CONTACTS, SGP_EV_CONTACT_WORDS */
    return e.w[o + (e.w[o] == body ? 13u : 14u)];
}
SgCollision sgContactAt(uint k, uint body)
{
    SgPhysEvents e = SgPhysEvents(_sgEvAddr());
    uint o = e.w[9] + k * 16u;
    bool lo = e.w[o] == body;
    vec3 p = sgWorldToSbox(vec3(uintBitsToFloat(e.w[o + 4u]), uintBitsToFloat(e.w[o + 5u]), uintBitsToFloat(e.w[o + 6u])));
    vec3 n = sgWorldDirToSbox(vec3(uintBitsToFloat(e.w[o + 7u]), uintBitsToFloat(e.w[o + 8u]), uintBitsToFloat(e.w[o + 9u])));
    return sgCollision(e.w[o + (lo ? 2u : 3u)], body, e.w[o + (lo ? 3u : 2u)], e.w[o + (lo ? 1u : 0u)], p, lo ? n : -n,
                       uintBitsToFloat(e.w[o + 10u]) / SG_SBOX_M, uintBitsToFloat(e.w[o + 11u]) / SG_SBOX_M);
}
#else
uint sgContactFirst(uint body) { return SG_NONE; }
uint sgContactNext(uint k, uint body) { return SG_NONE; }
SgCollision sgContactAt(uint k, uint body) { return sgCollision(0u, SG_NONE, 0u, SG_NONE, vec3(0.0), vec3(0.0), 0.0, 0.0); }
#endif
int sgContactCount(uint body)
{
    int n = 0;
    for (uint k = sgContactFirst(body); k != SG_NONE && n < int(SG_CONTACTS_MAX_WALK); k = sgContactNext(k, body)) n++;
    return n;
}

#endif /* SGPU_COMPONENTS_GLSL */
