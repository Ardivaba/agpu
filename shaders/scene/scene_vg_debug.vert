#version 450
#extension GL_GOOGLE_include_directive : require
/* Debug-only rigid virtual geometry. The material in debug drawInfo is an absolute draw-record index;
   recover the authored material before applying exactly the forward shader's billboard transform. */
#include "scene_common.glsl"
#include "scene_vg_debug.glsl"

layout(std430, set = 0, binding = B_DRAWINFO) readonly buffer DrawInfo { uvec2 drawInfo[]; };
layout(location = 0) out vec3 vWorld;
layout(location = 1) out vec3 vNormal;
layout(location = 2) out vec2 vUV;
layout(location = 3) flat out uint vSlot;
layout(location = 4) flat out uint vDebugDraw;

void main() {
    uvec2 di = drawInfo[gl_InstanceIndex];
    SgInstance inst = sg_instances[di.x];
    SceneVertex v = sceneFetchVertex(uint(gl_VertexIndex));
    vec3 world = sgInstancePoint(inst, v.position);
    vec3 normal = sgInstanceNormal(inst, v.normal);
    uint material = sg_vg_debug_records[di.y].x;
    uint mflags = sg_materials[min(material, uint(sg_materials.length()) - 1u)].flags;
    if ((mflags & (SG_MATERIAL_BILLBOARD | SG_MATERIAL_BILLBOARD_Y)) != 0u) {
        vec3 right = normalize(vec3(frame.view[0][0], frame.view[1][0], frame.view[2][0]));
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
    vWorld = world;
    vNormal = normal;
    vUV = v.uv;
    vSlot = di.x;
    vDebugDraw = di.y;
    gl_Position = frame.viewProj * vec4(world, 1.0);
}
