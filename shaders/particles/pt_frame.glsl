/* pt_frame.glsl — the render's frame constants and the scene's lighting (sun + shadow map, lights, ambient, fog) for the
   particle passes that run per render. */
#ifndef PT_FRAME_GLSL
#define PT_FRAME_GLSL
#define SG_SCENE_NO_BUFFERS
#include "sgpu_scene.glsl"
layout(std140, set = 0, binding = PT_B_FRAME) uniform SceneFrame {
#include "scene_frame_fields.glsl"
} frame;
#define SCENE_FLAG_SHADOWS  4u
#define SCENE_FLAG_FOG      8u
#ifdef PT_LIT
layout(std430, set = 0, binding = PT_B_LIGHTS) readonly buffer Lights { SgLight sg_lights[]; };
layout(set = 0, binding = PT_B_SHADOW) uniform sampler2D ptShadowMap;
#define SL_SHADOW_MAP ptShadowMap
#endif
#include "scene_lighting.glsl"

/* fog amount at a world point (sceneApplyFog's), 0..1 */
float ptFog(vec3 worldPos)
{
    if ((frame.counts.w & SCENE_FLAG_FOG) == 0u) return 0.0;
    vec3 d = worldPos - frame.cameraPos.xyz;
    float dist = max(length(d) - frame.fogParams.x, 0.0);
    float f = 1.0 - exp(-frame.fogColor.w * dist);
    if (frame.fogParams.y > 0.0) f *= exp(-frame.fogParams.y * max(worldPos.y, 0.0));
    return clamp(f, 0.0, 1.0);
}

#ifdef PT_LIT
/* the sun's shadow at a point: one bilinear 2x2 lookup (the scene's 3x3 PCF is for surfaces; a million particles
   take the cheap one) */
float ptSunShadow(vec3 p)
{
    if ((frame.counts.w & SCENE_FLAG_SHADOWS) == 0u || frame.sunDir.w == 0.0) return 1.0;
    vec4 c = frame.shadowViewProj * vec4(p + frame.sunDir.xyz * frame.shadowParams.y, 1.0);
    vec3 s = c.xyz / c.w;
    vec2 uv = s.xy * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || s.z < 0.0 || s.z > 1.0) return 1.0;
    float size = 1.0 / frame.fogParams.w;
    vec2 st = uv * size - 0.5;
    vec2 f = fract(st);
    vec4 dd = textureGather(ptShadowMap, (floor(st) + 1.0) / size, 0);
    vec4 l = step(dd, vec4(s.z + frame.shadowParams.x));
    float lit = mix(mix(l.w, l.z, f.x), mix(l.x, l.y, f.x), f.y);
    return mix(1.0, lit, frame.shadowParams.w);
}

/* light reaching a particle (a thin translucent puff: no normal, half of the light wraps around) */
vec3 ptLight(vec3 p, float shadowAmount)
{
    vec3 col = frame.ambient.rgb;
    float sh = 1.0;
    if (shadowAmount > 0.0) sh = mix(1.0, ptSunShadow(p), shadowAmount);
    col += frame.sunColor.rgb * (0.6 / 3.14159265) * sh;
    uint lc = min(frame.counts.y, 64u);
    for (uint i = 0u; i < lc; i++) {
        SgLight l = sg_lights[i];
        uint type = uint(l.direction.w + 0.5);
        if (type == SG_LIGHT_DIRECTIONAL) { col += l.color.rgb * (0.6 / 3.14159265); continue; }
        vec3 d = l.position.xyz - p;
        float range = max(l.position.w, 1e-3);
        float x = dot(d, d) / (range * range);
        if (x >= 1.0) continue;
        float w = 1.0 - x;
        float atten = w * w;
        if (type == SG_LIGHT_SPOT) atten *= smoothstep(l.spot.y, l.spot.x, dot(-normalize(d), normalize(l.direction.xyz)));
        col += l.color.rgb * (atten * 0.6);
    }
    return col;
}
#endif
#endif
