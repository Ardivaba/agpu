#version 450
#extension GL_GOOGLE_include_directive : require
/* Debug / gizmo lines from a line-list SSBO filled by the editor (sg_scene_set_lines). */
#include "scene_common.glsl"

struct SceneLine { vec3 a; uint colorA; vec3 b; uint colorB; };
layout(std430, set = 0, binding = B_LINES) readonly buffer SceneLines { SceneLine lines[]; };

layout(push_constant) uniform Push { float alphaScale; } pc;
layout(location = 0) out vec4 vColor;

void main() {
    SceneLine l = lines[gl_VertexIndex >> 1];
    bool second = (gl_VertexIndex & 1) != 0;
    vec3 p = second ? l.b : l.a;
    vColor = unpackUnorm4x8(second ? l.colorB : l.colorA);
    vColor.a *= pc.alphaScale;
    gl_Position = frame.viewProj * vec4(p, 1.0);
    /* lines lying on a surface lose to it (no z-fighting speckles); the hidden part is drawn by the x-ray pass anyway.
       Reverse-Z: scaling clip z down moves the line ~0.05% further away in depth. */
    gl_Position.z *= 0.9995;
}
