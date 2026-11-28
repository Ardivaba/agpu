#version 450
#extension GL_GOOGLE_include_directive : require
/* pt_draw.vert — one triangle per sorted draw record, the quad inscribed in it (three vertices instead of six: a million
   small particles are bound by vertices and triangle setup, not by pixels); the fragment shader cuts the quad out.
   Few varyings: the quad coordinate, and one flat uvec4 + uint per particle. */
#include "pt_common.glsl"
#include "pt_frame.glsl"
layout(std430, binding = PT_B_DRAWS) readonly buffer Draws { PtDraw draws[]; };
layout(location = 0) out vec2 vQuad;              /* 0..1 inside the quad */
layout(location = 1) flat out uvec4 vPacked;      /* colour (half rgba), uv offset (half2), uv scale (half2) */
layout(location = 2) flat out uint vMeta;         /* texture layer (8 bits) | flags << 8 | soft range (half) << 16 */

void main()
{
    uint id = uint(gl_VertexIndex) / 3u, k = uint(gl_VertexIndex) % 3u;
    vec2 q = k == 0u ? vec2(-1.0, -1.0) : (k == 1u ? vec2(3.0, -1.0) : vec2(-1.0, 3.0));
    PtDraw d = draws[id];
    vec3 world = d.center.xyz + d.ax.xyz * q.x + d.ay.xyz * q.y;
    gl_Position = frame.viewProj * vec4(world, 1.0);
    vQuad = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5);
    vPacked = uvec4(d.col.x, d.col.y, d.col.w, packHalf2x16(vec2(d.ax.w, d.ay.w)));
    vMeta = (d.col.z & 0xFFu) | (((d.col.z >> 16) & 0xFFu) << 8) | (packHalf2x16(vec2(d.center.w, 0.0)) << 16);
}
