#version 450
#extension GL_GOOGLE_include_directive : require
/* Forward PBR-lite shading: GGX specular + Lambert diffuse, sun with PCF shadow map, up to 64 punctual
   lights, hemispherical ambient, distance fog. Outputs linear HDR color and the entity id. */
#include "scene_common.glsl"

layout(set = 0, binding = B_TEXTURES) uniform sampler2DArray materialTextures;
layout(set = 0, binding = B_SHADOW)   uniform sampler2D shadowMap;

layout(location = 0) in vec3 vWorld;
layout(location = 1) in vec3 vNormal;
layout(location = 2) in vec2 vUV;
layout(location = 3) flat in uint vSlot;
layout(location = 4) flat in uint vMaterial;

layout(location = 0) out vec4 outColor;
#ifndef TRANSLUCENT
layout(location = 1) out uvec2 outId;   /* (entity id, flags: bit 0 selected) */
#endif
#ifdef SCENE_GBUFFER
/* the thin G-buffer (scene README "G-buffer"): world normal (octahedral) + roughness + metalness, base colour + lit,
   screen motion (uv now - uv in the previous render) */
layout(location = 5) in vec4 vPrevClip;
layout(location = 2) out vec4 outNormal;
layout(location = 3) out vec4 outAlbedo;
layout(location = 4) out vec2 outVelocity;
#endif

#define SL_SHADOW_MAP shadowMap
#include "scene_lighting.glsl"   /* brdf, sunShadow, sceneShade */

void main() {
    SgInstance inst = sg_instances[vSlot];
    SgMaterial mat = sg_materials[min(vMaterial, uint(sg_materials.length()) - 1u)];

    vec4 base = mat.color;
    if (mat.texture >= 0) base *= texture(materialTextures, vec3(vUV, float(mat.texture)));
    uint tintBits = floatBitsToUint(inst.scale.w);
    if (tintBits != 0u) base *= unpackUnorm4x8(tintBits);   /* per-entity tint (linear RGBA8), 0 = none */
#ifndef TRANSLUCENT
    if ((mat.flags & SG_MATERIAL_ALPHA_TEST) != 0u && base.a < 0.5) discard;
#endif
    vec3 albedo = base.rgb;

    vec3 N = normalize(vNormal);
    vec3 V = normalize(frame.cameraPos.xyz - vWorld);
    if ((mat.flags & SG_MATERIAL_TWO_SIDED) != 0u && dot(N, V) < 0.0) N = -N;

#ifdef SCENE_GBUFFER
    outNormal = vec4(sgOctEncode(N), clamp(mat.roughness, 0.0, 1.0), clamp(mat.metallic, 0.0, 1.0));
    outAlbedo = vec4(albedo, (mat.flags & SG_MATERIAL_UNLIT) != 0u ? 0.0 : 1.0);
    vec2 prevUv = vPrevClip.w > 1e-6 ? vPrevClip.xy / vPrevClip.w * 0.5 + 0.5 : gl_FragCoord.xy * frame.viewport.zw;
    outVelocity = gl_FragCoord.xy * frame.viewport.zw - prevUv;
#endif
    vec3 col;
    if ((mat.flags & SG_MATERIAL_UNLIT) != 0u) {
        col = albedo;
    } else {
        float rough = clamp(mat.roughness, 0.03, 1.0);
        float metal = clamp(mat.metallic, 0.0, 1.0);
        col = sceneShade(vWorld, N, V, albedo, rough, metal);
    }
    /* emissive: the factor, times the self-illumination map where the material has one (a layer of the base array:
       Synty's palette emissive maps, neon and lit windows; black elsewhere) */
    vec3 emissive = mat.emissive.rgb;
    if (mat.emissiveTexture >= 0) emissive *= texture(materialTextures, vec3(vUV, float(mat.emissiveTexture))).rgb;
    col += emissive;
    col = sceneApplyFog(col, vWorld);

#ifdef TRANSLUCENT
    /* premultiplied blending: additive materials add colour x alpha and keep what's behind */
    float alpha = clamp(base.a, 0.0, 1.0);
    outColor = vec4(col * alpha, (mat.flags & SG_MATERIAL_ADDITIVE) != 0u ? 0.0 : alpha);
#else
    outColor = vec4(col, 1.0);
    outId = uvec2(inst.entityId, (inst.flags & SG_INSTANCE_SELECTED) != 0u ? 1u : 0u);
#endif
}
