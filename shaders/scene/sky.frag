#version 450
#extension GL_GOOGLE_include_directive : require
/* Sky gradient + sun disk behind everything (drawn first, no depth). Writes entity id 0. */
#include "scene_common.glsl"

layout(set = 0, binding = B_TEXTURES) uniform sampler2DArray materialTextures;

layout(location = 0) in vec2 vNdc;
layout(location = 0) out vec4 outColor;
layout(location = 1) out uvec2 outId;
#ifdef SCENE_GBUFFER
layout(location = 2) out vec4 outNormal;    /* no surface: normal 0, albedo lit 0 */
layout(location = 3) out vec4 outAlbedo;
layout(location = 4) out vec2 outVelocity;  /* a direction at infinity: camera rotation only */
#endif

void main() {
    /* reverse-Z: ndc z = 1 is the near plane; z = 0.5 is finite even for infinite projections */
    vec4 a = frame.invViewProj * vec4(vNdc, 1.0, 1.0);
    vec4 b = frame.invViewProj * vec4(vNdc, 0.5, 1.0);
    vec3 rd = normalize(b.xyz / b.w - a.xyz / a.w);
    vec3 col;
    if (frame.skyParams.x >= 0.0) {
        /* equirectangular skybox (a layer of the material texture array) */
        vec2 uv = vec2(atan(rd.x, -rd.z) / 6.28318531 + 0.5, acos(clamp(rd.y, -1.0, 1.0)) / 3.14159265);
        col = textureLod(materialTextures, vec3(uv, frame.skyParams.x), 0.0).rgb * frame.skyParams.y;
    } else {
        col = sceneSky(rd, true);
    }
    if ((frame.counts.w & SCENE_FLAG_FOG) != 0u) {
        /* blend the horizon towards the fog color so distant geometry and sky meet */
        float h = 1.0 - clamp(abs(rd.y) * 6.0, 0.0, 1.0);
        col = mix(col, frame.fogColor.rgb, h * clamp(frame.fogColor.w * 40.0, 0.0, 1.0));
    }
    outColor = vec4(col, 1.0);
    outId = uvec2(0u);
#ifdef SCENE_GBUFFER
    outNormal = vec4(0.5, 0.5, 1.0, 0.0);
    outAlbedo = vec4(0.0);
    vec4 pc = frame.prevViewProj * vec4(rd, 0.0);
    vec2 uv = vNdc * 0.5 + 0.5;
    outVelocity = pc.w > 1e-6 ? uv - (pc.xy / pc.w * 0.5 + 0.5) : vec2(0.0);
#endif
}
