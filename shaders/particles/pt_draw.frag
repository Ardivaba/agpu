#version 450
#extension GL_GOOGLE_include_directive : require
/* pt_draw.frag — premultiplied output (alpha particles: colour x opacity, opacity; additive: colour x opacity, 0),
   depth tested by hand against the render's depth, faded near surfaces (soft particles). */
#include "pt_common.glsl"
#include "pt_frame.glsl"
layout(set = 0, binding = PT_B_DEPTH) uniform sampler2D ptSceneDepth;
layout(set = 0, binding = PT_B_TEX) uniform sampler2DArray ptTex;
layout(location = 0) in vec2 vQuad;
layout(location = 1) flat in uvec4 vPacked;
layout(location = 2) flat in uint vMeta;
layout(location = 0) out vec4 outColor;
void main()
{
    if (any(greaterThan(abs(vQuad - 0.5), vec2(0.5)))) discard;   /* outside the quad of the triangle */
    float d = texelFetch(ptSceneDepth, ivec2(gl_FragCoord.xy), 0).r;
    float zs = d > 0.0 ? frame.proj[3][2] / (d + frame.proj[2][2]) : 1e30;
    float gap = zs - 1.0 / gl_FragCoord.w;            /* the particle's view depth is its clip w */
    if (gap <= 0.0) discard;
    vec4 col = vec4(unpackHalf2x16(vPacked.x), unpackHalf2x16(vPacked.y));
    vec2 uv = unpackHalf2x16(vPacked.z) + vQuad * unpackHalf2x16(vPacked.w);
    vec4 tex = texture(ptTex, vec3(uv, float(vMeta & 0xFFu)));
    float a = col.a * tex.a;
    float soft = unpackHalf2x16(vMeta >> 16).x;
    if (soft > 0.0) a *= clamp(gap / soft, 0.0, 1.0);
    if (a <= 0.002) discard;
    outColor = vec4(col.rgb * tex.rgb * a, ((vMeta >> 8) & 1u) != 0u ? 0.0 : a);
}
