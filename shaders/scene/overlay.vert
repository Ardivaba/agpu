#version 450
#extension GL_GOOGLE_include_directive : require
/* Editor overlay (sg_game_set_overlay): one draw per batch, everything expanded to triangles here.
     TRIANGLES  one vertex per vertex
     LINES      vertex pairs; each segment becomes a screen-space quad `width` pixels wide (6 vertices)
     SPRITES    one vertex per sprite (centre + colour); a camera-facing quad (6 vertices), size in pixels or world units
     GLYPHS     (3, overlay text, scene_text.c) four records per glyph: anchor + colour, corner offset + uv0, right edge
                + uv1, down edge + outline colour; offsets in pixels from the projected anchor (or from a view-pixel
                anchor with TEXT_SCREEN), or world vectors with TEXT_WORLD_PLANE */
#include "scene_common.glsl"

struct OverlayVertex { vec3 position; uint color; };
layout(std430, set = 0, binding = B_OVERLAY) readonly buffer OverlayVerts { OverlayVertex ov[]; };

layout(push_constant) uniform Push {
    uint  primitive;   /* 0 lines, 1 triangles, 2 sprites, 3 glyphs */
    uint  first;
    uint  flags;       /* bit 3: sprite size in pixels */
    float width;       /* line width (px); glyphs: edge shift for bold (field units) */
    float bias;        /* world units towards the camera (internal meters) */
    int   texture;     /* sprites: texture layer, -1 none */
    float spriteSize;  /* sprites: pixels or meters; glyphs: outline width (field units) */
    uint  pad;
} pc;

layout(location = 0) out vec4 vColor;
layout(location = 1) out vec2 vUV;
layout(location = 2) flat out int vTexture;     /* -1 flat colour, -2 glyph (font atlas) */
layout(location = 3) flat out vec4 vOutline;    /* glyphs: outline colour */
layout(location = 4) flat out vec2 vEdge;       /* glyphs: edge threshold, outline width (field units) */

const uint TEXT_SCREEN = 16u, TEXT_WORLD_PLANE = 32u;

vec4 project(vec3 p)
{
    if (pc.bias != 0.0) p += normalize(frame.cameraPos.xyz - p) * pc.bias;
    return frame.viewProj * vec4(p, 1.0);
}

void main()
{
    vTexture = -1;
    vUV = vec2(0.0);
    vOutline = vec4(0.0);
    vEdge = vec2(0.5, 0.0);
    uint idx = uint(gl_VertexIndex);
    if (pc.primitive == 1u) {
        OverlayVertex v = ov[pc.first + idx];
        vColor = unpackUnorm4x8(v.color);
        gl_Position = project(v.position);
        return;
    }
    uint item = idx / 6u, corner = idx % 6u;
    const vec2 quad[6] = vec2[6](vec2(-1, -1), vec2(1, -1), vec2(1, 1), vec2(-1, -1), vec2(1, 1), vec2(-1, 1));
    if (pc.primitive == 3u) {
        uint g = pc.first + item * 4u;
        OverlayVertex r0 = ov[g], r1 = ov[g + 1u], r2 = ov[g + 2u], r3 = ov[g + 3u];
        vec2 st = vec2(quad[corner].x * 0.5 + 0.5, 0.5 - quad[corner].y * 0.5);   /* s along the right edge, t down */
        vUV = mix(unpackUnorm2x16(r1.color), unpackUnorm2x16(r2.color), st);
        vColor = unpackUnorm4x8(r0.color);
        vOutline = unpackUnorm4x8(r3.color);
        vEdge = vec2(0.5 - pc.width, pc.spriteSize);
        vTexture = -2;
        if ((pc.flags & TEXT_WORLD_PLANE) != 0u) {
            gl_Position = project(r0.position + r1.position + r2.position * st.x + r3.position * st.y);
            return;
        }
        vec2 px = r1.position.xy + r2.position.xy * st.x + r3.position.xy * st.y;   /* pixels, x right, y down */
        vec4 c = (pc.flags & TEXT_SCREEN) != 0u
            ? vec4(r0.position.x * 2.0 * frame.viewport.z - 1.0, 1.0 - r0.position.y * 2.0 * frame.viewport.w, 0.5, 1.0)
            : project(r0.position);
        if (c.w < 1e-4) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec4(0.0); return; }
        c.xy += vec2(px.x, -px.y) * 2.0 * frame.viewport.zw * c.w;
        gl_Position = c;
        return;
    }
    if (pc.primitive == 0u) {
        OverlayVertex a = ov[pc.first + item * 2u], b = ov[pc.first + item * 2u + 1u];
        vec4 ca = project(a.position), cb = project(b.position);
        /* clip the segment against the near side (w > eps) so it can be expanded in screen space */
        const float eps = 1e-4;
        if (ca.w < eps && cb.w < eps) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec4(0.0); return; }
        if (ca.w < eps) ca = mix(ca, cb, (eps - ca.w) / (cb.w - ca.w));
        if (cb.w < eps) cb = mix(cb, ca, (eps - cb.w) / (ca.w - cb.w));
        vec2 sa = ca.xy / ca.w * frame.viewport.xy * 0.5, sb = cb.xy / cb.w * frame.viewport.xy * 0.5;
        vec2 d = sb - sa;
        vec2 dir = dot(d, d) > 1e-12 ? normalize(d) : vec2(1.0, 0.0);
        vec2 n = vec2(-dir.y, dir.x) * max(pc.width, 1.0) * 0.5;
        bool atB = quad[corner].x > 0.0;
        vec4 c = atB ? cb : ca;
        c.xy += n * quad[corner].y * 2.0 * frame.viewport.zw * c.w;
        vColor = unpackUnorm4x8(atB ? b.color : a.color);
        gl_Position = c;
        return;
    }
    /* sprites */
    OverlayVertex v = ov[pc.first + item];
    vec4 c = project(v.position);
    vec2 off = quad[corner];
    if ((pc.flags & 8u) != 0u) c.xy += off * pc.spriteSize * frame.viewport.zw * c.w;      /* pixels (diameter) */
    else c.xy += off * pc.spriteSize * 0.5 * vec2(frame.proj[0][0], frame.proj[1][1]);    /* world units */
    vColor = unpackUnorm4x8(v.color);
    vUV = vec2(off.x * 0.5 + 0.5, 0.5 - off.y * 0.5);
    vTexture = pc.texture;
    gl_Position = c;
}
