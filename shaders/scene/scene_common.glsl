/* scene_common.glsl — internal include for the scene renderer's own pipelines (not for gameplay). */
#ifndef SCENE_COMMON_GLSL
#define SCENE_COMMON_GLSL

/* Engine-internal binding layout (independent of the gameplay layout in sgpu_scene.glsl). */
#define B_FRAME      0
#define B_INSTANCES  1
#define B_MESHES     2
#define B_MATERIALS  3
#define B_LIGHTS     4
#define B_VERTICES   5
#define B_TEXTURES   6
#define B_SHADOW     7
#define B_LINES      8
#define B_DRAWS      9
#define B_COUNTS     10
#define B_HDR        11
#define B_DEPTH      12
#define B_IDS        13
#define B_OUT_LDR    14
#define B_OUT_LIN    15
#define B_CAMERA     16
#define B_SUBMESHES  17
#define B_DRAWINFO   18
#define B_GIZMOS     19
#define B_OVERLAY    20
#define B_SKINS      21
#define B_SKINVERTS  22
#define B_SKINMATS   23
#define B_JOINTS     24
#define B_POSE       25
#define B_ANIM       26
#define B_SKELETONS  27
#define B_JOINTINFO  28
#define B_CLIPS      29
#define B_FRAMES     30
#define B_PREV       31   /* render interpolation: instances at the start of the last tick */
#define B_FONT       32   /* overlay text: the built-in font's SDF atlas (R8) */
#define B_BLOOM      33   /* exposed HDR bloom, main-view composite only */
#define B_EXPOSURE   34   /* auto-exposure histogram + scale (per view), composite and exposure passes */
#define B_VELOCITY   35   /* G-buffer velocity (taa.comp) */
#define B_PREVHDR    36   /* the previous render's final HDR, bilinear clamp (taa.comp's history) */
#define B_TAA        37   /* taa.comp's output */
#define B_NORMALTEX  38   /* material normal maps (BC5 x, y), SgMaterial.normalTexture: forward.frag */
#define B_ORMTEX     39   /* material occlusion-roughness-metalness maps, SgMaterial.ormTexture: forward.frag */

#define SG_SCENE_BINDING_INSTANCES B_INSTANCES
#define SG_SCENE_BINDING_MESHES    B_MESHES
#define SG_SCENE_BINDING_MATERIALS B_MATERIALS
#define SG_SCENE_BINDING_LIGHTS    B_LIGHTS
#define SG_SCENE_NO_ENTITY_MAP
#define SG_SCENE_NO_ALLOC
#define SG_SCENE_NO_SKIN
#define SG_SCENE_BINDING_CAMERA B_CAMERA
#if !defined(SCENE_FRAME_WRITABLE) && !defined(SCENE_CAMERA_READABLE)
#  define SG_SCENE_NO_CAMERA
#endif
#define SG_SCENE_READONLY_INSTANCES
#include "sgpu_scene.glsl"

/* Must match scene_frame in src/scene/scene_internal.h (std140, vec4-aligned only). */
#ifdef SCENE_FRAME_WRITABLE
layout(std430, set = 0, binding = B_FRAME) buffer SceneFrame {
#include "scene_frame_fields.glsl"
} frame;
#else
layout(std140, set = 0, binding = B_FRAME) uniform SceneFrame {
#include "scene_frame_fields.glsl"
} frame;
#endif

#define SCENE_FLAG_GRID     1u
#define SCENE_FLAG_OUTLINE  2u
#define SCENE_FLAG_SHADOWS  4u
#define SCENE_FLAG_FOG      8u
#define SCENE_FLAG_HIDE_EDITOR_ONLY 16u
#define SCENE_FLAG_VIEW     32u
#define SCENE_FLAG_UNROLLED 64u
#define SCENE_FLAG_GBUFFER  128u   /* the opaque pass writes the thin G-buffer (normal, albedo, velocity) */

layout(std430, set = 0, binding = B_VERTICES) readonly buffer SceneVertices { float vertices[]; };

struct SceneVertex { vec3 position; vec3 normal; vec2 uv; };
SceneVertex sceneFetchVertex(uint i) {
    uint b = i * 8u;
    SceneVertex v;
    v.position = vec3(vertices[b + 0u], vertices[b + 1u], vertices[b + 2u]);
    v.normal   = vec3(vertices[b + 3u], vertices[b + 4u], vertices[b + 5u]);
    v.uv       = vec2(vertices[b + 6u], vertices[b + 7u]);
    return v;
}

#include "scene_lighting.glsl"   /* sceneSky, sceneApplyFog (frame) */

/* v = a texel of the id target: (entity id, flags) */
bool sceneIsSelected(uvec2 v) {
    if ((v.y & 1u) != 0u) return true;
    uint id = v.x;
    if (id == 0u) return false;
    for (int i = 0; i < 2; i++) {
        uvec4 s = frame.selection[i];
        if (s.x == id || s.y == id || s.z == id || s.w == id) return true;
    }
    return false;
}

vec3 sceneUnpackColor(uint c, out float a) {
    vec4 v = unpackUnorm4x8(c);
    a = v.a;
    return v.rgb;
}

#endif
