/*
 * sgpu_scene.glsl — GPU scene data layout shared by the scene renderer and gameplay / physics compute
 * passes. Include it from any GLSL 4.50 shader (compute, vertex, fragment).
 *
 * Coordinate system: meters, +Y up, right-handed. Rotations are unit quaternions (x, y, z, w).
 *
 * Buffers (std430, push-descriptor set 0). Binding numbers default to the scene module range 16..23 reserved in
 * shaders/include/sgpu.glsl (16..20 used, 21..23 free). Override any of them with a #define before including this file, or
 * define SG_SCENE_NO_BUFFERS to get only the structs + helpers.
 *
 *   SG_SCENE_BINDING_INSTANCES  16  SgInstance  sg_instances[]   read/write  (the transform integration point)
 *   SG_SCENE_BINDING_MESHES     17  SgMesh      sg_meshes[]      read only
 *   SG_SCENE_BINDING_MATERIALS  18  SgMaterial  sg_materials[]   read/write  (color tweaks at runtime are fine)
 *   SG_SCENE_BINDING_LIGHTS     19  SgLight     sg_lights[]      read/write
 *   SG_SCENE_BINDING_ENTITY_MAP 20  uint        sg_entity_map[]  read only   (open-addressing hash: entity id -> slot)
 *   SG_SCENE_BINDING_CAMERA     21  SgCamera    sg_camera        read/write  (GPU-driven game camera, see sgSetCamera)
 *   SG_SCENE_BINDING_ALLOC      22  GPU instance pool (sgSceneAllocInstance / sgSceneFreeInstance)
 *
 * Writing sg_instances[i].position/rotation/scale from a compute pass moves entity i on screen in the same
 * frame (the renderer culls + draws from this buffer after the gameplay passes). The CPU never overwrites
 * it except on scene load / editor edit.
 *
 * Camera priority used by the renderer: editor camera (sg_scene_set_camera, edit mode) > sg_camera when
 * sg_camera.position.w == 1 > the scene file camera. sg_camera is initialised from the scene file camera with
 * enabled = 0; a gameplay pass that calls sgSetCamera() every tick/frame takes over the view, entirely on the GPU.
 */
#ifndef SGPU_SCENE_GLSL
#define SGPU_SCENE_GLSL

#define SG_INSTANCE_ALIVE     1u   /* slot holds an entity (free slots have flags == 0) */
#define SG_INSTANCE_VISIBLE   2u   /* drawn by the renderer */
#define SG_INSTANCE_SHADOW    4u   /* casts a directional shadow */
#define SG_INSTANCE_DYNAMIC   8u   /* body.type == dynamic|kinematic (informational) */
#define SG_INSTANCE_SELECTED 16u   /* editor selection outline */
#define SG_INSTANCE_EDITOR_ONLY 32u /* hidden in game views (SG_RENDER_HIDE_EDITOR_ONLY) */
#define SG_INSTANCE_CURVED_BOUNDS 64u /* chart-authored mesh: culling follows sg_camera.params.w radius */
#define SG_INSTANCE_USER0   256u   /* bits 8..31 free for gameplay */

#define SG_NONE 0xFFFFFFFFu

struct SgInstance {
    vec4 position;   /* xyz world position (m), w = physics body index + 1 as uint bits (0 = none), see sgSceneBody */
    vec4 rotation;   /* unit quaternion xyzw */
    vec4 scale;      /* xyz scale, w = per-entity tint: packUnorm4x8(linear rgba) bits via uintBitsToFloat, 0 = none */
    uint mesh;       /* index into sg_meshes, SG_NONE = no mesh */
    uint material;   /* material override (index into sg_materials), SG_NONE = the mesh's submesh materials */
    uint entityId;   /* stable nonzero id from the scene file, 0 for free slots */
    uint flags;      /* SG_INSTANCE_* */
};                   /* 64 bytes */

struct SgMesh {
    uint firstIndex;    /* whole mesh index range (global index buffer) */
    uint indexCount;    /* 0 = removed / empty mesh */
    int  vertexOffset;
    uint vertexCount;
    vec4 bounds;        /* local bounding sphere: center xyz, radius w */
    vec4 aabbMin;       /* local AABB min xyz */
    vec4 aabbMax;       /* local AABB max xyz */
    uint submeshFirst;  /* range in the renderer's submesh table (one draw per submesh) */
    uint submeshCount;
    uint _pad0, _pad1;
};                      /* 80 bytes */

struct SgSubmesh {
    uint firstIndex;    /* global index buffer offset */
    uint indexCount;
    uint material;      /* SG_NONE = default material */
    uint _pad;
};                      /* 16 bytes */

struct SgMaterial {
    vec4  color;     /* linear base color rgb, alpha */
    vec4  emissive;  /* linear emissive rgb (already multiplied by strength), w reserved */
    float roughness;
    float metallic;
    int   texture;   /* layer in the material texture array, -1 = none */
    uint  flags;     /* SG_MATERIAL_* */
    int   normalTexture;   /* tangent-space normal map layer of the normal array (BC5 x, y), -1 = none */
    int   ormTexture;      /* occlusion-roughness-metalness layer of the ORM array (g roughness, b metalness), -1 = none */
    int   emissiveTexture; /* emissive map layer of the base array (multiplies emissive.rgb), -1 = none */
    uint  pad;
};                   /* 64 bytes */

/* A GPU view camera (sg_views[k], k < SG_SCENE_VIEWS): a second camera the renderer draws the scene from, into the
   pixels surfaces mark for it (direct views) or into its own texture (texture views). Same conventions as SgCamera. */
#define SG_SCENE_VIEWS 8
#define SG_VIEW_CLIP 1u      /* params.w flag: clip = world plane (xyz normal, w); only n.p + w >= 0 is drawn */
#define SG_VIEW_SCREEN 2u    /* params.w flag: direct views fit the whole image to the world rectangle screen* (a monitor);
                                without it a direct view is a window: each pixel shows what the view camera sees there */
struct SgViewCamera {
    vec4 position;   /* xyz eye (m), w = enabled */
    vec4 rotation;   /* unit quaternion xyzw (looks down local -Z) */
    vec4 params;     /* x = vertical fov (degrees), y = near (m), z = far (m, <= 0 = infinite), w = flags (SG_VIEW_*) as float */
    vec4 clip;       /* oblique near plane (portals): world plane, the kept side positive */
    vec4 screenCenter;   /* SG_VIEW_SCREEN: the rectangle's centre (m), */
    vec4 screenRight;    /* half extent towards the image's right (m), */
    vec4 screenUp;       /* and towards its top; the aspect is |right| / |up| */
};                   /* 112 bytes */

#define SG_MATERIAL_UNLIT       1u
#define SG_MATERIAL_ALPHA_TEST  2u   /* discard where base alpha < 0.5 */
#define SG_MATERIAL_TRANSLUCENT 4u   /* alpha blended after opaques, no depth write, not pickable, no shadow */
#define SG_MATERIAL_TWO_SIDED   8u   /* no backface culling */
#define SG_MATERIAL_BILLBOARD   16u  /* sprite: local XY quad faces the camera */
#define SG_MATERIAL_BILLBOARD_Y 32u  /* sprite: turns about world up only */
#define SG_MATERIAL_ADDITIVE    64u  /* translucent, added (colour x alpha) */

#define SG_LIGHT_POINT       0u
#define SG_LIGHT_SPOT        1u
#define SG_LIGHT_DIRECTIONAL 2u

struct SgLight {
    vec4 position;   /* xyz, w = range (m) */
    vec4 color;      /* linear rgb * intensity, w = intensity (informational) */
    vec4 direction;  /* xyz direction the light travels (normalized), w = type (SG_LIGHT_*) as float */
    vec4 spot;       /* x = cos(inner), y = cos(outer), zw reserved */
};                   /* 64 bytes */

/* GPU camera (perspective). Camera-local frame: looks down -Z, +Y up. */
struct SgCamera {
    vec4 position;   /* xyz eye (m), w = enabled (1 = the renderer uses this camera) */
    vec4 rotation;   /* unit quaternion xyzw */
    vec4 params;     /* x = vertical fov (degrees), y = near (m), z = far (m, <= 0 = infinite), w = chart culling radius (m, 0 flat) */
    vec4 chartRight; /* optional moving chart: canonical right; w = physical planet radius, 0 disables */
    vec4 chartUp;    /* canonical surface normal at the chart origin; w = lens shift x (the picture moves right by w half frames) */
    vec4 chartForward; /* canonical forward tangent; w = lens shift y (up): a view camera's rise, scene.json camera "shift": [x, y] */
    vec4 sunOverride; /* xyz towards sun in rendered coordinates; w = enabled */
};                   /* 112 bytes */

#ifndef SG_SCENE_NO_BUFFERS
#  ifndef SG_SCENE_BINDING_INSTANCES
#    define SG_SCENE_BINDING_INSTANCES 16
#  endif
#  ifndef SG_SCENE_BINDING_MESHES
#    define SG_SCENE_BINDING_MESHES 17
#  endif
#  ifndef SG_SCENE_BINDING_MATERIALS
#    define SG_SCENE_BINDING_MATERIALS 18
#  endif
#  ifndef SG_SCENE_BINDING_LIGHTS
#    define SG_SCENE_BINDING_LIGHTS 19
#  endif
#  ifndef SG_SCENE_BINDING_ENTITY_MAP
#    define SG_SCENE_BINDING_ENTITY_MAP 20
#  endif
#  ifndef SG_SCENE_BINDING_CAMERA
#    define SG_SCENE_BINDING_CAMERA 21
#  endif
#  ifndef SG_SCENE_BINDING_ALLOC
#    define SG_SCENE_BINDING_ALLOC 22
#  endif
#  ifdef SG_SCENE_READONLY_INSTANCES
#    define SG_SCENE_INSTANCES_QUALIFIER readonly
#  else
#    define SG_SCENE_INSTANCES_QUALIFIER
#  endif
layout(std430, set = 0, binding = SG_SCENE_BINDING_INSTANCES) SG_SCENE_INSTANCES_QUALIFIER buffer SgSceneInstances { SgInstance sg_instances[]; };
layout(std430, set = 0, binding = SG_SCENE_BINDING_MESHES)    readonly buffer SgSceneMeshes    { SgMesh     sg_meshes[]; };
layout(std430, set = 0, binding = SG_SCENE_BINDING_MATERIALS) buffer SgSceneMaterials          { SgMaterial sg_materials[]; };
layout(std430, set = 0, binding = SG_SCENE_BINDING_LIGHTS)    buffer SgSceneLights             { SgLight    sg_lights[]; };
#  ifndef SG_SCENE_NO_ALLOC
/* GPU instance pool ("gpu_instances": N in scene.json / "sgpu":{"gpuInstances":N}): a stack of free slots the CPU
   never hands out. top = free slots left, size = N, base = first pool slot. Use sgSceneAllocInstance / Free. */
layout(std430, set = 0, binding = SG_SCENE_BINDING_ALLOC) buffer SgSceneAlloc {
    uint sg_alloc_top;
    uint sg_alloc_size;
    uint sg_alloc_base;
    uint sg_alloc_pad;
    uint sg_alloc_stack[];
};
#  endif
#  ifndef SG_SCENE_NO_CAMERA
layout(std430, set = 0, binding = SG_SCENE_BINDING_CAMERA) buffer SgSceneCamera { SgCamera sg_camera; SgViewCamera sg_views[SG_SCENE_VIEWS]; uvec4 sg_view_flags; };
#  endif
#  ifndef SG_SCENE_NO_ENTITY_MAP
/* sg_entity_map has 2*N uints (N = power of two): pairs (entityId, slot). Empty pairs have id 0. */
layout(std430, set = 0, binding = SG_SCENE_BINDING_ENTITY_MAP) readonly buffer SgSceneEntityMap { uint sg_entity_map[]; };
#  endif
#endif

/* ------------------------------------------------------------------ quaternion / transform helpers */

vec3 sgQuatRotate(vec4 q, vec3 v) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}
vec4 sgQuatMul(vec4 a, vec4 b) {
    return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}
vec4 sgQuatAxisAngle(vec3 axis, float radians) {
    return vec4(normalize(axis) * sin(radians * 0.5), cos(radians * 0.5));
}
vec4 sgQuatConjugate(vec4 q) { return vec4(-q.xyz, q.w); }

/* local -> world for a point / normal of an instance */
vec3 sgInstancePoint(SgInstance inst, vec3 p)  { return inst.position.xyz + sgQuatRotate(inst.rotation, p * inst.scale.xyz); }
vec3 sgInstanceNormal(SgInstance inst, vec3 n) { return normalize(sgQuatRotate(inst.rotation, n / inst.scale.xyz)); }
/* octahedral unit vector encoding into [0,1]^2 (the G-buffer normal) and back */
vec2 sgOctEncode(vec3 n)
{
    n /= max(abs(n.x) + abs(n.y) + abs(n.z), 1e-20);
    vec2 e = n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
    return e * 0.5 + 0.5;
}
vec3 sgOctDecode(vec2 e)
{
    e = e * 2.0 - 1.0;
    vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
    float t = max(-n.z, 0.0);
    n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t);
    return normalize(n);
}

/* 4x4 column-major model matrix (if a pass prefers matrices) */
mat4 sgInstanceMatrix(SgInstance inst) {
    vec3 s = inst.scale.xyz;
    mat3 r = mat3(sgQuatRotate(inst.rotation, vec3(1, 0, 0)),
                  sgQuatRotate(inst.rotation, vec3(0, 1, 0)),
                  sgQuatRotate(inst.rotation, vec3(0, 0, 1)));
    return mat4(vec4(r[0] * s.x, 0), vec4(r[1] * s.y, 0), vec4(r[2] * s.z, 0), vec4(inst.position.xyz, 1));
}

#if !defined(SG_SCENE_NO_BUFFERS)
uint sgSceneInstanceCapacity() { return uint(sg_instances.length()); }

/* Physics body of an entity slot (SG_NONE if it has none); the physics module sets it. */
uint sgSceneBody(uint slot) { uint b = floatBitsToUint(sg_instances[slot].position.w); return b == 0u ? SG_NONE : b - 1u; }
#  ifndef SG_SCENE_READONLY_INSTANCES
void sgSceneSetBody(uint slot, uint body) { sg_instances[slot].position.w = uintBitsToFloat(body == SG_NONE ? 0u : body + 1u); }
/* Moves an entity slot (e.g. from a physics body). */
void sgSceneSetTransform(uint slot, vec3 position, vec4 rotation) {
    sg_instances[slot].position.xyz = position;
    sg_instances[slot].rotation = rotation;
}
#  endif

#  ifndef SG_SCENE_NO_CAMERA
/* Drive the view from the GPU (call it every tick/frame from one invocation). rot: camera looks down local -Z. */
void sgSetCamera(vec3 eye, vec4 rot, float fovDeg, float znear, float zfar) {
    sg_camera.position = vec4(eye, 1.0);
    sg_camera.rotation = rot;
    sg_camera.params.xyz = vec3(fovDeg, znear, zfar);
}
/* Hand the view back to the scene file / CPU camera. */
void sgReleaseCamera() { sg_camera.position.w = 0.0; }
/* View camera k (internal space): enables it, keeps its clip plane. */
void sgSetViewCamera(int k, vec3 eye, vec4 rot, float fovDeg, float znear, float zfar) {
    if (k < 0 || k >= SG_SCENE_VIEWS) return;
    sg_views[k].position = vec4(eye, 1.0);
    sg_views[k].rotation = rot;
    sg_views[k].params.xyz = vec3(fovDeg, znear, zfar);
}
/* Oblique near plane through point p with normal n (towards what the view shows; internal space). */
void sgSetViewClipPlane(int k, vec3 p, vec3 n) {
    if (k < 0 || k >= SG_SCENE_VIEWS) return;
    n = normalize(n);
    sg_views[k].clip = vec4(n, -dot(n, p));
    sg_views[k].params.w = float(uint(sg_views[k].params.w) | SG_VIEW_CLIP);
}
void sgClearViewClipPlane(int k) { if (k >= 0 && k < SG_SCENE_VIEWS) sg_views[k].params.w = float(uint(sg_views[k].params.w) & ~SG_VIEW_CLIP); }
/* Direct views: fit the whole image to a world rectangle (centre, half extents to its right and top; internal space). */
void sgSetViewScreen(int k, vec3 center, vec3 halfRight, vec3 halfUp) {
    if (k < 0 || k >= SG_SCENE_VIEWS) return;
    sg_views[k].screenCenter = vec4(center, 1.0);
    sg_views[k].screenRight = vec4(halfRight, 0.0);
    sg_views[k].screenUp = vec4(halfUp, 0.0);
    sg_views[k].params.w = float(uint(sg_views[k].params.w) | SG_VIEW_SCREEN);
}
void sgClearViewScreen(int k) { if (k >= 0 && k < SG_SCENE_VIEWS) sg_views[k].params.w = float(uint(sg_views[k].params.w) & ~SG_VIEW_SCREEN); }
void sgReleaseViewCamera(int k) { if (k >= 0 && k < SG_SCENE_VIEWS) sg_views[k].position.w = 0.0; }
/* Rotation that looks from eye towards target (+Y up). */
vec4 sgQuatLookAt(vec3 eye, vec3 target) {
    vec3 f = normalize(target - eye);
    vec3 r = normalize(cross(f, abs(f.y) > 0.999 ? vec3(0, 0, 1) : vec3(0, 1, 0)));
    vec3 u = cross(r, f);
    mat3 m = mat3(r, u, -f);   /* columns: local X, Y, Z in world space */
    float t = m[0][0] + m[1][1] + m[2][2];
    vec4 q;
    if (t > 0.0) { float s = sqrt(t + 1.0) * 2.0; q = vec4((m[1][2] - m[2][1]) / s, (m[2][0] - m[0][2]) / s, (m[0][1] - m[1][0]) / s, 0.25 * s); }
    else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { float s = sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2.0; q = vec4(0.25 * s, (m[1][0] + m[0][1]) / s, (m[2][0] + m[0][2]) / s, (m[1][2] - m[2][1]) / s); }
    else if (m[1][1] > m[2][2]) { float s = sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2.0; q = vec4((m[1][0] + m[0][1]) / s, 0.25 * s, (m[2][1] + m[1][2]) / s, (m[2][0] - m[0][2]) / s); }
    else { float s = sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2.0; q = vec4((m[2][0] + m[0][2]) / s, (m[2][1] + m[1][2]) / s, 0.25 * s, (m[0][1] - m[1][0]) / s); }
    return normalize(q);
}
#  endif
#  if !defined(SG_SCENE_NO_ALLOC) && !defined(SG_SCENE_READONLY_INSTANCES)
/* Takes a free instance slot from the GPU pool (SG_NONE when the pool is empty) and resets it to an alive, visible,
   shadow-casting instance at the origin with no mesh (set .mesh, .material = SG_NONE or a material, transform...).
   Don't allocate and free in the same dispatch: run allocations and frees in different passes. */
uint sgSceneAllocInstance()
{
    uint prev = atomicAdd(sg_alloc_top, 0xFFFFFFFFu);
    if (prev == 0u || prev > sg_alloc_size) { atomicAdd(sg_alloc_top, 1u); return SG_NONE; }
    uint slot = sg_alloc_stack[prev - 1u];
    sg_instances[slot].position = vec4(0.0);
    sg_instances[slot].rotation = vec4(0.0, 0.0, 0.0, 1.0);
    sg_instances[slot].scale = vec4(1.0, 1.0, 1.0, 0.0);
    sg_instances[slot].mesh = SG_NONE;
    sg_instances[slot].material = SG_NONE;
    sg_instances[slot].entityId = 0u;          /* 0 = not pickable; set your own id (< 2^31) if you need picking */
    sg_instances[slot].flags = SG_INSTANCE_ALIVE | SG_INSTANCE_VISIBLE | SG_INSTANCE_SHADOW;
    return slot;
}
/* Returns a slot taken with sgSceneAllocInstance to the pool (it stops rendering at once). */
void sgSceneFreeInstance(uint slot)
{
    if (slot < sg_alloc_base || slot >= sg_alloc_base + sg_alloc_size) return;
    sg_instances[slot].flags = 0u;
    sg_instances[slot].entityId = 0u;
    uint i = atomicAdd(sg_alloc_top, 1u);
    if (i < sg_alloc_size) sg_alloc_stack[i] = slot;
}
uint sgSceneFreeInstanceCount() { return min(sg_alloc_top, sg_alloc_size); }
#  endif
#  ifndef SG_SCENE_NO_ENTITY_MAP
/* Slot of an entity id, or SG_NONE. O(1) average (linear probing, multiplicative hash). */
uint sgSceneFindEntity(uint entityId) {
    uint n = uint(sg_entity_map.length()) / 2u;
    if (n == 0u || entityId == 0u) return SG_NONE;
    uint h = (entityId * 2654435761u) & (n - 1u);
    for (uint i = 0u; i < n; i++) {
        uint k = sg_entity_map[h * 2u];
        if (k == entityId) return sg_entity_map[h * 2u + 1u];
        if (k == 0u) return SG_NONE;
        h = (h + 1u) & (n - 1u);
    }
    return SG_NONE;
}
#  endif
#endif

/* ------------------------------------------------------------------ skinning + animation (binding 23)
   A table of buffer device addresses. Joint indices are the skeleton's internal parents-first order (equal to the
   source order when that is already parents-first, which glTF exporters and s&box models normally are).
     skins[slot]     per instance slot: skeleton, first palette entry, joint count, flags
     joints[p]       model-space joint matrices (joint -> instance model space): the palette
     pose[p]         local joint TRS (parent space); the pose pass builds joints from it every frame
     anim[slot]      playback state (stateless sampling: time = (now - start) * speed)
     skeletons, jointInfo, clips, frames: read-only asset data uploaded once */
#define SG_SKIN_SKINNED   1u
#define SG_SKIN_EXTERNAL  2u   /* joints[] written directly (ragdoll, gameplay): the pose pass leaves them alone */
#define SG_SKIN_ANIMATED  4u   /* (unused: an instance is animated while anim[slot].clipA != SG_NONE) */
#define SG_SKIN_RAGDOLL   8u   /* set by the physics module while a ragdoll drives the joints */
#define SG_SKIN_CODE     16u   /* an Animate function owns this instance's pose and palette (sgpu_anim.glsl): the ragdoll
                                  export leaves joints[] and pose[] to it and writes sg_skin_ragdollPose instead */
#define SG_ANIM_LOOP      1u

struct SgSkin      { uint skeleton; uint palette; uint jointCount; uint flags; };
struct SgSkeleton  { uint jointFirst; uint jointCount; uint rig; uint pad1; mat4 root; };   /* rig: the first skeleton with the same joints (clips are shared) */
/* nameHash: FNV-1a 32 of the joint name. span = tin | tout << 16: joint j is in the subtree of joint r when
   tin[r] <= tin[j] < tout[r]. mirror: the joint on the other side by name (hand_l <-> hand_r), itself in the centre. */
struct SgJointInfo { int parent; uint nameHash; uint span; uint mirror; mat4 inverseBind; vec4 restT; vec4 restR; vec4 restS; };
struct SgPose      { vec4 t; vec4 r; vec4 s; };
/* clip time = time + (now - start) * speed (stateless: every render of a frame samples the same pose) */
struct SgAnim      { uint clipA; float timeA; float startA; float speedA;
                     uint flagsA; uint clipB; float timeB; float startB;
                     float speedB; uint flagsB; float fadeStart; float fadeDuration;
                     float layer; uint pad0; uint pad1; uint pad2; };
/* flags: 2 step, 4 open loop (the last frame is not the first again: a loop's period is frameCount / fps) */
struct SgClip      { uint frameFirst; uint frameCount; uint jointCount; uint flags; float fps; float duration; uint skeleton; uint nameHash; };
/* world space (m, m/s), written when an animation commits (sgpu_anim.glsl). velocity.w: the joint's ragdoll weight
   of this frame (0: its part follows the animation, kinematic; > 0: simulated, blended into the pose by that much) */
struct SgBoneMotion { vec4 position; vec4 velocity; };
/* a ragdoll part as the physics module exports it for a SG_SKIN_CODE instance: model space (like joints[]),
   position.w = 1 while the joint has a simulated part, 0 otherwise */
struct SgRagdollBone { vec4 position; vec4 rotation; };

#if !defined(SG_SCENE_NO_BUFFERS) && !defined(SG_SCENE_NO_SKIN)
#  extension GL_EXT_buffer_reference : require
#  extension GL_EXT_buffer_reference_uvec2 : require
#  ifndef SG_SCENE_BINDING_SKIN
#    define SG_SCENE_BINDING_SKIN 23
#  endif
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgSkinBuf      { SgSkin d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgMat4Buf      { mat4 d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgPoseBuf      { SgPose d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgAnimBuf      { SgAnim d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgSkeletonBuf  { SgSkeleton d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgJointInfoBuf { SgJointInfo d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgClipBuf      { SgClip d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgBoneMotionBuf { SgBoneMotion d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgRagdollBoneBuf { SgRagdollBone d[]; };
layout(std430, set = 0, binding = SG_SCENE_BINDING_SKIN) readonly buffer SgSceneSkinTable {
    uvec2 sg_skin_skins, sg_skin_joints, sg_skin_pose, sg_skin_anim;
    uvec2 sg_skin_skeletons, sg_skin_jointInfo, sg_skin_clips, sg_skin_frames;
    uint  sg_skin_capacity, sg_skin_paletteSize, sg_skin_skeletonCount, sg_skin_clipCount;
    float sg_skin_now;   /* the animation clock of the last render (what the clip sampler uses) */
    uint  sg_skin_pad0, sg_skin_pad1, sg_skin_pad2;
    /* the ray scene (scene README "Ray tracing"; components/sgpu_raytrace.glsl): written after each TLAS build */
    uvec2 sg_ray_tlas;       /* top-level acceleration structure (accelerationStructureEXT(sg_ray_tlas)) */
    uvec2 sg_ray_meshes;     /* SgRayMesh per mesh id */
    uvec2 sg_ray_geoms;      /* SgRayGeom per BLAS geometry */
    uint  sg_ray_flags;      /* 1 = the TLAS is built (0: no ray tracing; traces miss) */
    uint  sg_ray_meshCount;
    uvec2 sg_skin_motion;    /* SgBoneMotion per palette entry */
    uvec2 sg_skin_ragdollPose;   /* SgRagdollBone per palette entry (written by the physics module) */
    uvec2 sg_skin_animTarget;    /* mat4 per palette entry: the joints animation alone gives a SG_SKIN_CODE instance */
    uvec2 sg_skin_pad3;
};

SgSkin sgSkinOf(uint slot) { return slot < sg_skin_capacity ? SgSkinBuf(sg_skin_skins).d[slot] : SgSkin(SG_NONE, 0u, 0u, 0u); }
bool   sgIsSkinned(uint slot) { return (sgSkinOf(slot).flags & SG_SKIN_SKINNED) != 0u; }
uint   sgJointCount(uint slot) { return sgSkinOf(slot).jointCount; }
int    sgJointParent(uint slot, uint j)
{
    SgSkin k = sgSkinOf(slot);
    if (j >= k.jointCount) return -1;
    return SgJointInfoBuf(sg_skin_jointInfo).d[SgSkeletonBuf(sg_skin_skeletons).d[k.skeleton].jointFirst + j].parent;
}
/* model-space joint matrix (joint -> instance model space) of the current frame's pose */
mat4 sgJointModel(uint slot, uint j) { SgSkin k = sgSkinOf(slot); return j < k.jointCount ? SgMat4Buf(sg_skin_joints).d[k.palette + j] : mat4(1.0); }
/* local TRS of a joint (parent space) */
SgPose sgJointLocal(uint slot, uint j) { SgSkin k = sgSkinOf(slot); return SgPoseBuf(sg_skin_pose).d[k.palette + min(j, k.jointCount - 1u)]; }
uint sgClipCount() { return sg_skin_clipCount; }
/* The local TRS (parent space) of joint j of a clip at time t (seconds, looping or clamped to the clip): what the
   clip sampler (anim.comp) computes, for gameplay that blends poses itself (ragdoll targets, procedural animation).
   The identity for an unknown clip or joint. */
SgPose sgClipSample(uint clip, uint j, float t, bool loop)
{
    SgPose none = SgPose(vec4(0.0), vec4(0.0, 0.0, 0.0, 1.0), vec4(1.0));
    if (clip >= sg_skin_clipCount) return none;
    SgClip c = SgClipBuf(sg_skin_clips).d[clip];
    if (j >= c.jointCount || c.frameCount == 0u) return none;
    float tt = c.duration <= 0.0 ? 0.0 : (loop ? t - floor(t / c.duration) * c.duration : clamp(t, 0.0, c.duration));
    float f = tt * c.fps;
    uint f0 = min(uint(f), c.frameCount - 1u);
    uint f1 = loop ? (f0 + 1u) % c.frameCount : min(f0 + 1u, c.frameCount - 1u);
    float w = (c.flags & 2u) != 0u ? 0.0 : clamp(f - float(f0), 0.0, 1.0);
    SgPoseBuf fb = SgPoseBuf(sg_skin_frames);
    SgPose a = fb.d[c.frameFirst + f0 * c.jointCount + j], b = fb.d[c.frameFirst + f1 * c.jointCount + j];
    vec4 rb = dot(a.r, b.r) < 0.0 ? -b.r : b.r;
    return SgPose(mix(a.t, b.t, w), normalize(mix(a.r, rb, w)), mix(a.s, b.s, w));
}
/* the rest (bind) local TRS of joint j of the skeleton the instance in slot is skinned with */
SgPose sgJointRest(uint slot, uint j)
{
    SgSkin k = sgSkinOf(slot);
    if (j >= k.jointCount) return SgPose(vec4(0.0), vec4(0.0, 0.0, 0.0, 1.0), vec4(1.0));
    SgJointInfo ji = SgJointInfoBuf(sg_skin_jointInfo).d[SgSkeletonBuf(sg_skin_skeletons).d[k.skeleton].jointFirst + j];
    return SgPose(ji.restT, ji.restR, ji.restS);
}
/* the transform above the skeleton's root joints (joint model matrices include it) */
mat4 sgSkeletonRoot(uint slot) { SgSkin k = sgSkinOf(slot); return k.skeleton < sg_skin_skeletonCount ? SgSkeletonBuf(sg_skin_skeletons).d[k.skeleton].root : mat4(1.0); }

float sgClipDuration(uint clip) { return clip < sg_skin_clipCount ? SgClipBuf(sg_skin_clips).d[clip].duration : 0.0; }

#  ifndef SG_SCENE_READONLY_INSTANCES
/* Gameplay pose control. Joints written with sgSetJointModel bypass the parent chain until sgReleaseJoints. */
void sgSetJointLocal(uint slot, uint j, vec3 t, vec4 q, vec3 s)
{
    SgSkin k = sgSkinOf(slot);
    if (j < k.jointCount) SgPoseBuf(sg_skin_pose).d[k.palette + j] = SgPose(vec4(t, 0.0), q, vec4(s, 0.0));
}
void sgSetJointModel(uint slot, uint j, mat4 m)
{
    SgSkin k = sgSkinOf(slot);
    if (j >= k.jointCount) return;
    SgMat4Buf(sg_skin_joints).d[k.palette + j] = m;
    SgSkinBuf(sg_skin_skins).d[slot].flags = k.flags | SG_SKIN_EXTERNAL;
}
void sgReleaseJoints(uint slot) { if (slot < sg_skin_capacity) SgSkinBuf(sg_skin_skins).d[slot].flags &= ~SG_SKIN_EXTERNAL; }

/* Playback: crossfades from whatever plays over fadeSeconds. now = the render clock (iTime in passes). */
void sgAnimPlayAt(uint slot, uint clip, float now, float speed, bool loop, float fadeSeconds, float startTime)
{
    if (slot >= sg_skin_capacity) return;
    SgAnimBuf ab = SgAnimBuf(sg_skin_anim);
    SgAnim a = ab.d[slot];
    a.clipB = a.clipA; a.timeB = a.timeA; a.startB = a.startA; a.speedB = a.speedA; a.flagsB = a.flagsA;
    a.clipA = clip; a.timeA = startTime; a.startA = now; a.speedA = speed; a.flagsA = loop ? SG_ANIM_LOOP : 0u;
    a.fadeStart = now; a.fadeDuration = (a.clipB != SG_NONE && fadeSeconds > 0.0) ? fadeSeconds : 0.0;
    if (a.layer <= 0.0) a.layer = 1.0;
    ab.d[slot] = a;
}
/* stops playback; the current pose stays */
void sgAnimStop(uint slot) { if (slot < sg_skin_capacity) { SgAnimBuf(sg_skin_anim).d[slot].clipA = SG_NONE; SgAnimBuf(sg_skin_anim).d[slot].fadeDuration = 0.0; } }
uint sgAnimClip(uint slot) { return slot < sg_skin_capacity ? SgAnimBuf(sg_skin_anim).d[slot].clipA : SG_NONE; }   /* the clip playing (fading in) */
bool sgAnimPlaying(uint slot) { return slot < sg_skin_capacity && SgAnimBuf(sg_skin_anim).d[slot].clipA != SG_NONE; }
void sgAnimSetLayer(uint slot, float weight) { if (slot < sg_skin_capacity) SgAnimBuf(sg_skin_anim).d[slot].layer = weight; }
/* uses the animation clock of the last render, so tick passes (iTime = tick time) and frame passes agree */
void sgAnimPlay(uint slot, uint clip, float speed, bool loop, float fadeSeconds) { sgAnimPlayAt(slot, clip, sg_skin_now, speed, loop, fadeSeconds, 0.0); }
float sgAnimNow() { return sg_skin_now; }
#  endif
#endif

#endif /* SGPU_SCENE_GLSL */
