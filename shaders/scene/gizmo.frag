#version 450
#extension GL_GOOGLE_include_directive : require
#include "scene_common.glsl"
layout(location = 0) in vec3 vNormal;
layout(location = 1) in vec4 vColor;
layout(location = 2) in vec3 vWorld;
layout(location = 0) out vec4 outColor;
void main() {
    /* colors are sRGB like UI colors; simple headlight shading so shapes read as 3D */
    vec3 V = normalize(frame.cameraPos.xyz - vWorld);
    float l = 0.55 + 0.45 * abs(dot(normalize(vNormal), V));
    outColor = vec4(pow(vColor.rgb, vec3(2.2)) * l, vColor.a);
}
