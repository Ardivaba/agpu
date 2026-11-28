#version 450
#extension GL_GOOGLE_include_directive : require
/* Forward + shadow vertex shader (vertex pulling). gl_InstanceIndex = global draw index (cull.comp), which
   indexes drawInfo = (instance slot, material). SHADOW_PASS selects the light view-projection. SCENE_GBUFFER (the
   G-buffer variant) also projects the vertex where it was in this view's previous render (motion vectors). */
#include "scene_common.glsl"
#ifdef SCENE_GBUFFER
#extension GL_EXT_buffer_reference : require
#extension GL_EXT_buffer_reference_uvec2 : require
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer ScenePrevInstances { SgInstance d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer ScenePrevSkinMats { mat4 d[]; };
layout(location = 5) out vec4 vPrevClip;
#endif

layout(std430, set = 0, binding = B_DRAWINFO) readonly buffer DrawInfo { uvec2 drawInfo[]; };
layout(std430, set = 0, binding = B_SKINS) readonly buffer SkinSlots { SgSkin skins[]; };
layout(std430, set = 0, binding = B_SKINVERTS) readonly buffer SkinVerts { uvec4 skinVerts[]; };   /* joints 4x u16, weights 4x unorm16 */
layout(std430, set = 0, binding = B_SKINMATS) readonly buffer SkinMats { mat4 skinMats[]; };

layout(location = 0) out vec3 vWorld;
layout(location = 1) out vec3 vNormal;
layout(location = 2) out vec2 vUV;
layout(location = 3) flat out uint vSlot;
layout(location = 4) flat out uint vMaterial;

void main() {
    uvec2 di = drawInfo[gl_InstanceIndex];
    uint slot = di.x;
    SgInstance inst = sg_instances[slot];
    SceneVertex v = sceneFetchVertex(uint(gl_VertexIndex));
    SgSkin k = skins[slot];
#ifdef SCENE_GBUFFER
    vec3 prevLocal = v.position;
#endif
    if ((k.flags & SG_SKIN_SKINNED) != 0u) {
        uvec4 sv = skinVerts[uint(gl_VertexIndex)];
        uvec4 j = uvec4(sv.x & 0xFFFFu, sv.x >> 16, sv.y & 0xFFFFu, sv.y >> 16);
        vec4 w = vec4(unpackUnorm2x16(sv.z), unpackUnorm2x16(sv.w));
        j = min(j, uvec4(max(k.jointCount, 1u) - 1u));
        mat4 m = skinMats[k.palette + j.x] * w.x + skinMats[k.palette + j.y] * w.y + skinMats[k.palette + j.z] * w.z + skinMats[k.palette + j.w] * w.w;
#ifdef SCENE_GBUFFER
        /* the previous render's skin matrices (a per-view copy), else this render's */
        if (any(notEqual(frame.historyAddr.zw, uvec2(0u)))) {
            ScenePrevSkinMats pm = ScenePrevSkinMats(frame.historyAddr.zw);
            mat4 m0 = pm.d[k.palette + j.x] * w.x + pm.d[k.palette + j.y] * w.y + pm.d[k.palette + j.z] * w.z + pm.d[k.palette + j.w] * w.w;
            prevLocal = (m0 * vec4(prevLocal, 1.0)).xyz;
        } else prevLocal = (m * vec4(prevLocal, 1.0)).xyz;
#endif
        v.position = (m * vec4(v.position, 1.0)).xyz;
        v.normal = mat3(m) * v.normal;
    }
    vec3 world = sgInstancePoint(inst, v.position);
    vec3 normal = sgInstanceNormal(inst, v.normal);
#ifndef SHADOW_PASS
    /* sprites: the quad's local XY plane faces the camera (or turns about world up), scaled by the instance */
    uint mflags = sg_materials[min(di.y, uint(sg_materials.length()) - 1u)].flags;
    if ((mflags & (SG_MATERIAL_BILLBOARD | SG_MATERIAL_BILLBOARD_Y)) != 0u) {
        vec3 right = normalize(vec3(frame.view[0][0], frame.view[1][0], frame.view[2][0]));   /* views may carry a unit scale */
        vec3 up = normalize(vec3(frame.view[0][1], frame.view[1][1], frame.view[2][1]));
        if ((mflags & SG_MATERIAL_BILLBOARD_Y) != 0u) {
            vec3 toCam = frame.cameraPos.xyz - inst.position.xyz;
            toCam.y = 0.0;
            up = vec3(0.0, 1.0, 0.0);
            right = dot(toCam, toCam) > 1e-8 ? normalize(cross(up, toCam)) : right;
        }
        world = inst.position.xyz + right * (v.position.x * inst.scale.x) + up * (v.position.y * inst.scale.y);
        normal = normalize(cross(right, up));
    }
#endif
#ifdef SCENE_GBUFFER
    /* the previous render's transform of this slot (a per-view copy of the drawn instances) when it still holds the same
       entity and mesh; else this render's (only camera motion) */
    SgInstance prevInst = inst;
    if (any(notEqual(frame.historyAddr.xy, uvec2(0u)))) {
        SgInstance p = ScenePrevInstances(frame.historyAddr.xy).d[slot];
        if ((p.flags & SG_INSTANCE_ALIVE) != 0u && p.entityId == inst.entityId && p.mesh == inst.mesh) prevInst = p;
    }
    vec3 prevWorld = sgInstancePoint(prevInst, prevLocal);
    if ((mflags & (SG_MATERIAL_BILLBOARD | SG_MATERIAL_BILLBOARD_Y)) != 0u) prevWorld = world + (prevInst.position.xyz - inst.position.xyz);
    vPrevClip = frame.prevViewProj * vec4(prevWorld, 1.0);
#endif
    vWorld = world;
    vNormal = normal;
    vUV = v.uv;
    vSlot = slot;
    vMaterial = di.y;
#ifdef SHADOW_PASS
    gl_Position = frame.shadowViewProj * vec4(world, 1.0);
#else
    gl_Position = frame.viewProj * vec4(world, 1.0);
#endif
}
