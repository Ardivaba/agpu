#version 460
#extension GL_GOOGLE_include_directive : require
#extension GL_EXT_nonuniform_qualifier : require
/* UI records: rounded boxes with borders and gradients, soft shadows, glyphs from the signed distance field atlas,
   images from the components' texture array. Screen: sRGB in, sRGB out (the tonemapped image), blended like a browser.
   World: the same sRGB colour turned into the linear HDR value that the composite's exposure + ACES maps back to it. */
layout(set = 0, binding = 2) uniform sampler2DArray uiFont;
layout(set = 1, binding = 0) uniform sampler2D sg_comp_textures[64];
layout(push_constant) uniform Push { uint world; float exposure; float flipY; float pad1; } pc;

layout(location = 0) in vec2 vP;
layout(location = 1) flat in vec4 vRect;
layout(location = 2) flat in vec4 vClip;
layout(location = 3) flat in uvec4 vWords;
layout(location = 4) flat in vec4 vParams;
layout(location = 5) in vec2 vUV;
layout(location = 0) out vec4 outColor;

float sdRoundBox(vec2 p, vec2 h, float r)
{
    r = min(r, min(h.x, h.y));
    vec2 q = abs(p) - h + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 linearToSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
float srgbToLinear(float c) { return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
/* inverse of the composite's ACES fit (scene/composite.comp) */
float untone(float y)
{
    y = clamp(y, 0.0, 0.9);   /* brighter values bloat blended edges once tonemapped */
    float a = 2.51 - 2.43 * y, b = 0.03 - 0.59 * y, c = -0.14 * y;
    return (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
}

void main()
{
    if (vP.x < vClip.x || vP.y < vClip.y || vP.x >= vClip.z || vP.y >= vClip.w) discard;
    uint kind = vWords.x & 0xFFu;
    vec4 col = unpackUnorm4x8(vWords.y);
    float px = max(length(vec2(length(dFdx(vP)), length(dFdy(vP)))) * 0.7071, 1e-4);   /* record units per pixel */
    vec2 h = (vRect.zw - vRect.xy) * 0.5;
    vec2 q = vP - (vRect.xy + h);
    vec4 c = vec4(0.0);
    if (kind == 1u) {          /* box: fill (or a vertical gradient), border inside the edge */
        float d = sdRoundBox(q, h, vParams.x);
        float outer = clamp(0.5 - d / px, 0.0, 1.0);
        bool gradient = (vWords.x & 0x100u) != 0u;
        vec4 fill = gradient ? mix(col, unpackUnorm4x8(vWords.z), clamp((vP.y - vRect.y) / max(vRect.w - vRect.y, 1e-4), 0.0, 1.0)) : col;
        vec4 inside = fill;
        float bw = vParams.y;
        if (bw > 0.0) {
            vec4 border = gradient ? unpackUnorm4x8(vWords.w) : unpackUnorm4x8(vWords.z);
            float inner = clamp(0.5 - (d + bw) / px, 0.0, 1.0);
            /* the border band over the fill: composite "over" in premultiplied space, then back */
            vec4 b = vec4(border.rgb * border.a, border.a), f = vec4(fill.rgb * fill.a, fill.a);
            vec4 band = b + f * (1.0 - b.a);
            vec4 pm = mix(band, f, inner);
            inside = pm.a > 0.0 ? vec4(pm.rgb / pm.a, pm.a) : vec4(0.0);
        }
        c = vec4(inside.rgb, inside.a * outer);
    } else if (kind == 2u) {   /* shadow: the record is the box grown by the blur; radius f0, blur f1 */
        float blur = max(vParams.y, px);
        float d = sdRoundBox(q, max(h - blur, vec2(0.0)), max(vParams.x - blur, 0.0));
        float a = 1.0 - smoothstep(-blur, blur, d);
        c = vec4(col.rgb, col.a * a * a);
    } else if (kind == 3u) {   /* glyph: weight moves the edge out (bold) */
        float s = texture(uiFont, vec3(vUV, float((vWords.x >> 16u) & 0xFFu))).r;
        float edge = 0.5 - 0.09 * clamp(vParams.x, 0.0, 1.5);
        float soft = float((vWords.x >> 8u) & 0xFFu) / 510.0;   /* shadows: a blurred edge */
        float w = max(fwidth(s) * 0.75, 1e-4) + soft;
        float fill = smoothstep(edge - w, edge + w, s);
        float ow = vParams.y;                                     /* outline: the band of the field outside the edge */
        if (ow > 0.0) {
            vec4 oc = unpackUnorm4x8(vWords.z);
            float o = smoothstep(edge - ow - w, edge - ow + w, s);
            c = vec4(mix(oc.rgb, col.rgb, fill), mix(oc.a * o, col.a, fill));
        } else c = vec4(col.rgb, col.a * fill);
    } else if (kind == 4u) {   /* image: slot in u0, uv rect (u0, v0) in u1, (u1, v1) in colour 2; radius f0 */
        vec2 t = clamp((vP - vRect.xy) / max(vRect.zw - vRect.xy, vec2(1e-4)), 0.0, 1.0);
        if ((vWords.x & 0x400u) != 0u) t = vec2(t.y, 1.0 - t.x);   /* turned a quarter clockwise */
        vec2 uv0 = unpackHalf2x16(floatBitsToUint(vParams.z)), uv1 = unpackHalf2x16(vWords.z);
        vec4 tex = texture(sg_comp_textures[nonuniformEXT(vWords.w)], mix(uv0, uv1, t));
        if ((vWords.x & 0x200u) != 0u) { tex.a = 1.0; if (pc.world == 0u) tex.rgb = linearToSrgb(aces(max(tex.rgb, 0.0) * vParams.w)); }
        float d = sdRoundBox(q, h, vParams.x);
        c = vec4(tex.rgb * col.rgb, tex.a * col.a * clamp(0.5 - d / px, 0.0, 1.0));
    }
    else if (kind == 5u) {     /* grid: lines every f0 from the record's top left, f1 wide */
        vec2 cell = vec2(max(vParams.x, 1e-3));
        vec2 off = abs(fract((vP - vRect.xy) / cell + 0.5) - 0.5) * cell;
        c = vec4(col.rgb, col.a * clamp(0.5 + (vParams.y * 0.5 - min(off.x, off.y)) / px, 0.0, 1.0));
    }
    if (c.a <= 0.0) discard;
    if (pc.world != 0u && (vWords.x & 0x2FFu) != 0x204u) {   /* not a feed: already linear HDR */
        float e = max(vParams.w, 1e-4);   /* the frame's exposure */
        c.rgb = vec3(untone(srgbToLinear(c.r)), untone(srgbToLinear(c.g)), untone(srgbToLinear(c.b))) / e;
    }
    outColor = vec4(c.rgb * c.a, c.a);
}
