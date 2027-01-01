/*
 * sgpu_anim.glsl — animation as code (docs/animation.md).
 *
 * A pose is a value: a component's `SgPoseRef Animate(uint sk, float dt)` builds one with ordinary function calls
 * (sample a clip, blend, layer through a bone mask, add, mirror, IK, inertialize, springs) and returns it; the engine
 * skins the mesh with it and publishes the bones to every other component in the same frame.
 *
 * ONE SOURCE, TWO BACK ENDS. Everything below "the library" is written in the subset of GLSL that
 * shaders/components/sgpu_cpu.hpp also compiles as C++ (no matrices, no array constructors, no swizzle arithmetic),
 * so a GpuComponent and a CpuComponent run the same code and agree within float noise. Only the small layer above it
 * differs: where a pose lives (a per-instance [Buffer] on the GPU, host memory on the CPU), where clips and joints are
 * read from, and how the final pose is handed over.
 *
 * SPACES. Poses are local joint transforms (parent space) in the skeleton's own units (metres, +Y up: the glTF's).
 * "Model space" below is the same units relative to the entity. Everything a component passes in or gets out
 * (targets, bone positions, root motion) is world space in s&box units (inches, X forward, Y left, Z up), like every
 * other component API; the conversions are done here.
 *
 * A pose handle (SgPoseRef) names one of SG_ANIM_POSES scratch poses of this instance, handed out in order by the
 * calls that make a NEW pose (saSample, saRest, saCopy, saCurrent). Every other operation writes its result into its
 * first operand and returns it. Scratch is per frame: handles are not kept across frames.
 */
#ifndef SGPU_ANIM_GLSL
#define SGPU_ANIM_GLSL

#if !defined(SGPU_CPU) || defined(SGPU_CPU_JS)
#ifndef SGPU_CPU
#include "sgpu_gsharp.glsl"   /* SgBoneXf, and the bone readers every component program has */
#else
/* the web's CPU back end (below): the page translates this file to JavaScript with the component (translate.js) */
struct SgBoneXf { vec3 position; vec4 rotation; };
struct SgClip { uint frameFirst; uint frameCount; uint jointCount; uint flags; float fps; float duration; uint skeleton; uint nameHash; };
#endif
struct SaXf { vec3 t; vec4 r; vec3 s; };                 /* a transform: translation, rotation (quaternion xyzw), scale */
struct SgPoseRef { int slot; };                          /* a scratch pose of this instance (-1: none) */
struct SgBoneMask { uint lo; uint hi; float inside; float outside; };   /* a bone's subtree: weight inside / outside */
struct SgRootMotion { vec3 position; vec4 rotation; };   /* movement of the root joint over a time span (entity-local, s&box units) */
/* a motion-matching query and its best match so far (saMotionQuery / saMotionSearch) */
struct SgMotionMatch { vec3 footL; vec3 footR; vec3 at1; vec3 at2; vec3 at3; uint boneL; uint boneR; uint clip; float time; float cost; };
#else
/* the same in C++ (constructors: GLSL builds structs with T(...)) */
struct SaXf { vec3 t; vec4 r; vec3 s; SaXf() : r(0.0, 0.0, 0.0, 1.0), s(1.0) {} SaXf(vec3 a, vec4 b, vec3 c) : t(a), r(b), s(c) {} };
struct SgPoseRef { int slot; SgPoseRef() : slot(-1) {} explicit SgPoseRef(int a) : slot(a) {} };
struct SgBoneMask { uint lo; uint hi; float inside; float outside; SgBoneMask() : lo(0u), hi(0u), inside(0.0), outside(0.0) {} SgBoneMask(uint a, uint b, float c, float d) : lo(a), hi(b), inside(c), outside(d) {} };
struct SgRootMotion { vec3 position; vec4 rotation; SgRootMotion() : rotation(0.0, 0.0, 0.0, 1.0) {} SgRootMotion(vec3 a, vec4 b) : position(a), rotation(b) {} };
struct SgMotionMatch {
    vec3 footL; vec3 footR; vec3 at1; vec3 at2; vec3 at3; uint boneL; uint boneR; uint clip; float time; float cost;
    SgMotionMatch() : boneL(0u), boneR(0u), clip(0xFFFFFFFFu), time(0.0), cost(0.0) {}
    SgMotionMatch(vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, uint f, uint g, uint h, float i, float j) : footL(a), footR(b), at1(c), at2(d), at3(e), boneL(f), boneR(g), clip(h), time(i), cost(j) {}
};
struct SgBoneXf { vec3 position; vec4 rotation; SgBoneXf() : rotation(0.0, 0.0, 0.0, 1.0) {} SgBoneXf(vec3 a, vec4 b) : position(a), rotation(b) {} };
struct SgClip {
    uint frameFirst; uint frameCount; uint jointCount; uint flags; float fps; float duration; uint skeleton; uint nameHash;
    SgClip() : frameFirst(0u), frameCount(0u), jointCount(0u), flags(0u), fps(0.0), duration(0.0), skeleton(0xFFFFFFFFu), nameHash(0u) {}
    SgClip(uint a, uint b, uint c, uint d, float e, float f, uint g, uint h) : frameFirst(a), frameCount(b), jointCount(c), flags(d), fps(e), duration(f), skeleton(g), nameHash(h) {}
};
#endif

#define SA_OP_SAMPLE   1u
#define SA_OP_BLEND    2u
#define SA_OP_LAYER    3u
#define SA_OP_ADD      4u
#define SA_OP_TWOBONE  5u
#define SA_OP_LOOKAT   6u
#define SA_OP_CHAIN    7u
#define SA_OP_INERTIAL 8u
#define SA_OP_REST     9u
#define SA_OP_COPY     10u
#define SA_OP_MIRROR   11u
#define SA_OP_SPRING   12u
#define SA_OP_RAGDOLL  13u
#define SA_OP_COMMIT   14u
#define SA_OP_FOOT     15u
#define SA_OP_LOCKROOT 16u
#define SA_OP_CURRENT  17u
#define SA_OP_ADDITIVE 18u
#define SA_OP_BONE     19u
#define SA_OP_OVERFLOW 20u   /* more scratch poses asked for than [Animation( Poses = n )] gives (not a node: a flag) */

#define SA_KEEP_HEAD 4u    /* vec4s before the per-joint records of the kept state */
#define SA_KEEP_JOINT 10u  /* vec4s per joint: inertial offsets (4), last output (2), its velocity (2), spring (2) */
#define SA_OP_POLE     127u  /* a second point of the call before it (a pole) */
/* the debug record of the last Animate: word 0 = count, then 8 words per call: op | pose << 8 | other << 16, an id
   (clip, joint, key, mask), weight, a value, a world point (metres, the scene's units; the call's target), spare */
#define SA_DBG_WORDS 512u

/* ================================================================== math both back ends share */

const float SA_INCH = 0.0254;
vec3 _saToSbox(vec3 p)     { return vec3(-p.z, -p.x, p.y) / SA_INCH; }
vec3 _saFromSbox(vec3 p)   { return vec3(-p.y, p.z, -p.x) * SA_INCH; }
vec3 _saDirToSbox(vec3 d)  { return vec3(-d.z, -d.x, d.y); }
vec3 _saDirFromSbox(vec3 d) { return vec3(-d.y, d.z, -d.x); }
vec4 _saQToSbox(vec4 q)    { return vec4(-q.z, -q.x, q.y, q.w); }
vec4 _saQFromSbox(vec4 q)  { return vec4(-q.y, q.z, -q.x, q.w); }

vec3 _saRot(vec4 q, vec3 v)
{
    vec3 u = vec3(q.x, q.y, q.z);
    vec3 t = 2.0 * cross(u, v);
    return v + q.w * t + cross(u, t);
}
vec4 _saQMul(vec4 a, vec4 b)
{
    vec3 av = vec3(a.x, a.y, a.z);
    vec3 bv = vec3(b.x, b.y, b.z);
    vec3 v = a.w * bv + b.w * av + cross(av, bv);
    return vec4(v.x, v.y, v.z, a.w * b.w - dot(av, bv));
}
vec4 _saQConj(vec4 q) { return vec4(-q.x, -q.y, -q.z, q.w); }
vec4 _saQNorm(vec4 q)
{
    float l = sqrt(dot(q, q));
    if (l < 1e-12) return vec4(0.0, 0.0, 0.0, 1.0);
    return q / l;
}
vec4 _saQAxisAngle(vec3 axis, float radians_)
{
    float l = length(axis);
    if (l < 1e-12) return vec4(0.0, 0.0, 0.0, 1.0);
    vec3 v = axis * (sin(radians_ * 0.5) / l);
    return vec4(v.x, v.y, v.z, cos(radians_ * 0.5));
}
/* shortest-arc blend (normalized lerp): what clip sampling and every blend here uses */
vec4 _saQLerp(vec4 a, vec4 b, float w)
{
    float d = dot(a, b);
    vec4 bb = b;
    if (d < 0.0) bb = -b;
    return _saQNorm(a + (bb - a) * w);
}
/* the rotation that turns unit vector a onto unit vector b */
vec4 _saQFromTo(vec3 a, vec3 b)
{
    float d = dot(a, b);
    if (d > 0.999999) return vec4(0.0, 0.0, 0.0, 1.0);
    if (d < -0.999999) {
        vec3 o = abs(a.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 ax = normalize(cross(a, o));
        return vec4(ax.x, ax.y, ax.z, 0.0);
    }
    vec3 c = cross(a, b);
    return _saQNorm(vec4(c.x, c.y, c.z, 1.0 + d));
}
/* a rotation as axis * angle (radians) and back: what the inertial offsets and velocities are kept as */
vec3 _saQToVec(vec4 q)
{
    vec4 p = q;
    if (p.w < 0.0) p = -p;
    vec3 v = vec3(p.x, p.y, p.z);
    float l = length(v);
    if (l < 1e-7) return v * 2.0;
    return v * (2.0 * atan(l, p.w) / l);
}
vec4 _saQFromVec(vec3 v)
{
    float a = length(v);
    if (a < 1e-7) return _saQNorm(vec4(v.x * 0.5, v.y * 0.5, v.z * 0.5, 1.0));
    vec3 u = v * (sin(a * 0.5) / a);
    return vec4(u.x, u.y, u.z, cos(a * 0.5));
}
vec3 _saSafeNorm(vec3 v, vec3 fallback)
{
    float l = length(v);
    if (l < 1e-9) return fallback;
    return v / l;
}

SaXf _saIdentity() { return SaXf(vec3(0.0), vec4(0.0, 0.0, 0.0, 1.0), vec3(1.0)); }
/* parent * child */
SaXf _saMul(SaXf a, SaXf b) { return SaXf(a.t + _saRot(a.r, a.s * b.t), _saQMul(a.r, b.r), a.s * b.s); }
SaXf _saMix(SaXf a, SaXf b, float w) { return SaXf(a.t + (b.t - a.t) * w, _saQLerp(a.r, b.r, w), a.s + (b.s - a.s) * w); }
/* ================================================================== the back end: GPU */
#ifndef SGPU_CPU

#ifndef SG_ANIM_JOINTS
#define SG_ANIM_JOINTS 96
#endif
#ifndef SG_ANIM_POSES
#define SG_ANIM_POSES 8
#endif

uint _saSlot = SG_NONE;    /* the scene instance being animated */
uint _saPal = 0u;          /* its first palette entry */
uint _saN = 0u;            /* joints (clamped to SG_ANIM_JOINTS) */
uint _saJF = 0u;           /* first record of its skeleton in the joint table */
uint _saSkel = 0u;
uint _saRig = 0u;
uint _saFlags = 0u;
vec3 _saET = vec3(0.0);    /* the entity's transform (metres) */
vec4 _saER = vec4(0.0, 0.0, 0.0, 1.0);
vec3 _saES = vec3(1.0);
vec3 _saRT = vec3(0.0);    /* the transform above the skeleton's root joints */
vec4 _saRR = vec4(0.0, 0.0, 0.0, 1.0);
vec3 _saRS = vec3(1.0);
int  _saTop = 0;
uint _saDbgN = 0u;
float _saDt = 0.0;

/* The same buffers as SgSkinBuf, SgPoseBuf ... (sgpu_scene.glsl), under names of their own: through these an Animate
   touches the records of the GameObject it runs on and nothing else. The component scheduler knows them by name
   (comp_module.c sched_table) and lets the Animates of different GameObjects run at the same time. Never reach
   another one's bones through them. SgFrameBuf: the clips' keys, which nobody writes. */
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgOwnSkinBuf   { SgSkin d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgOwnAnimBuf   { SgAnim d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgOwnPoseBuf   { SgPose d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgOwnMat4Buf   { mat4 d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgOwnMotionBuf { SgBoneMotion d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgFrameBuf { SgPose d[]; };

int  saParent(uint j) { return SgJointInfoBuf(sg_skin_jointInfo).d[_saJF + j].parent; }
uint _saHash(uint j) { return SgJointInfoBuf(sg_skin_jointInfo).d[_saJF + j].nameHash; }
uint _saSpan(uint j) { return SgJointInfoBuf(sg_skin_jointInfo).d[_saJF + j].span; }
uint _saMirror(uint j) { return SgJointInfoBuf(sg_skin_jointInfo).d[_saJF + j].mirror; }
SaXf _saRest(uint j)
{
    SgJointInfoBuf b = SgJointInfoBuf(sg_skin_jointInfo);
    return SaXf(b.d[_saJF + j].restT.xyz, b.d[_saJF + j].restR, b.d[_saJF + j].restS.xyz);
}
uint _saClipCount() { return sg_skin_clipCount; }
SgClip _saClipAt(uint c) { return SgClipBuf(sg_skin_clips).d[c]; }
uint _saRigOf(uint skeleton) { return skeleton < sg_skin_skeletonCount ? SgSkeletonBuf(sg_skin_skeletons).d[skeleton].rig : SG_NONE; }
SaXf _saFrame(uint clip, SgClip c, uint frame, uint j)
{
    SgPose p = SgFrameBuf(sg_skin_frames).d[c.frameFirst + frame * c.jointCount + j];
    return SaXf(p.t.xyz, p.r, p.s.xyz);
}
SaXf _saGet(int p, uint j)
{
    uint o = (uint(p) * uint(SG_ANIM_JOINTS) + j) * 3u;
    return SaXf(sgAnimScratch[o].xyz, sgAnimScratch[o + 1u], sgAnimScratch[o + 2u].xyz);
}
void _saSet(int p, uint j, SaXf x)
{
    uint o = (uint(p) * uint(SG_ANIM_JOINTS) + j) * 3u;
    sgAnimScratch[o] = vec4(x.t, 0.0);
    sgAnimScratch[o + 1u] = x.r;
    sgAnimScratch[o + 2u] = vec4(x.s, 0.0);
}
vec4 _saKeep(uint i) { return sgAnimKeep[i]; }
void _saKeepSet(uint i, vec4 v) { sgAnimKeep[i] = v; }
/* the pose the mesh was last skinned with (the engine's pose buffer) */
SaXf _saCurrentLocal(uint j)
{
    SgPose p = SgOwnPoseBuf(sg_skin_pose).d[_saPal + j];
    return SaXf(p.t.xyz, p.r, p.s.xyz);
}
/* ---- the seam with the ragdoll (sgpu_scene.glsl SG_SKIN_CODE, SgRagdollBone, sg_skin_animTarget) */
bool _saRagUsed = false;
bool _saRagdolled() { return (_saFlags & SG_SKIN_RAGDOLL) != 0u; }
bool _saRagdollUsed() { return _saRagUsed; }
/* the simulated part of joint j in model space (false: none this tick, the animation stays) */
bool _saRagdollBone(uint j, out SaXf m)
{
    SgRagdollBone b = SgRagdollBoneBuf(sg_skin_ragdollPose).d[_saPal + j];
    m = SaXf(b.position.xyz, b.rotation, vec3(1.0));
    return b.position.w > 0.5 && dot(b.rotation, b.rotation) > 0.5;
}
void _saRagdollWeight(uint j, float w, float drive)
{
    SgOwnMotionBuf mb = SgOwnMotionBuf(sg_skin_motion);
    mb.d[_saPal + j].velocity.w = max(mb.d[_saPal + j].velocity.w, w);
    mb.d[_saPal + j].position.w = clamp(drive, 0.0, 1.0);
}
void _saDbg(uint op, int dst, int src, uint a, float w, float t)
{
    if (_saDbgN * 8u + 9u > SA_DBG_WORDS) return;
    uint o = 1u + _saDbgN * 8u;
    sgAnimDbg[o] = op | (uint(dst) & 0xFFu) << 8 | (uint(src) & 0xFFu) << 16;
    sgAnimDbg[o + 1u] = a;
    sgAnimDbg[o + 2u] = floatBitsToUint(w);
    sgAnimDbg[o + 3u] = floatBitsToUint(t);
    sgAnimDbg[o + 4u] = 0u; sgAnimDbg[o + 5u] = 0u; sgAnimDbg[o + 6u] = 0u; sgAnimDbg[o + 7u] = 0u;
    _saDbgN++;
}
/* the world point (metres) of the call just recorded */
void _saDbgWorld(vec3 w)
{
    if (_saDbgN == 0u) return;
    uint o = 1u + (_saDbgN - 1u) * 8u;
    sgAnimDbg[o + 4u] = floatBitsToUint(w.x); sgAnimDbg[o + 5u] = floatBitsToUint(w.y); sgAnimDbg[o + 6u] = floatBitsToUint(w.z);
    sgAnimDbg[o + 7u] = 1u;
}

mat4 _saMat(SaXf x)
{
    vec3 ax = sgQuatRotate(x.r, vec3(1, 0, 0)) * x.s.x, ay = sgQuatRotate(x.r, vec3(0, 1, 0)) * x.s.y, az = sgQuatRotate(x.r, vec3(0, 0, 1)) * x.s.z;
    return mat4(vec4(ax, 0), vec4(ay, 0), vec4(az, 0), vec4(x.t, 1));
}
/* Before the first ragdoll blend of a frame: the joints of pose p as animation alone gives them go to
   sg_skin_animTarget (what the ragdoll's drives and kinematic parts follow), and every joint's ragdoll weight
   starts at 0. */
void _saRagdollCapture(int p)
{
    if (_saRagUsed) return;
    _saRagUsed = true;
    SgOwnMat4Buf tb = SgOwnMat4Buf(sg_skin_animTarget);
    SgOwnMotionBuf mb = SgOwnMotionBuf(sg_skin_motion);
    mat4 root = SgSkeletonBuf(sg_skin_skeletons).d[_saSkel].root;
    for (uint j = 0u; j < _saN; j++) {
        int a = saParent(j);
        tb.d[_saPal + j] = (a < 0 ? root : tb.d[_saPal + uint(a)]) * _saMat(_saGet(p, j));
        mb.d[_saPal + j].velocity.w = 0.0;
        mb.d[_saPal + j].position.w = 0.0;
    }
}

/* Starts an Animate call for the skinned instance in slot. false: nothing to animate (no skin). */
bool saBegin(uint slot, float dt)
{
    _saSlot = SG_NONE; _saN = 0u; _saTop = 0; _saDbgN = 0u; _saDt = dt; _saRagUsed = false;
    if (slot == SG_NONE || slot >= sg_skin_capacity || slot >= uint(sg_instances.length())) return false;
    SgSkin k = SgOwnSkinBuf(sg_skin_skins).d[slot];
    if ((k.flags & SG_SKIN_SKINNED) == 0u || k.skeleton >= sg_skin_skeletonCount || k.jointCount == 0u) return false;
    SgSkeleton sk = SgSkeletonBuf(sg_skin_skeletons).d[k.skeleton];
    _saSlot = slot; _saPal = k.palette; _saN = min(min(k.jointCount, sk.jointCount), uint(SG_ANIM_JOINTS));
    _saJF = sk.jointFirst; _saSkel = k.skeleton; _saRig = sk.rig; _saFlags = k.flags;
    _saET = sg_instances[slot].position.xyz; _saER = sg_instances[slot].rotation; _saES = sg_instances[slot].scale.xyz;
    mat4 m = sk.root;
    _saRT = m[3].xyz;
    _saRS = vec3(length(m[0].xyz), length(m[1].xyz), length(m[2].xyz));
    /* (a root with rotation: the skeleton's own first joints usually carry it; kept exact for the common axis-aligned case) */
    mat3 r = mat3(m[0].xyz / max(_saRS.x, 1e-12), m[1].xyz / max(_saRS.y, 1e-12), m[2].xyz / max(_saRS.z, 1e-12));
    float tr = r[0][0] + r[1][1] + r[2][2];
    if (tr > 0.0) { float s = sqrt(tr + 1.0) * 2.0; _saRR = vec4((r[1][2] - r[2][1]) / s, (r[2][0] - r[0][2]) / s, (r[0][1] - r[1][0]) / s, 0.25 * s); }
    else if (r[0][0] > r[1][1] && r[0][0] > r[2][2]) { float s = sqrt(1.0 + r[0][0] - r[1][1] - r[2][2]) * 2.0; _saRR = vec4(0.25 * s, (r[1][0] + r[0][1]) / s, (r[2][0] + r[0][2]) / s, (r[1][2] - r[2][1]) / s); }
    else if (r[1][1] > r[2][2]) { float s = sqrt(1.0 + r[1][1] - r[0][0] - r[2][2]) * 2.0; _saRR = vec4((r[1][0] + r[0][1]) / s, 0.25 * s, (r[2][1] + r[1][2]) / s, (r[2][0] - r[0][2]) / s); }
    else { float s = sqrt(1.0 + r[2][2] - r[0][0] - r[1][1]) * 2.0; _saRR = vec4((r[2][0] + r[0][2]) / s, (r[2][1] + r[1][2]) / s, 0.25 * s, (r[0][1] - r[1][0]) / s); }
    _saRR = normalize(_saRR);
    return true;
}

/* Hands pose p to skinning and publishes the bones: the local pose (the engine's pose pass builds the skin matrices
   from it), the model-space joint matrices other programs read this frame (sgJointModel, Bones.World), and each
   joint's world position and velocity (Bones.Velocity). A ragdolled instance keeps the joints physics wrote. */
void _saCommit(int p)
{
    if (_saSlot == SG_NONE) return;
    SgOwnPoseBuf pb = SgOwnPoseBuf(sg_skin_pose);
    SgOwnMat4Buf jb = SgOwnMat4Buf(sg_skin_joints);
    SgOwnMat4Buf tb = SgOwnMat4Buf(sg_skin_animTarget);
    SgOwnMotionBuf mb = SgOwnMotionBuf(sg_skin_motion);
    SgInstance inst = sg_instances[_saSlot];
    mat4 root = SgSkeletonBuf(sg_skin_skeletons).d[_saSkel].root;
    /* joints gameplay set directly (sgSetJointModel, no ragdoll) stay as they are; a ragdoll's bodies came in through
       saRagdoll, so the palette is this pose either way */
    bool driven = (_saFlags & SG_SKIN_EXTERNAL) != 0u && (_saFlags & SG_SKIN_RAGDOLL) == 0u;
    bool started = _saKeep(0u).x > 0.5;
    float inv = _saDt > 1e-6 ? 1.0 / _saDt : 0.0;
    for (uint j = 0u; j < _saN; j++) {
        SaXf x = _saGet(p, j);
        mat4 m;
        pb.d[_saPal + j] = SgPose(vec4(x.t, 0.0), x.r, vec4(x.s, 0.0));
        if (driven) m = jb.d[_saPal + j];
        else {
            int a = saParent(j);
            m = (a < 0 ? root : jb.d[_saPal + uint(a)]) * _saMat(x);
            jb.d[_saPal + j] = m;
        }
        if (!_saRagUsed) tb.d[_saPal + j] = m;   /* (with a ragdoll blend the targets were captured before it) */
        vec3 w = sgInstancePoint(inst, m[3].xyz);
        vec3 before = mb.d[_saPal + j].position.xyz;
        /* the joint's ragdoll weight and drive strength of this frame (0, 0: its part follows the animation) */
        float rag = _saRagUsed ? mb.d[_saPal + j].velocity.w : 0.0;
        float drive = _saRagUsed ? mb.d[_saPal + j].position.w : 0.0;
        mb.d[_saPal + j] = SgBoneMotion(vec4(w, drive), vec4(started ? (w - before) * inv : vec3(0.0), rag));
    }
    /* the engine's own clip player would write over the pose: this instance is animated by code now */
    if (SgOwnAnimBuf(sg_skin_anim).d[_saSlot].clipA != SG_NONE) SgOwnAnimBuf(sg_skin_anim).d[_saSlot].clipA = SG_NONE;
    if ((_saFlags & SG_SKIN_CODE) == 0u) SgOwnSkinBuf(sg_skin_skins).d[_saSlot].flags = _saFlags | SG_SKIN_CODE;
    vec4 h = _saKeep(0u);
    _saKeepSet(0u, vec4(1.0, h.y, h.z, h.w));
    sgAnimDbg[0] = _saDbgN;
}
#endif /* !SGPU_CPU */

/* ================================================================== the back end: CPU (C++; sgpu_cpu.hpp) */
#if defined(SGPU_CPU) && !defined(SGPU_CPU_JS)
#define SG_ANIM_JOINTS 256
#define SG_ANIM_POSES 16
/* the host's records (src/scene/scene.h sg_scene_anim_inst / sg_scene_anim_clip, scene_internal.h gpu_joint_info) */
struct SgAnimJointC { int parent; uint nameHash; uint span; uint mirror; float inverseBind[16]; float restT[4]; float restR[4]; float restS[4]; };
struct SgAnimInstC { uint jointCount; uint skeleton; uint rig; uint clipCount; const SgAnimJointC* joints; float rootT[3]; float rootR[4]; float rootS[3]; float* keep; const float* current; uint* dbg; };
struct SgAnimClipC { uint frameCount; uint jointCount; uint flags; float fps; float duration; uint skeleton; uint nameHash; const float* frames; const char* name; };
struct SgAnimHost {
    void* ctx;
    bool (*begin)(void* ctx, uint entity, SgAnimInstC* inst);
    bool (*clip)(void* ctx, uint clip, SgAnimClipC* info);
    uint (*rig)(void* ctx, uint skeleton);
    void (*commit)(void* ctx, uint entity, const float* local12, uint joints, const float* entityTrs10, float dt);
    bool (*bone)(void* ctx, uint entity, uint nameHash, float* position3, float* rotation4, float* velocity3);
    bool (*entity)(void* ctx, uint entity, float* trs10);
};
static SgAnimHost* sg_anim_host = nullptr;
static SgAnimInstC _saInst;
static SaXf _saScratch[SG_ANIM_POSES * SG_ANIM_JOINTS];
static uint _saEntity = 0u;
static uint _saN = 0u;
static uint _saSkel = 0u;
static uint _saRig = 0u;
static vec3 _saET; static vec4 _saER; static vec3 _saES;
static vec3 _saRT; static vec4 _saRR; static vec3 _saRS;
static int  _saTop = 0;
static uint _saDbgN = 0u;
static float _saDt = 0.0;
static uint _saClipCached = 0xFFFFFFFFu;
static SgAnimClipC _saClipC;

inline int  saParent(uint j) { return _saInst.joints[j].parent; }
inline uint _saHash(uint j) { return _saInst.joints[j].nameHash; }
inline uint _saSpan(uint j) { return _saInst.joints[j].span; }
inline uint _saMirror(uint j) { return _saInst.joints[j].mirror; }
inline SaXf _saRest(uint j)
{
    const SgAnimJointC* k = _saInst.joints + j;
    return SaXf(vec3(k->restT[0], k->restT[1], k->restT[2]), vec4(k->restR[0], k->restR[1], k->restR[2], k->restR[3]), vec3(k->restS[0], k->restS[1], k->restS[2]));
}
inline uint _saClipCount() { return _saInst.clipCount; }
inline bool _saClipLoad(uint c)
{
    if (c == _saClipCached) return true;
    _saClipCached = 0xFFFFFFFFu;
    if (!sg_anim_host || !sg_anim_host->clip(sg_anim_host->ctx, c, &_saClipC)) return false;
    _saClipCached = c;
    return true;
}
inline SgClip _saClipAt(uint c)
{
    if (!_saClipLoad(c)) return SgClip(0u, 0u, 0u, 0u, 0.0, 0.0, 0xFFFFFFFFu, 0u);
    return SgClip(0u, _saClipC.frameCount, _saClipC.jointCount, _saClipC.flags, _saClipC.fps, _saClipC.duration, _saClipC.skeleton, _saClipC.nameHash);
}
inline uint _saRigOf(uint skeleton) { return sg_anim_host ? sg_anim_host->rig(sg_anim_host->ctx, skeleton) : 0xFFFFFFFFu; }
inline SaXf _saFromFloats(const float* f) { return SaXf(vec3(f[0], f[1], f[2]), vec4(f[4], f[5], f[6], f[7]), vec3(f[8], f[9], f[10])); }
inline SaXf _saFrame(uint clip, SgClip c, uint frame, uint j)
{
    if (!_saClipLoad(clip) || !_saClipC.frames) return _saIdentity();
    return _saFromFloats(_saClipC.frames + ((size_t)frame * c.jointCount + j) * 12);
}
inline SaXf _saGet(int p, uint j) { return _saScratch[(uint)p * SG_ANIM_JOINTS + j]; }
inline void _saSet(int p, uint j, SaXf x) { _saScratch[(uint)p * SG_ANIM_JOINTS + j] = x; }
inline vec4 _saKeep(uint i) { const float* k = _saInst.keep + (size_t)i * 4; return vec4(k[0], k[1], k[2], k[3]); }
inline void _saKeepSet(uint i, vec4 v) { float* k = _saInst.keep + (size_t)i * 4; k[0] = v.x; k[1] = v.y; k[2] = v.z; k[3] = v.w; }
inline SaXf _saCurrentLocal(uint j) { return _saFromFloats(_saInst.current + (size_t)j * 12); }
/* (no physics bodies on the CPU side: a ragdoll blend passes the pose through) */
inline bool _saRagdolled() { return false; }
inline bool _saRagdollUsed() { return true; }
inline bool _saRagdollBone(uint j, SaXf& m) { return false; }
inline void _saRagdollWeight(uint j, float w, float drive) {}
inline void _saRagdollCapture(int p) {}
inline void _saDbg(uint op, int dst, int src, uint a, float w, float t)
{
    if (!_saInst.dbg || _saDbgN * 8u + 9u > SA_DBG_WORDS) return;
    uint* o = _saInst.dbg + 1u + _saDbgN * 8u;
    o[0] = op | ((uint)dst & 0xFFu) << 8 | ((uint)src & 0xFFu) << 16;
    o[1] = a;
    o[2] = floatBitsToUint(w);
    o[3] = floatBitsToUint(t);
    o[4] = 0u; o[5] = 0u; o[6] = 0u; o[7] = 0u;
    _saDbgN++;
}
inline void _saDbgWorld(vec3 w)
{
    if (!_saInst.dbg || _saDbgN == 0u) return;
    uint* o = _saInst.dbg + 1u + (_saDbgN - 1u) * 8u;
    o[4] = floatBitsToUint(w.x); o[5] = floatBitsToUint(w.y); o[6] = floatBitsToUint(w.z); o[7] = 1u;
}
inline bool saBegin(uint entity, float dt)
{
    _saN = 0u; _saTop = 0; _saDbgN = 0u; _saDt = dt; _saEntity = entity; _saClipCached = 0xFFFFFFFFu;
    if (!sg_anim_host || !sg_anim_host->begin(sg_anim_host->ctx, entity, &_saInst)) return false;
    _saN = _saInst.jointCount < (uint)SG_ANIM_JOINTS ? _saInst.jointCount : (uint)SG_ANIM_JOINTS;
    _saSkel = _saInst.skeleton; _saRig = _saInst.rig;
    _saRT = vec3(_saInst.rootT[0], _saInst.rootT[1], _saInst.rootT[2]);
    _saRR = vec4(_saInst.rootR[0], _saInst.rootR[1], _saInst.rootR[2], _saInst.rootR[3]);
    _saRS = vec3(_saInst.rootS[0], _saInst.rootS[1], _saInst.rootS[2]);
    /* the component's transform (s&box units) is the entity's */
    vec3 ps = Position; vec4 rs = Rotation; vec3 ss = Scale;
    _saET = _saFromSbox(ps); _saER = _saQNorm(_saQFromSbox(rs)); _saES = vec3(ss.y, ss.z, ss.x);
    return _saN > 0u;
}
inline void _saCommit(int p)
{
    if (!sg_anim_host || _saN == 0u) return;
    static float local[SG_ANIM_JOINTS * 12];
    for (uint j = 0u; j < _saN; j++) {
        SaXf x = _saGet(p, j);
        float* f = local + (size_t)j * 12;
        f[0] = x.t.x; f[1] = x.t.y; f[2] = x.t.z; f[3] = 0.0;
        f[4] = x.r.x; f[5] = x.r.y; f[6] = x.r.z; f[7] = x.r.w;
        f[8] = x.s.x; f[9] = x.s.y; f[10] = x.s.z; f[11] = 0.0;
    }
    float trs[10] = { _saET.x, _saET.y, _saET.z, _saER.x, _saER.y, _saER.z, _saER.w, _saES.x, _saES.y, _saES.z };
    if (_saInst.dbg) _saInst.dbg[0] = _saDbgN;
    _saKeepSet(0u, vec4(1.0, 0.0, 0.0, 0.0));
    sg_anim_host->commit(sg_anim_host->ctx, _saEntity, local, _saN, trs, _saDt);
}
/* a clip of any skinned entity by name (outside Animate too): its looping length (s), or the duration with
   duration = true; 0 for an unknown clip or an entity without a skin */
inline float saClipLengthOf(uint entity, uint nameHash, bool duration)
{
    SgAnimInstC inst;
    if (!sg_anim_host || !sg_anim_host->begin(sg_anim_host->ctx, entity, &inst)) return 0.0;
    for (uint c = 0u; c < inst.clipCount; c++) {
        SgAnimClipC k;
        if (!sg_anim_host->clip(sg_anim_host->ctx, c, &k) || k.nameHash != nameHash || k.frameCount == 0u) continue;
        if (k.skeleton != inst.skeleton && sg_anim_host->rig(sg_anim_host->ctx, k.skeleton) != inst.rig) continue;
        if (!duration && (k.flags & 4u) != 0u && k.fps > 0.0) return float(k.frameCount) / k.fps;
        return k.duration;
    }
    return 0.0;
}
/* a bone of another entity: what a CPU component animated this frame (its Animate ran before, in execution order) or
   last frame; an entity animated on the GPU is not visible here (docs/animation.md, "Reading bones") */
inline SgBoneXf saBoneWorld(uint entity, uint nameHash)
{
    float t[3] = { 0.0, 0.0, 0.0 }; float q[4] = { 0.0, 0.0, 0.0, 1.0 };
    if (!sg_anim_host || !sg_anim_host->bone(sg_anim_host->ctx, entity, nameHash, t, q, nullptr)) return SgBoneXf(vec3(0.0), vec4(0.0, 0.0, 0.0, 1.0));
    return SgBoneXf(_saToSbox(vec3(t[0], t[1], t[2])), _saQToSbox(vec4(q[0], q[1], q[2], q[3])));
}
inline vec3 saBoneVelocity(uint entity, uint nameHash)
{
    float v[3] = { 0.0, 0.0, 0.0 };
    if (!sg_anim_host || !sg_anim_host->bone(sg_anim_host->ctx, entity, nameHash, nullptr, nullptr, v)) return vec3(0.0);
    return _saDirToSbox(vec3(v[0], v[1], v[2])) / SA_INCH;
}
/* another GameObject's transform, from the scene's CPU copy: where it was loaded or last put from the CPU (movement
   made on the GPU, physics included, is not seen here) */
inline bool _saEntityXf(uint entity, float* trs10) { return sg_anim_host && sg_anim_host->entity(sg_anim_host->ctx, entity, trs10); }
inline vec3 sgEntityPosition(uint entity) { float x[10]; if (!_saEntityXf(entity, x)) return vec3(0.0); return _saToSbox(vec3(x[0], x[1], x[2])); }
inline vec4 sgEntityRotation(uint entity) { float x[10]; if (!_saEntityXf(entity, x)) return vec4(0.0, 0.0, 0.0, 1.0); return _saQToSbox(vec4(x[3], x[4], x[5], x[6])); }
inline vec3 sgEntityScale(uint entity) { float x[10]; if (!_saEntityXf(entity, x)) return vec3(1.0); return vec3(x[9], x[7], x[8]); }
inline bool sgEntityExists(uint entity) { float x[10]; return _saEntityXf(entity, x); }
inline bool saBoneExists(uint entity, uint nameHash) { return sg_anim_host && sg_anim_host->bone(sg_anim_host->ctx, entity, nameHash, nullptr, nullptr, nullptr); }
#endif /* SGPU_CPU && !SGPU_CPU_JS */

/* ================================================================== the back end: CPU on the web (JavaScript)
   The page translates a CPU component to JavaScript (web/playground/cpu/translate.js), this library with it. The
   same host as natively (scene_anim.c through comp_cpu.c's anim host) is reached through the sga* built-ins of
   web/playground/cpu/lib.js, which read and write the wasm heap; the scratch poses live in the page. */
#ifdef SGPU_CPU_JS
#define SG_ANIM_JOINTS 256
#define SG_ANIM_POSES 16
uint _saEntity = 0u;
uint _saN = 0u;
uint _saSkel = 0u;
uint _saRig = 0u;
vec3 _saET = vec3(0.0); vec4 _saER = vec4(0.0, 0.0, 0.0, 1.0); vec3 _saES = vec3(1.0);
vec3 _saRT = vec3(0.0); vec4 _saRR = vec4(0.0, 0.0, 0.0, 1.0); vec3 _saRS = vec3(1.0);
int  _saTop = 0;
uint _saDbgN = 0u;
float _saDt = 0.0;

int  saParent(uint j) { return sgaParent(j); }
uint _saHash(uint j) { return sgaHash(j); }
uint _saSpan(uint j) { return sgaSpan(j); }
uint _saMirror(uint j) { return sgaMirror(j); }
SaXf _saRest(uint j) { return SaXf(sgaRestT(j), sgaRestR(j), sgaRestS(j)); }
uint _saClipCount() { return sgaClipCount(); }
SgClip _saClipAt(uint c)
{
    uvec4 u = sgaClipU(c);   /* frames, joints, flags, skeleton */
    vec2 f = sgaClipF(c);    /* fps, duration */
    return SgClip(0u, u.x, u.y, u.z, f.x, f.y, u.w, sgaClipHash(c));
}
uint _saRigOf(uint skeleton) { return sgaRig(skeleton); }
SaXf _saFrame(uint clip, SgClip c, uint frame, uint j) { return SaXf(sgaFrameT(clip, frame, j), sgaFrameR(clip, frame, j), sgaFrameS(clip, frame, j)); }
SaXf _saGet(int p, uint j) { uint i = uint(p) * uint(SG_ANIM_JOINTS) + j; return SaXf(sgaScratchT(i), sgaScratchR(i), sgaScratchS(i)); }
void _saSet(int p, uint j, SaXf x) { sgaScratchSet(uint(p) * uint(SG_ANIM_JOINTS) + j, x.t, x.r, x.s); }
vec4 _saKeep(uint i) { return sgaKeep(i); }
void _saKeepSet(uint i, vec4 v) { sgaKeepSet(i, v); }
SaXf _saCurrentLocal(uint j) { return SaXf(sgaCurrentT(j), sgaCurrentR(j), sgaCurrentS(j)); }
/* (no physics bodies on the CPU side: a ragdoll blend passes the pose through) */
bool _saRagdolled() { return false; }
bool _saRagdollUsed() { return true; }
bool _saRagdollBone(uint j, out SaXf m) { m = _saIdentity(); return false; }
void _saRagdollWeight(uint j, float w, float drive) {}
void _saRagdollCapture(int p) {}
void _saDbg(uint op, int dst, int src, uint a, float w, float t)
{
    if (_saDbgN * 8u + 9u > SA_DBG_WORDS) return;
    uint o = 1u + _saDbgN * 8u;
    sgaDbg(o, op | (uint(dst) & 0xFFu) << 8 | (uint(src) & 0xFFu) << 16);
    sgaDbg(o + 1u, a);
    sgaDbg(o + 2u, floatBitsToUint(w));
    sgaDbg(o + 3u, floatBitsToUint(t));
    sgaDbg(o + 4u, 0u); sgaDbg(o + 5u, 0u); sgaDbg(o + 6u, 0u); sgaDbg(o + 7u, 0u);
    _saDbgN++;
}
void _saDbgWorld(vec3 w)
{
    if (_saDbgN == 0u) return;
    uint o = 1u + (_saDbgN - 1u) * 8u;
    sgaDbg(o + 4u, floatBitsToUint(w.x)); sgaDbg(o + 5u, floatBitsToUint(w.y)); sgaDbg(o + 6u, floatBitsToUint(w.z)); sgaDbg(o + 7u, 1u);
}
bool saBegin(uint entity, float dt)
{
    _saN = 0u; _saTop = 0; _saDbgN = 0u; _saDt = dt; _saEntity = entity;
    if (!sgaBegin(entity)) return false;
    _saN = min(sgaJointCount(), uint(SG_ANIM_JOINTS));
    _saSkel = sgaSkeleton(); _saRig = sgaSelfRig();
    _saRT = sgaRootT(); _saRR = sgaRootR(); _saRS = sgaRootS();
    /* the component's transform (s&box units) is the entity's */
    vec3 ps = Position; vec4 rs = Rotation; vec3 ss = Scale;
    _saET = _saFromSbox(ps); _saER = _saQNorm(_saQFromSbox(rs)); _saES = vec3(ss.y, ss.z, ss.x);
    return _saN > 0u;
}
void _saCommit(int p)
{
    if (_saN == 0u) return;
    for (uint j = 0u; j < _saN; j++) { SaXf x = _saGet(p, j); sgaCommitJoint(j, x.t, x.r, x.s); }
    sgaDbg(0u, _saDbgN);
    _saKeepSet(0u, vec4(1.0, 0.0, 0.0, 0.0));
    sgaCommit(_saEntity, _saN, _saET, _saER, _saES, _saDt);
}
float saClipLengthOf(uint entity, uint nameHash, bool duration) { return sgaClipLengthOf(entity, nameHash, duration); }
SgBoneXf saBoneWorld(uint entity, uint nameHash)
{
    if (!sgaBone(entity, nameHash)) return SgBoneXf(vec3(0.0), vec4(0.0, 0.0, 0.0, 1.0));
    return SgBoneXf(_saToSbox(sgaBoneP()), _saQToSbox(sgaBoneR()));
}
vec3 saBoneVelocity(uint entity, uint nameHash)
{
    if (!sgaBone(entity, nameHash)) return vec3(0.0);
    return _saDirToSbox(sgaBoneV()) / SA_INCH;
}
bool saBoneExists(uint entity, uint nameHash) { return sgaBone(entity, nameHash); }
vec3 sgEntityPosition(uint entity) { if (!sgaEntity(entity)) return vec3(0.0); return _saToSbox(sgaEntityT()); }
vec4 sgEntityRotation(uint entity) { if (!sgaEntity(entity)) return vec4(0.0, 0.0, 0.0, 1.0); return _saQToSbox(sgaEntityR()); }
vec3 sgEntityScale(uint entity) { if (!sgaEntity(entity)) return vec3(1.0); vec3 s = sgaEntityS(); return vec3(s.z, s.x, s.y); }
bool sgEntityExists(uint entity) { return sgaEntity(entity); }
#endif /* SGPU_CPU_JS */

/* ================================================================== the library (GLSL that is also C++) */

SaXf _saRootXf() { return SaXf(_saRT, _saRR, _saRS); }

/* model space <-> the world in s&box units */
vec3 _saModelToWorld(vec3 m) { return _saToSbox(_saET + _saRot(_saER, _saES * m)); }
/* a model-space point of the call just recorded, for the debugger (world, metres) */
void _saDbgPoint(vec3 m) { _saDbgWorld(_saET + _saRot(_saER, _saES * m)); }
vec3 _saWorldToModel(vec3 w) { return _saRot(_saQConj(_saER), _saFromSbox(w) - _saET) / _saES; }
vec3 _saDirWorldToModel(vec3 d) { return _saRot(_saQConj(_saER), _saDirFromSbox(d)); }
vec4 _saRotModelToWorld(vec4 q) { return _saQToSbox(_saQMul(_saER, q)); }

bool saValid(SgPoseRef p) { return p.slot >= 0 && _saN > 0u; }
uint saJointCount() { return _saN; }
float saDelta() { return _saDt; }

/* What the type's [Animation] says, set by the generated OnAnimate after saBegin: clips play in place unless it asked
   for root motion (RootMotion = true, `//@ anim rootmotion=1`), and it has `poses` scratch poses and animates up to
   `joints` joints (the GPU sizes its buffers by them; the CPU back end has room for SG_ANIM_POSES x SG_ANIM_JOINTS and
   keeps to the type's numbers, so both back ends behave alike). */
bool _saInPlace = true;
int _saPoseCap = int(SG_ANIM_POSES);
void saSetup(bool rootMotion, int poses, uint joints)
{
    _saInPlace = !rootMotion;
    _saPoseCap = clamp(poses, 2, int(SG_ANIM_POSES));
    _saN = min(_saN, joints);
}
SgPoseRef _saAlloc()
{
    if (_saN == 0u) return SgPoseRef(-1);
    int s = _saTop;
    if (s >= _saPoseCap) {
        /* out of scratch poses: the last one is reused (raise Poses). Recorded once per Animate for the debugger
           ("poseOverflow"); _saTop past the end marks it recorded */
        if (s == _saPoseCap) { _saTop = s + 1; _saDbg(SA_OP_OVERFLOW, _saPoseCap - 1, 0, uint(_saPoseCap), 0.0, 0.0); }
        s = _saPoseCap - 1;
    }
    else _saTop = s + 1;
    return SgPoseRef(s);
}

/* ------------------------------------------------------------------ bones and masks */

/* The joint named by hash (FNV-1a 32 of the name; GPU# writes it for sk.Bone("head")), or SG_NONE. */
uint saBone(uint nameHash)
{
    for (uint j = 0u; j < _saN; j++) if (_saHash(j) == nameHash) return j;
    return SG_NONE;
}
bool saBoneValid(uint j) { return j < _saN; }
uint saBoneParent(uint j)
{
    if (j >= _saN) return SG_NONE;
    int a = saParent(j);
    if (a < 0) return SG_NONE;
    return uint(a);
}
/* the n-th ancestor of a joint (0: itself), stopping at a root */
uint saBoneAncestor(uint j, int n)
{
    uint k = j;
    for (int i = 0; i < n && i < 64; i++) {
        if (k >= _saN) return SG_NONE;
        int a = saParent(k);
        if (a < 0) return k;
        k = uint(a);
    }
    return k;
}
/* The first child of a joint (SG_NONE for a leaf). */
uint saBoneChild(uint j)
{
    for (uint k = j + 1u; k < _saN; k++) if (saParent(k) == int(j)) return k;
    return SG_NONE;
}
/* The joint on the other side (hand_l <-> hand_r), itself for a centre joint. */
uint saBoneMirror(uint j)
{
    if (j >= _saN) return j;
    uint m = _saMirror(j);
    if (m >= _saN) return j;
    return m;
}

SgBoneMask saMaskAll() { return SgBoneMask(0u, 65536u, 1.0, 1.0); }
/* weight 1 on a joint and everything below it, 0 elsewhere (an unknown joint: 0 everywhere) */
SgBoneMask saMask(uint joint)
{
    if (joint >= _saN) return SgBoneMask(0u, 0u, 0.0, 0.0);
    uint sp = _saSpan(joint);
    return SgBoneMask(sp & 0xFFFFu, sp >> 16, 1.0, 0.0);
}
SgBoneMask saMaskInvert(SgBoneMask m) { return SgBoneMask(m.lo, m.hi, m.outside, m.inside); }
SgBoneMask saMaskScale(SgBoneMask m, float w) { return SgBoneMask(m.lo, m.hi, m.inside * w, m.outside * w); }
float saMaskWeight(SgBoneMask m, uint j)
{
    uint t = _saSpan(j) & 0xFFFFu;
    if (t >= m.lo && t < m.hi) return m.inside;
    return m.outside;
}

/* ------------------------------------------------------------------ clips */

/* The clip of this skeleton (or of one with the same rig) named by hash, or SG_NONE. */
uint saClip(uint nameHash)
{
    uint n = _saClipCount();
    for (uint c = 0u; c < n; c++) {
        SgClip k = _saClipAt(c);
        if (k.nameHash != nameHash || k.frameCount == 0u) continue;
        if (k.skeleton == _saSkel || _saRigOf(k.skeleton) == _saRig) return c;
    }
    return SG_NONE;
}
bool saClipValid(uint clip) { return clip < _saClipCount(); }
/* how long one pass of the clip is when it loops (s): its duration, or one frame more for a clip whose last frame is
   not its first again */
float saClipLength(uint clip)
{
    if (clip >= _saClipCount()) return 0.0;
    SgClip k = _saClipAt(clip);
    if ((k.flags & 4u) != 0u && k.fps > 0.0) return float(k.frameCount) / k.fps;
    return k.duration;
}
/* the clip's duration played once (s) */
float saClipDuration(uint clip)
{
    if (clip >= _saClipCount()) return 0.0;
    return _saClipAt(clip).duration;
}

/* frames and blend weight of time t in a clip */
void _saClipTime(SgClip c, float t, bool loop, out uint f0, out uint f1, out float w)
{
    f0 = 0u; f1 = 0u; w = 0.0;
    if (c.frameCount < 2u || c.fps <= 0.0) return;
    bool open = (c.flags & 4u) != 0u;
    float period = open ? float(c.frameCount) / c.fps : c.duration;
    float tt = t;
    if (loop) { if (period > 0.0) tt = t - floor(t / period) * period; else tt = 0.0; }
    else tt = clamp(t, 0.0, c.duration);
    float f = tt * c.fps;
    f0 = min(uint(max(f, 0.0)), c.frameCount - 1u);
    f1 = f0 + 1u;
    if (f1 >= c.frameCount) { if (loop && open) f1 = 0u; else f1 = c.frameCount - 1u; }
    w = clamp(f - float(f0), 0.0, 1.0);
    if ((c.flags & 2u) != 0u) w = 0.0;
}
SaXf _saClipJoint(uint clip, SgClip c, uint f0, uint f1, float w, uint j)
{
    SaXf a = _saFrame(clip, c, f0, j);
    if (w <= 0.0 || f1 == f0) return a;
    return _saMix(a, _saFrame(clip, c, f1, j), w);
}

/* the root joint keeps the clip's height and rotation, its horizontal travel stays at rest (saSetup) */
void _saPlaceRoot(int p)
{
    if (p < 0 || _saN == 0u) return;
    SaXf x = _saGet(p, 0u);
    vec3 r = _saRot(_saRR, _saRS * _saRest(0u).t);
    vec3 m = _saRot(_saRR, _saRS * x.t);
    vec3 s = vec3(abs(_saRS.x) > 1e-12 ? _saRS.x : 1.0, abs(_saRS.y) > 1e-12 ? _saRS.y : 1.0, abs(_saRS.z) > 1e-12 ? _saRS.z : 1.0);
    _saSet(p, 0u, SaXf(_saRot(_saQConj(_saRR), vec3(r.x, m.y, r.z)) / s, x.r, x.s));
}
/* A new pose: the clip at time t (seconds), looping or held at its ends. An unknown clip gives the rest pose. */
SgPoseRef saSample(uint clip, float t, bool loop)
{
    SgPoseRef p = _saAlloc();
    if (p.slot < 0) return p;
    uint nc = 0u;
    if (clip < _saClipCount()) {
        SgClip c = _saClipAt(clip);
        uint f0; uint f1; float w;
        _saClipTime(c, t, loop, f0, f1, w);
        nc = min(_saN, c.jointCount);
        if (c.frameCount == 0u) nc = 0u;
        for (uint j = 0u; j < nc; j++) _saSet(p.slot, j, _saClipJoint(clip, c, f0, f1, w, j));
    }
    for (uint j = nc; j < _saN; j++) _saSet(p.slot, j, _saRest(j));
    if (_saInPlace && nc > 0u) _saPlaceRoot(p.slot);
    _saDbg(SA_OP_SAMPLE, p.slot, loop ? 1 : 0, clip, 1.0, t);
    return p;
}
/* A new pose: the skeleton's rest (bind) pose. */
SgPoseRef saRest()
{
    SgPoseRef p = _saAlloc();
    if (p.slot < 0) return p;
    for (uint j = 0u; j < _saN; j++) _saSet(p.slot, j, _saRest(j));
    _saDbg(SA_OP_REST, p.slot, 0, 0u, 1.0, 0.0);
    return p;
}
/* A new pose: a copy of a (keep one before an operation that would change it). */
SgPoseRef saCopy(SgPoseRef a)
{
    SgPoseRef p = _saAlloc();
    if (p.slot < 0 || a.slot < 0 || p.slot == a.slot) return p;
    for (uint j = 0u; j < _saN; j++) _saSet(p.slot, j, _saGet(a.slot, j));
    _saDbg(SA_OP_COPY, p.slot, a.slot, 0u, 1.0, 0.0);
    return p;
}
/* A new pose: what the mesh was skinned with last frame. */
SgPoseRef saCurrent()
{
    SgPoseRef p = _saAlloc();
    if (p.slot < 0) return p;
    for (uint j = 0u; j < _saN; j++) _saSet(p.slot, j, _saCurrentLocal(j));
    _saDbg(SA_OP_CURRENT, p.slot, 0, 0u, 1.0, 0.0);
    return p;
}

/* Movement of the root joint (joint 0) of a clip from time t0 to t1 (t1 >= t0), in the entity's own frame, s&box
   units: add WorldRotation * position * WorldScale to the position and multiply the rotation in. A looping clip
   adds its whole-cycle movement for every wrap. */
SgRootMotion saRootDelta(uint clip, float t0, float t1, bool loop)
{
    SgRootMotion none = SgRootMotion(vec3(0.0), vec4(0.0, 0.0, 0.0, 1.0));
    if (clip >= _saClipCount() || _saN == 0u) return none;
    SgClip c = _saClipAt(clip);
    if (c.frameCount < 2u || c.jointCount == 0u) return none;
    uint f0; uint f1; float w;
    float period = (c.flags & 4u) != 0u ? float(c.frameCount) / c.fps : c.duration;
    float a = t0;
    float b = t1;
    float wraps = 0.0;
    if (loop && period > 0.0) {
        float k0 = floor(t0 / period);
        float k1 = floor(t1 / period);
        wraps = k1 - k0;
        a = t0 - k0 * period;
        b = t1 - k1 * period;
    }
    _saClipTime(c, a, false, f0, f1, w);
    SaXf xa = _saClipJoint(clip, c, f0, f1, w, 0u);
    _saClipTime(c, b, false, f0, f1, w);
    SaXf xb = _saClipJoint(clip, c, f0, f1, w, 0u);
    SaXf first = _saFrame(clip, c, 0u, 0u);
    SaXf last = _saFrame(clip, c, c.frameCount - 1u, 0u);
    /* delta = inverse(xa) * [cycle]^wraps * xb, with the cycle = inverse(first) * last */
    vec4 ia = _saQConj(xa.r);
    vec3 dt_ = _saRot(ia, xb.t - xa.t);
    vec4 dr = _saQMul(ia, xb.r);
    if (wraps > 0.5) {
        vec4 ic = _saQConj(first.r);
        vec3 ct = _saRot(ic, last.t - first.t);
        vec4 cr = _saQMul(ic, last.r);
        /* from a to the end of its cycle, then whole cycles, then the start of the last cycle to b */
        vec3 toEnd = _saRot(ia, last.t - xa.t);
        vec4 toEndR = _saQMul(ia, last.r);
        vec3 acc = toEnd;
        vec4 accR = toEndR;
        int more = int(wraps + 0.5) - 1;
        for (int i = 0; i < more && i < 64; i++) { acc = acc + _saRot(accR, ct); accR = _saQMul(accR, cr); }
        vec3 fromStart = _saRot(ic, xb.t - first.t);
        vec4 fromStartR = _saQMul(ic, xb.r);
        dt_ = acc + _saRot(accR, fromStart);
        dr = _saQMul(accR, fromStartR);
    }
    /* the root joint's parent is the skeleton root: its rotation and scale take the delta into model space */
    vec3 m = _saRot(_saRR, _saRS * dt_);
    vec4 mr = _saQMul(_saQMul(_saRR, dr), _saQConj(_saRR));
    return SgRootMotion(_saDirToSbox(m) / SA_INCH, _saQToSbox(_saQNorm(mr)));
}

/* ------------------------------------------------------------------ blending */

/* a = a blended towards b by w (0: a, 1: b). */
SgPoseRef saBlend(SgPoseRef a, SgPoseRef b, float w)
{
    if (a.slot < 0 || b.slot < 0) return a;
    float k = clamp(w, 0.0, 1.0);
    if (k > 0.0 && a.slot != b.slot) for (uint j = 0u; j < _saN; j++) _saSet(a.slot, j, _saMix(_saGet(a.slot, j), _saGet(b.slot, j), k));
    _saDbg(SA_OP_BLEND, a.slot, b.slot, 0u, k, 0.0);
    return a;
}
/* a = a with b laid over it where the mask says, by w: an upper body wave over a walk. */
SgPoseRef saLayer(SgPoseRef a, SgPoseRef b, SgBoneMask mask, float w)
{
    if (a.slot < 0 || b.slot < 0) return a;
    float k = clamp(w, 0.0, 1.0);
    if (k > 0.0 && a.slot != b.slot)
        for (uint j = 0u; j < _saN; j++) {
            float wj = k * clamp(saMaskWeight(mask, j), 0.0, 1.0);
            if (wj > 0.0) _saSet(a.slot, j, _saMix(_saGet(a.slot, j), _saGet(b.slot, j), wj));
        }
    _saDbg(SA_OP_LAYER, a.slot, b.slot, mask.lo | mask.hi << 16, k, mask.inside);
    return a;
}
/* a = the difference of a from the reference pose (what saAdd applies): a lean, a breathing cycle, a recoil. */
SgPoseRef saMakeAdditive(SgPoseRef a, SgPoseRef reference)
{
    if (a.slot < 0 || reference.slot < 0) return a;
    for (uint j = 0u; j < _saN; j++) {
        SaXf x = _saGet(a.slot, j);
        SaXf r = _saGet(reference.slot, j);
        vec3 rs = vec3(abs(r.s.x) > 1e-9 ? r.s.x : 1.0, abs(r.s.y) > 1e-9 ? r.s.y : 1.0, abs(r.s.z) > 1e-9 ? r.s.z : 1.0);
        _saSet(a.slot, j, SaXf(x.t - r.t, _saQNorm(_saQMul(_saQConj(r.r), x.r)), x.s / rs));
    }
    _saDbg(SA_OP_ADDITIVE, a.slot, reference.slot, 0u, 1.0, 0.0);
    return a;
}
/* a = a with the additive pose applied by w (may exceed 1), where the mask says. */
SgPoseRef saAdd(SgPoseRef a, SgPoseRef additive, SgBoneMask mask, float w)
{
    if (a.slot < 0 || additive.slot < 0 || a.slot == additive.slot) return a;
    vec4 one = vec4(0.0, 0.0, 0.0, 1.0);
    for (uint j = 0u; j < _saN; j++) {
        float wj = w * saMaskWeight(mask, j);
        if (wj == 0.0) continue;
        SaXf x = _saGet(a.slot, j);
        SaXf d = _saGet(additive.slot, j);
        vec4 dq = d.r;
        if (dq.w < 0.0) dq = -dq;
        vec4 q = wj <= 1.0 ? _saQLerp(one, dq, wj) : _saQFromVec(_saQToVec(dq) * wj);
        _saSet(a.slot, j, SaXf(x.t + d.t * wj, _saQNorm(_saQMul(x.r, q)), x.s * (vec3(1.0) + (d.s - vec3(1.0)) * wj)));
    }
    _saDbg(SA_OP_ADD, a.slot, additive.slot, mask.lo | mask.hi << 16, w, 0.0);
    return a;
}
/* a = a with its root joint (joint 0) back at rest: a clip with root motion played in place. */
SgPoseRef saLockRoot(SgPoseRef a)
{
    if (a.slot < 0) return a;
    _saSet(a.slot, 0u, _saRest(0u));
    _saDbg(SA_OP_LOCKROOT, a.slot, 0, 0u, 1.0, 0.0);
    return a;
}

/* ------------------------------------------------------------------ joints of a pose in model space */

/* joint j of pose p in model space (walks up the parents) */
SaXf _saModel(int p, uint j)
{
    SaXf x = _saGet(p, j);
    int a = saParent(j);
    for (int i = 0; i < 64 && a >= 0; i++) {
        x = _saMul(_saGet(p, uint(a)), x);
        a = saParent(uint(a));
    }
    return _saMul(_saRootXf(), x);
}
SaXf _saParentModel(int p, uint j)
{
    int a = saParent(j);
    if (a < 0) return _saRootXf();
    return _saModel(p, uint(a));
}
/* joint j of the rest pose in model space */
SaXf _saRestModel(uint j)
{
    SaXf x = _saRest(j);
    int a = saParent(j);
    for (int i = 0; i < 64 && a >= 0; i++) {
        x = _saMul(_saRest(uint(a)), x);
        a = saParent(uint(a));
    }
    return _saMul(_saRootXf(), x);
}
/* turns joint j by the model-space rotation d (its children follow); jr = the joint's model rotation before */
void _saTurn(int p, uint j, vec4 jr, vec4 d)
{
    SaXf x = _saGet(p, j);
    x.r = _saQNorm(_saQMul(x.r, _saQMul(_saQConj(jr), _saQMul(d, jr))));
    _saSet(p, j, x);
}

/* Where a joint of pose p is in the world (s&box units): for ray origins and targets inside Animate. */
SgBoneXf saPoseBone(SgPoseRef p, uint j)
{
    if (p.slot < 0 || j >= _saN) return SgBoneXf(_saModelToWorld(vec3(0.0)), _saQToSbox(_saER));
    SaXf m = _saModel(p.slot, j);
    return SgBoneXf(_saModelToWorld(m.t), _saRotModelToWorld(m.r));
}
/* Moves a joint of the pose by a world-space offset (s&box units): dropping the hips so both feet reach the ground. */
SgPoseRef saOffsetBone(SgPoseRef p, uint j, vec3 worldOffset)
{
    if (p.slot < 0 || j >= _saN) return p;
    SaXf pm = _saParentModel(p.slot, j);
    SaXf x = _saGet(p.slot, j);
    vec3 dm = _saRot(_saQConj(_saER), _saDirFromSbox(worldOffset) * SA_INCH) / _saES;
    x.t = x.t + _saRot(_saQConj(pm.r), dm) / pm.s;
    _saSet(p.slot, j, x);
    _saDbg(SA_OP_BONE, p.slot, 0, j, length(worldOffset), 0.0);
    return p;
}
/* Turns a joint of the pose by a world-space rotation (s&box), by w. */
SgPoseRef saRotateBone(SgPoseRef p, uint j, vec4 worldRotation, float w)
{
    if (p.slot < 0 || j >= _saN) return p;
    SaXf m = _saModel(p.slot, j);
    vec4 d = _saQMul(_saQConj(_saER), _saQMul(_saQFromSbox(worldRotation), _saER));
    _saTurn(p.slot, j, m.r, _saQLerp(vec4(0.0, 0.0, 0.0, 1.0), d, clamp(w, 0.0, 1.0)));
    _saDbg(SA_OP_BONE, p.slot, 1, j, w, 0.0);
    return p;
}

/* ------------------------------------------------------------------ mirror */

/* a = a mirrored left to right: each joint takes the mirrored motion of the joint on its other side (by name: hand_l
   <-> hand_r), measured from the rest pose, so rigs whose two sides have different joint axes mirror correctly. The
   model's mirror plane is its X = 0 plane (glTF: +X is the character's left). Uses two more scratch poses meanwhile. */
SgPoseRef saMirror(SgPoseRef a)
{
    if (a.slot < 0) return a;
    int top = _saTop;
    SgPoseRef src = _saAlloc();
    SgPoseRef dst = _saAlloc();
    if (src.slot == a.slot || dst.slot == a.slot || src.slot == dst.slot) { _saTop = top; return a; }   /* out of scratch */
    SaXf root = _saRootXf();
    for (uint j = 0u; j < _saN; j++) {   /* model-space pose (parents come first) */
        int pa = saParent(j);
        SaXf pm = root;
        if (pa >= 0) pm = _saGet(src.slot, uint(pa));
        _saSet(src.slot, j, _saMul(pm, _saGet(a.slot, j)));
    }
    for (uint j = 0u; j < _saN; j++) {
        uint m = saBoneMirror(j);
        SaXf s = _saGet(src.slot, m);
        SaXf rm = _saRestModel(m);
        SaXf rj = _saRestModel(j);
        /* reflect the other side's motion from rest across X = 0, then apply it to this joint's rest */
        vec4 sq = vec4(s.r.x, -s.r.y, -s.r.z, s.r.w);
        vec4 rq = vec4(rm.r.x, -rm.r.y, -rm.r.z, rm.r.w);
        vec4 nr = _saQNorm(_saQMul(_saQMul(sq, _saQConj(rq)), rj.r));
        vec3 np = vec3(-s.t.x, s.t.y, s.t.z);
        _saSet(dst.slot, j, SaXf(np, nr, s.s));
        int pa = saParent(j);
        SaXf pm = root;
        if (pa >= 0) pm = _saGet(dst.slot, uint(pa));
        vec4 ipr = _saQConj(pm.r);
        vec3 own = _saGet(a.slot, j).s;   /* (scale is kept per joint: mirrored rigs scale alike) */
        _saSet(a.slot, j, SaXf(_saRot(ipr, np - pm.t) / pm.s, _saQNorm(_saQMul(ipr, nr)), own));
    }
    _saTop = top;
    _saDbg(SA_OP_MIRROR, a.slot, 0, 0u, 1.0, 0.0);
    return a;
}

/* ------------------------------------------------------------------ IK */

/* Two-bone IK: turns the two joints above `tip` (thigh and calf for a foot, upper arm and forearm for a hand) so the
   tip reaches the target (world, s&box units), by w. With usePole the middle joint (knee, elbow) bends towards the
   pole point (world). The tip keeps the orientation it had. */
SgPoseRef saTwoBone(SgPoseRef p, uint tip, vec3 target, vec3 pole, bool usePole, float w)
{
    if (p.slot < 0 || tip >= _saN || w <= 0.0) return p;
    int bi = saParent(tip);
    if (bi < 0) return p;
    int ai = saParent(uint(bi));
    if (ai < 0) return p;
    uint ja = uint(ai);
    uint jb = uint(bi);
    SaXf P = _saParentModel(p.slot, ja);
    SaXf la = _saGet(p.slot, ja);
    SaXf lb = _saGet(p.slot, jb);
    SaXf lc = _saGet(p.slot, tip);
    SaXf A = _saMul(P, la);
    SaXf B = _saMul(A, lb);
    SaXf C = _saMul(B, lc);
    vec3 pa = A.t;
    vec3 pb = B.t;
    vec3 pc = C.t;
    vec3 t = pc + (_saWorldToModel(target) - pc) * clamp(w, 0.0, 1.0);
    float lab = length(pb - pa);
    float lcb = length(pb - pc);
    if (lab < 1e-6 || lcb < 1e-6) return p;
    float eps = 0.0005 * (lab + lcb);
    float lat = clamp(length(t - pa), eps, lab + lcb - eps);
    vec3 dAC = _saSafeNorm(pc - pa, vec3(0.0, -1.0, 0.0));
    vec3 dAB = _saSafeNorm(pb - pa, vec3(0.0, -1.0, 0.0));
    vec3 dBA = -dAB;
    vec3 dBC = _saSafeNorm(pc - pb, vec3(0.0, -1.0, 0.0));
    vec3 dAT = _saSafeNorm(t - pa, dAC);
    float acab0 = acos(clamp(dot(dAC, dAB), -1.0, 1.0));
    float babc0 = acos(clamp(dot(dBA, dBC), -1.0, 1.0));
    float acat0 = acos(clamp(dot(dAC, dAT), -1.0, 1.0));
    float acab1 = acos(clamp((lcb * lcb - lab * lab - lat * lat) / (-2.0 * lab * lat), -1.0, 1.0));
    float babc1 = acos(clamp((lat * lat - lab * lab - lcb * lcb) / (-2.0 * lab * lcb), -1.0, 1.0));
    /* the bend axis: the limb's own plane; a straight limb takes the pole's side, else any perpendicular */
    vec3 poleM = _saWorldToModel(pole);
    vec3 axis0 = cross(pc - pa, pb - pa);
    if (length(axis0) < 1e-5 * lab * lcb) {
        if (usePole) axis0 = cross(pc - pa, poleM - pa);
        if (length(axis0) < 1e-9) axis0 = cross(dAC, abs(dAC.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0));
    }
    axis0 = _saSafeNorm(axis0, vec3(1.0, 0.0, 0.0));
    vec3 axis1 = _saSafeNorm(cross(dAC, dAT), axis0);
    vec4 r0 = _saQAxisAngle(axis0, acab1 - acab0);
    vec4 r1 = _saQAxisAngle(axis0, babc1 - babc0);
    vec4 r2 = _saQAxisAngle(axis1, acat0);
    /* model-space turns, written as local rotations (Holden's two joint IK) */
    la.r = _saQNorm(_saQMul(la.r, _saQMul(_saQConj(A.r), _saQMul(_saQMul(r2, r0), A.r))));
    lb.r = _saQNorm(_saQMul(lb.r, _saQMul(_saQConj(B.r), _saQMul(r1, B.r))));
    SaXf A2 = _saMul(P, la);
    if (usePole) {
        /* swing the middle joint about the root-to-target axis until it lies on the pole's side */
        SaXf B2 = _saMul(A2, lb);
        vec3 n = _saSafeNorm(t - pa, dAC);
        vec3 kb = (B2.t - pa) - n * dot(B2.t - pa, n);
        vec3 kp = (poleM - pa) - n * dot(poleM - pa, n);
        if (length(kb) > 1e-6 && length(kp) > 1e-6) {
            float ang = atan(dot(cross(kb, kp), n), dot(kb, kp));
            la.r = _saQNorm(_saQMul(la.r, _saQMul(_saQConj(A2.r), _saQMul(_saQAxisAngle(n, ang), A2.r))));
            A2 = _saMul(P, la);
        }
    }
    SaXf B3 = _saMul(A2, lb);
    lc.r = _saQNorm(_saQMul(_saQConj(B3.r), C.r));   /* the tip keeps its model rotation */
    _saSet(p.slot, ja, la);
    _saSet(p.slot, jb, lb);
    _saSet(p.slot, tip, lc);
    _saDbg(SA_OP_TWOBONE, p.slot, usePole ? 1 : 0, tip, w, length(_saWorldToModel(target) - pc));
    _saDbgPoint(_saWorldToModel(target));
    if (usePole) { _saDbg(SA_OP_POLE, p.slot, 0, tip, 0.0, 0.0); _saDbgPoint(poleM); }
    return p;
}

/* Look-at / aim: turns `joint` (a head, a gun hand) so that the direction it faces points at the target (world), by
   w, never more than maxDegrees away from where the animation had it facing. `chain` joints share the turn (1: the
   joint alone; 3: the joint and two parents, each taking a part: head, neck, upper spine). `forward` is the
   direction the character's model faces, as a direction of the model file in s&box axes; saModelForward() is glTF's
   front (+Z of the file), the default of the GPU# call. */
SgPoseRef saLookAt(SgPoseRef p, uint joint, vec3 target, float maxDegrees, float w, int chain, vec3 forward)
{
    if (p.slot < 0 || joint >= _saN || w <= 0.0) return p;
    vec3 fm = _saSafeNorm(_saDirFromSbox(forward), vec3(0.0, 0.0, 1.0));
    SaXf rest = _saRestModel(joint);
    vec4 irest = _saQConj(rest.r);
    SaXf H = _saModel(p.slot, joint);
    vec3 f0 = _saRot(_saQMul(H.r, irest), fm);
    vec3 tm = _saWorldToModel(target);
    vec3 want = _saSafeNorm(tm - H.t, f0);
    float total = acos(clamp(dot(f0, want), -1.0, 1.0));
    float lim = min(total, radians(max(maxDegrees, 0.0))) * clamp(w, 0.0, 1.0);
    if (total < 1e-5) return p;
    /* the direction to end up facing: f0 turned towards want by the limited angle */
    vec3 axis = _saSafeNorm(cross(f0, want), vec3(0.0, 1.0, 0.0));
    vec3 goal = _saRot(_saQAxisAngle(axis, lim), f0);
    int n = chain < 1 ? 1 : (chain > 8 ? 8 : chain);
    for (int i = n - 1; i >= 0; i--) {
        uint q = saBoneAncestor(joint, i);
        if (q >= _saN) continue;
        SaXf Hn = _saModel(p.slot, joint);
        vec3 cur = _saRot(_saQMul(Hn.r, irest), fm);
        vec4 d = _saQFromTo(cur, goal);
        float share = 1.0 / float(i + 1);
        SaXf Q = q == joint ? Hn : _saModel(p.slot, q);
        _saTurn(p.slot, q, Q.r, _saQLerp(vec4(0.0, 0.0, 0.0, 1.0), d, share));
    }
    _saDbg(SA_OP_LOOKAT, p.slot, n, joint, w, degrees(lim));
    _saDbgPoint(tm);
    return p;
}
/* glTF's front (+Z of the model) in the axes saLookAt takes */
vec3 saModelForward() { return _saDirToSbox(vec3(0.0, 0.0, 1.0)); }

/* Chain IK (cyclic coordinate descent, a fixed number of passes): turns the `length` joints above `tip` so the tip
   reaches the target (world), by w. For tails, tentacles, spines, a three-joint finger or leg. */
SgPoseRef saChain(SgPoseRef p, uint tip, int length_, vec3 target, int iterations, float w)
{
    if (p.slot < 0 || tip >= _saN || w <= 0.0 || length_ < 1) return p;
    int n = length_ > 16 ? 16 : length_;
    int its = iterations < 1 ? 1 : (iterations > 16 ? 16 : iterations);
    vec3 start = _saModel(p.slot, tip).t;
    vec3 t = start + (_saWorldToModel(target) - start) * clamp(w, 0.0, 1.0);
    float err = length(t - start);
    for (int it = 0; it < its; it++) {
        for (int i = 1; i <= n; i++) {
            uint q = saBoneAncestor(tip, i);
            if (q >= _saN || q == tip) continue;
            SaXf Q = _saModel(p.slot, q);
            vec3 e = _saModel(p.slot, tip).t;
            vec3 a = e - Q.t;
            vec3 b = t - Q.t;
            if (length(a) < 1e-6 || length(b) < 1e-6) continue;
            _saTurn(p.slot, q, Q.r, _saQFromTo(normalize(a), normalize(b)));
        }
        err = length(_saModel(p.slot, tip).t - t);
        if (err < 0.0005) break;
    }
    _saDbg(SA_OP_CHAIN, p.slot, n, tip, w, err);
    _saDbgPoint(_saWorldToModel(target));
    return p;
}

/* Foot planting: puts the foot on the ground found under it. point / normal: where a ray cast down from above the
   foot hit (world, s&box units; Physics.Raycast). The ankle stands at its rest-pose height above the ground plus the
   lift the animation gives it over that height (so steps still lift; a pelvis dropped with saOffsetBone does not
   sink the sole), the leg is solved with two-bone IK and the foot tilts to the ground's normal, all by w. */
SgPoseRef saFootPlant(SgPoseRef p, uint foot, vec3 point, vec3 normal, float w)
{
    if (p.slot < 0 || foot >= _saN || w <= 0.0) return p;
    SaXf F = _saModel(p.slot, foot);
    vec3 up = vec3(0.0, 1.0, 0.0);
    vec3 nm = _saSafeNorm(_saDirWorldToModel(normal), up);
    vec3 g = _saWorldToModel(point);
    /* the ankle's height over the sole is its rest-pose height over the model's ground plane; the lift is what the
       animation adds to that (0 when the ankle is at or below it, e.g. after the hips were dropped) */
    float ankle = max(_saRestModel(foot).t.y, 0.0);
    float lift = ankle + max(F.t.y - ankle, 0.0);
    vec3 want = vec3(F.t.x, g.y + lift, F.t.z);
    /* on a slope the ground under the foot's own x/z is the hit plane there */
    if (abs(nm.y) > 0.2) want.y = g.y - (nm.x * (F.t.x - g.x) + nm.z * (F.t.z - g.z)) / nm.y + lift;
    vec3 targetW = _saModelToWorld(want);
    uint knee = saBoneParent(foot);
    vec3 poleW = targetW;
    bool pole = false;
    if (knee < _saN) { SaXf K = _saModel(p.slot, knee); poleW = _saModelToWorld(K.t + (K.t - (F.t + _saParentModel(p.slot, knee).t) * 0.5) * 4.0); pole = true; }
    saTwoBone(p, foot, targetW, poleW, pole, w);
    SaXf F2 = _saModel(p.slot, foot);
    _saTurn(p.slot, foot, F2.r, _saQLerp(vec4(0.0, 0.0, 0.0, 1.0), _saQFromTo(up, nm), clamp(w, 0.0, 1.0)));
    _saDbg(SA_OP_FOOT, p.slot, 0, foot, w, want.y - F.t.y);
    _saDbgPoint(want);
    return p;
}

/* ------------------------------------------------------------------ transitions */

/* exact critically damped decay of an offset x with velocity v over dt (Holden, "Spring-It-On") */
void _saDecay(inout vec3 x, inout vec3 v, float halfLife, float dt)
{
    float y = 4.0 * 0.69314718 / max(halfLife, 1e-4) * 0.5;
    vec3 j1 = v + x * y;
    float e = exp(-y * dt);
    x = e * (x + j1 * dt);
    v = e * (v - j1 * y * dt);
}

/* Inertial blending: a = a, eased from what this instance showed before. Call it every frame on the final (or any)
   pose with a `key` that says which source the pose comes from (a state id, a clip id). While the key stays the same
   the pose passes through, plus the decaying rest of the last switch. When the key changes, the difference between
   the pose shown last frame and the new one (and its velocity) becomes an offset that decays to nothing with the
   half life (seconds): the switch has no pop and no second clip to keep sampling. The offsets, the last output and
   its velocity are engine-kept state of the instance. */
SgPoseRef saInertial(SgPoseRef a, int key, float halfLife)
{
    if (a.slot < 0) return a;
    vec4 head = _saKeep(1u);
    bool started = head.x > 0.5;
    bool switched = started && int(head.y) != key;
    float dt = _saDt;
    float inv = dt > 1e-6 ? 1.0 / dt : 0.0;
    float mag = 0.0;
    for (uint j = 0u; j < _saN; j++) {
        uint o = SA_KEEP_HEAD + j * SA_KEEP_JOINT;
        SaXf x = _saGet(a.slot, j);
        vec3 offT = vec3(_saKeep(o));
        vec3 offTv = vec3(_saKeep(o + 1u));
        vec3 offR = vec3(_saKeep(o + 2u));
        vec3 offRv = vec3(_saKeep(o + 3u));
        vec3 prevT = vec3(_saKeep(o + 4u));
        vec4 prevR = _saKeep(o + 5u);
        vec3 velT = vec3(_saKeep(o + 6u));
        vec3 velR = vec3(_saKeep(o + 7u));
        if (!started) { offT = vec3(0.0); offTv = vec3(0.0); offR = vec3(0.0); offRv = vec3(0.0); velT = vec3(0.0); velR = vec3(0.0); }
        else if (switched) {
            /* what was shown, and how it moved, relative to the new source */
            offT = prevT - x.t;
            offTv = velT;
            offR = _saQToVec(_saQMul(_saQConj(x.r), prevR));
            offRv = velR;
        }
        _saDecay(offT, offTv, halfLife, dt);
        _saDecay(offR, offRv, halfLife, dt);
        SaXf y = SaXf(x.t + offT, _saQNorm(_saQMul(x.r, _saQFromVec(offR))), x.s);
        if (started) {
            velT = (y.t - prevT) * inv;
            velR = _saQToVec(_saQMul(_saQConj(prevR), y.r)) * inv;
        }
        mag = max(mag, length(offR));
        _saKeepSet(o, vec4(offT, 0.0));
        _saKeepSet(o + 1u, vec4(offTv, 0.0));
        _saKeepSet(o + 2u, vec4(offR, 0.0));
        _saKeepSet(o + 3u, vec4(offRv, 0.0));
        _saKeepSet(o + 4u, vec4(y.t, 0.0));
        _saKeepSet(o + 5u, y.r);
        _saKeepSet(o + 6u, vec4(velT, 0.0));
        _saKeepSet(o + 7u, vec4(velR, 0.0));
        _saSet(a.slot, j, y);
    }
    _saKeepSet(1u, vec4(1.0, float(key), 0.0, 0.0));
    _saDbg(SA_OP_INERTIAL, a.slot, switched ? 1 : 0, uint(key), halfLife, degrees(mag));
    return a;
}

/* w moved towards 1 (on) or 0 (off) over `seconds`: a cross-fade weight kept in a [State] float. */
float saFade(float w, bool on, float seconds, float dt)
{
    float step_ = seconds > 1e-5 ? dt / seconds : 1.0;
    if (on) return min(w + step_, 1.0);
    return max(w - step_, 0.0);
}

/* ------------------------------------------------------------------ springs */

/* A spring (jiggle) bone: the joint's far end (its first child, or `reach` metres along the bone for a leaf) follows
   where the animation puts it like a mass on a spring, in the world, so it lags, overshoots and sways when the
   character moves or stops. stiffness: how hard it is pulled back (1/s^2, 60..400); damping: how fast it settles
   (1/s, 4..20); gravity: extra pull down (inches/s^2, 0 for none). The joint turns towards the sprung point, by w.
   The sprung point and its velocity are engine-kept state of the instance. Chain several by calling it parent first. */
SgPoseRef saSpring(SgPoseRef p, uint joint, float stiffness, float damping, float gravity, float w)
{
    if (p.slot < 0 || joint >= _saN) return p;
    uint o = SA_KEEP_HEAD + joint * SA_KEEP_JOINT + 8u;
    SaXf J = _saModel(p.slot, joint);
    uint child = saBoneChild(joint);
    vec3 tipLocal = vec3(0.0, 0.1, 0.0);
    if (child < _saN) tipLocal = _saGet(p.slot, child).t;
    if (length(tipLocal) < 1e-5) tipLocal = vec3(0.0, 0.1, 0.0);
    vec3 tipM = J.t + _saRot(J.r, J.s * tipLocal);
    /* the world in metres (entity motion is what swings the bone) */
    vec3 tipW = _saET + _saRot(_saER, _saES * tipM);
    vec3 jointW = _saET + _saRot(_saER, _saES * J.t);
    vec4 kx = _saKeep(o);
    vec3 x = vec3(kx);
    vec3 v = vec3(_saKeep(o + 1u));
    float dt = min(_saDt, 0.05);
    if (kx.w < 0.5 || dt <= 0.0) { x = tipW; v = vec3(0.0); }
    else {
        /* two half steps of semi-implicit Euler: stable for the stiffness range above at 30 fps and up */
        for (int i = 0; i < 2; i++) {
            float h = dt * 0.5;
            vec3 acc = (tipW - x) * stiffness - v * damping + vec3(0.0, -gravity * SA_INCH, 0.0);
            v = v + acc * h;
            x = x + v * h;
        }
        /* the bone keeps its length */
        float len = length(tipW - jointW);
        vec3 d = x - jointW;
        if (length(d) > 1e-6) x = jointW + d * (len / length(d));
    }
    _saKeepSet(o, vec4(x, 1.0));
    _saKeepSet(o + 1u, vec4(v, 0.0));
    vec3 a = tipW - jointW;
    vec3 b = x - jointW;
    if (length(a) > 1e-6 && length(b) > 1e-6 && w > 0.0) {
        /* a world-space turn, as a model-space one */
        vec4 dW = _saQFromTo(normalize(a), normalize(b));
        vec4 dM = _saQMul(_saQConj(_saER), _saQMul(dW, _saER));
        _saTurn(p.slot, joint, J.r, _saQLerp(vec4(0.0, 0.0, 0.0, 1.0), dM, clamp(w, 0.0, 1.0)));
    }
    _saDbg(SA_OP_SPRING, p.slot, 0, joint, w, length(b - a));
    return p;
}

/* ------------------------------------------------------------------ physics as a pose source */

/* a = a blended, where the mask says and by w, towards the pose this instance's physics bodies are in (its ragdoll:
   its parts' transforms of the last physics step). With a mask of one arm and the ragdoll running, only that arm is
   simulated: the parts outside the mask follow the animation (kinematic), the arm hangs off them; fade w back to 0
   to blend it home. drive: 0 = limp, up to 1 = the masked joints are pulled towards the animation's pose by the
   ragdoll's joint drives (an active ragdoll: hit reactions that keep their shape). Without a ragdoll the pose is
   unchanged. Each joint's weight and drive of this frame go to SgBoneMotion (velocity.w, position.w), where the
   physics module reads them; the animation's own joints go to sg_skin_animTarget before the blend. */
SgPoseRef saRagdoll(SgPoseRef a, SgBoneMask mask, float w, float drive)
{
    if (a.slot < 0) return a;
    float k = clamp(w, 0.0, 1.0);
    bool on = _saRagdolled();
    if (on) {
        _saRagdollCapture(a.slot);
        for (uint j = 0u; j < _saN; j++) {   /* parents first: a blended parent carries its children */
            float wj = k * clamp(saMaskWeight(mask, j), 0.0, 1.0);
            if (wj <= 0.0) continue;
            _saRagdollWeight(j, wj, drive);
            SaXf m;
            if (!_saRagdollBone(j, m)) continue;
            /* the body's joint in model space, as a local transform under this pose's (already blended) parent */
            SaXf pm = _saParentModel(a.slot, j);
            vec4 ipr = _saQConj(pm.r);
            SaXf x = _saGet(a.slot, j);
            SaXf l = SaXf(_saRot(ipr, m.t - pm.t) / pm.s, _saQNorm(_saQMul(ipr, m.r)), x.s);
            _saSet(a.slot, j, _saMix(x, l, wj));
        }
    }
    _saDbg(SA_OP_RAGDOLL, a.slot, on ? 1 : 0, mask.lo | mask.hi << 16, k, 0.0);
    return a;
}

/* ------------------------------------------------------------------ motion matching

   Brute-force nearest neighbour over clip frames: a query is what the character should do (where its feet are now,
   where gameplay wants its root in 1/3, 2/3 and 1 s); saMotionSearch compares it with every `step`-th frame of a clip
   and keeps the cheapest. Calls chain, so a search over a clip table is a loop:
       SgMotionMatch m = saMotionQuery(pose, footL, footR, a1, a2, a3);
       for (...) m = saMotionSearch(m, saClip(table[i]), 2);
       pose = saSample(m.clip, m.time, true);      (usually under saInertial, keyed by the match)
   Features, all in inches: each foot relative to the root joint (in the root joint's frame), and the root's travel at
   the three future times (saRootDelta: the GameObject's own frame). Every feature weighs the same. */
/* the model-space transform of joint j in a clip at (f0, f1, w): its chain of parents from the clip's frames */
SaXf _saClipModel(uint clip, SgClip c, uint f0, uint f1, float w, uint j)
{
    SaXf x = _saClipJoint(clip, c, f0, f1, w, j);
    int a = saParent(j);
    for (int i = 0; i < 64 && a >= 0; i++) {
        x = _saMul(_saClipJoint(clip, c, f0, f1, w, uint(a)), x);
        a = saParent(uint(a));
    }
    return _saMul(_saRootXf(), x);
}
/* a model-space point relative to the root joint's model transform r, in inches */
vec3 _saRootRelative(SaXf r, vec3 p) { return _saRot(_saQConj(r.r), p - r.t) / r.s / SA_INCH; }
/* A query from a pose: its feet (joints footL, footR) relative to its root joint, and the wanted root travel at 1/3,
   2/3 and 1 s ahead (the GameObject's own frame, inches, like saRootDelta). */
SgMotionMatch saMotionQuery(SgPoseRef p, uint footL, uint footR, vec3 at1, vec3 at2, vec3 at3)
{
    SgMotionMatch m = SgMotionMatch(vec3(0.0), vec3(0.0), at1, at2, at3, footL, footR, SG_NONE, 0.0, 1e30);
    if (p.slot < 0 || footL >= _saN || footR >= _saN) return m;
    SaXf r = _saModel(p.slot, 0u);
    m.footL = _saRootRelative(r, _saModel(p.slot, footL).t);
    m.footR = _saRootRelative(r, _saModel(p.slot, footR).t);
    return m;
}
/* m, or a better match from the clip's frames (every step-th; 1 = all) */
SgMotionMatch saMotionSearch(SgMotionMatch m, uint clip, int step)
{
    if (clip >= _saClipCount() || m.boneL >= _saN || m.boneR >= _saN) return m;
    SgClip c = _saClipAt(clip);
    if (c.frameCount < 2u || c.fps <= 0.0) return m;
    uint st = uint(max(step, 1));
    float third = 1.0 / 3.0;
    for (uint f = 0u; f < c.frameCount; f += st) {
        float t = float(f) / c.fps;
        SaXf r = _saClipModel(clip, c, f, f, 0.0, 0u);
        vec3 dl = _saRootRelative(r, _saClipModel(clip, c, f, f, 0.0, m.boneL).t) - m.footL;
        vec3 dr = _saRootRelative(r, _saClipModel(clip, c, f, f, 0.0, m.boneR).t) - m.footR;
        float cost = dot(dl, dl) + dot(dr, dr);
        if (cost >= m.cost) continue;
        vec3 d1 = saRootDelta(clip, t, t + third, true).position - m.at1;
        vec3 d2 = saRootDelta(clip, t, t + 2.0 * third, true).position - m.at2;
        vec3 d3 = saRootDelta(clip, t, t + 1.0, true).position - m.at3;
        cost += dot(d1, d1) + dot(d2, d2) + dot(d3, d3);
        if (cost < m.cost) { m.cost = cost; m.clip = clip; m.time = t; }
    }
    return m;
}

/* ------------------------------------------------------------------ the end of Animate */

void saEnd(SgPoseRef p)
{
    if (p.slot < 0 || _saN == 0u) return;
    /* a ragdoll the animation code did not blend itself takes the whole body */
    if (_saRagdolled() && !_saRagdollUsed()) saRagdoll(p, saMaskAll(), 1.0, 0.0);
    _saDbg(SA_OP_COMMIT, p.slot, 0, 0u, 1.0, _saDt);
    _saCommit(p.slot);
}

#endif /* SGPU_ANIM_GLSL */
