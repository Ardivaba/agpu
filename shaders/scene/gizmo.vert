#version 450
#extension GL_GOOGLE_include_directive : require
/* Editor gizmo shapes (cones, boxes, spheres, cylinders): one indexed draw per gizmo, firstInstance = gizmo index. */
#include "scene_common.glsl"

struct SceneGizmo { mat4 model; vec4 color; };
layout(std430, set = 0, binding = B_GIZMOS) readonly buffer Gizmos { SceneGizmo gizmos[]; };

layout(location = 0) out vec3 vNormal;
layout(location = 1) out vec4 vColor;
layout(location = 2) out vec3 vWorld;

void main() {
    SceneGizmo g = gizmos[gl_InstanceIndex];
    SceneVertex v = sceneFetchVertex(uint(gl_VertexIndex));
    vec4 w = g.model * vec4(v.position, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(transpose(inverse(mat3(g.model))) * v.normal);
    vColor = g.color;
    gl_Position = frame.viewProj * w;
}
