#version 460
#extension GL_GOOGLE_include_directive : require
/* UI records (src/ui/ui_module.c, shaders/components/sgpu_ui.glsl): six vertices per record, pulled from the UI
   buffer. Screen records are in render pixels of the layout size (top-left origin) and drawn into the tonemapped
   colour; world records are in units of their panel, placed by the panel's corner and axes (internal space). */
layout(set = 0, binding = 0, std430) readonly buffer SgUiBuffer { uint sg_ui[]; };
layout(set = 0, binding = 1, std140) uniform SceneFrame {
#include "../scene/scene_frame_fields.glsl"
} frame;
layout(push_constant) uniform Push { uint world; float exposure; float flipY; float pad1; } pc;

layout(location = 0) out vec2 vP;
layout(location = 1) flat out vec4 vRect;
layout(location = 2) flat out vec4 vClip;
layout(location = 3) flat out uvec4 vWords;   /* kind, colour, colour 2, u0 */
layout(location = 4) flat out vec4 vParams;   /* f0, f1, u1 bits, - */
layout(location = 5) out vec2 vUV;

float F(uint i) { return uintBitsToFloat(sg_ui[i]); }

void main()
{
    uint i = uint(gl_VertexIndex) / 6u, corner = uint(gl_VertexIndex) % 6u;
    bool world = pc.world != 0u;
    bool ok = sg_ui.length() >= 64;
    uint cap = ok ? sg_ui[world ? 9u : 8u] : 0u;
    /* the i-th in the order of drawing (ui_order.comp); past its end there is nothing */
    i = ok && i < sg_ui[world ? 46u : 45u] ? sg_ui[sg_ui[43] + (world ? sg_ui[8] : 0u) + i] : cap;
    uint at = ok ? sg_ui[world ? 28u : 27u] + i * 16u : 0u;
    uint kind = i < cap ? sg_ui[at + 10u] : 0u;
    uint panel = i < cap ? sg_ui[at + 15u] : 0u;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vP = vec2(0.0); vRect = vec4(0.0); vClip = vec4(0.0); vWords = uvec4(0u); vParams = vec4(0.0); vUV = vec2(0.0);
    if ((kind & 0xFFu) == 0u || (world && panel == 0u) || (!world && panel != 0u)) return;
    vec4 r = vec4(F(at), F(at + 1u), F(at + 2u), F(at + 3u));
    bool glyph = (kind & 0xFFu) == 3u;
    float m = glyph ? 0.0 : 1.0;
    vec2 c01 = vec2(corner == 1u || corner == 4u || corner == 5u ? 1.0 : 0.0, corner == 2u || corner == 3u || corner == 5u ? 1.0 : 0.0);
    vec2 p = mix(r.xy - m, r.zw + m, c01);
    vP = p;
    vRect = r;
    vClip = vec4(F(at + 4u), F(at + 5u), F(at + 6u), F(at + 7u));
    vWords = uvec4(kind, sg_ui[at + 8u], sg_ui[at + 9u], sg_ui[at + 13u]);
    vParams = vec4(F(at + 11u), F(at + 12u), uintBitsToFloat(sg_ui[at + 14u]), 0.0);
    if (glyph) vUV = mix(unpackUnorm2x16(sg_ui[at + 13u]), unpackUnorm2x16(sg_ui[at + 14u]), c01);
    if (world) {
        uint pa = sg_ui[26] + (panel - 1u) * 16u;
        vec3 o = vec3(F(pa), F(pa + 1u), F(pa + 2u));
        vec3 ax = vec3(F(pa + 3u), F(pa + 4u), F(pa + 5u));
        vec3 ay = vec3(F(pa + 6u), F(pa + 7u), F(pa + 8u));
        vec3 n = vec3(F(pa + 9u), F(pa + 10u), F(pa + 11u));
        if (dot(frame.cameraPos.xyz - o, n) <= 0.0) return;   /* seen from behind: panels are one-sided */
        vParams.w = frame.fogParams.z;   /* exposure */
        gl_Position = frame.viewProj * vec4(o + ax * p.x + ay * p.y, 1.0);
    } else {
        vec2 size = max(vec2(F(20u), F(21u)), vec2(1.0));
        vParams.w = frame.fogParams.z;   /* exposure (camera feeds) */
        gl_Position = vec4(p.x / size.x * 2.0 - 1.0, (1.0 - p.y / size.y * 2.0) * pc.flipY, 0.5, 1.0);
    }
}
