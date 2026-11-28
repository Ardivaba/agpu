#version 450
#extension GL_GOOGLE_include_directive : require
/* Editor overlay: unlit, alpha blended. Colours are sRGB (UI colours); the HDR target is linear. */
#include "scene_common.glsl"

layout(set = 0, binding = B_TEXTURES) uniform sampler2DArray materialTextures;
layout(set = 0, binding = B_FONT) uniform sampler2D fontAtlas;

layout(location = 0) in vec4 vColor;
layout(location = 1) in vec2 vUV;
layout(location = 2) flat in int vTexture;
layout(location = 3) flat in vec4 vOutline;
layout(location = 4) flat in vec2 vEdge;
layout(location = 0) out vec4 outColor;

void main()
{
    vec4 c = vec4(pow(vColor.rgb, vec3(2.2)), vColor.a);
    if (vTexture == -2) {
        /* text: signed distance field, antialiased over one screen pixel, optional outline outside the edge */
        float d = texture(fontAtlas, vUV).r;
        float w = max(fwidth(d) * 0.7, 1e-4);
        float fill = smoothstep(vEdge.x - w, vEdge.x + w, d);
        if (vEdge.y > 0.0) {
            float o = smoothstep(vEdge.x - vEdge.y - w, vEdge.x - vEdge.y + w, d);
            vec3 oc = pow(vOutline.rgb, vec3(2.2));
            c = vec4(mix(oc, c.rgb, fill), mix(vOutline.a * o, vColor.a, fill));
        } else {
            c.a *= fill;
        }
        if (c.a <= 0.002) discard;
        outColor = c;
        return;
    }
    if (vTexture >= 0) c *= texture(materialTextures, vec3(vUV, float(vTexture)));
    if (c.a <= 0.002) discard;
    outColor = c;
}
