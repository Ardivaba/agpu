#version 450
#extension GL_GOOGLE_include_directive : require
/* Debug-only material override. Keep the normal renderer's alpha test, tint, transparent/additive blending,
   and entity-ID output; only surviving virtual-geometry fragments receive diagnostic colour. */
#include "scene_common.glsl"
#include "scene_vg_debug.glsl"

layout(set = 0, binding = B_TEXTURES) uniform sampler2DArray materialTextures;
layout(push_constant) uniform DebugPush { uint mode; } debug;
layout(location = 2) in vec2 vUV;
layout(location = 3) flat in uint vSlot;
layout(location = 4) flat in uint vDebugDraw;
layout(location = 0) out vec4 outColor;
#ifndef TRANSLUCENT
layout(location = 1) out uvec2 outId;
#endif

void main() {
    uvec4 record = sg_vg_debug_records[vDebugDraw];
    SgInstance inst = sg_instances[vSlot];
    SgMaterial mat = sg_materials[min(record.x, uint(sg_materials.length()) - 1u)];
    vec4 base = mat.color;
    if (mat.texture >= 0) base *= texture(materialTextures, vec3(vUV, float(mat.texture)));
    uint tintBits = floatBitsToUint(inst.scale.w);
    if (tintBits != 0u) base *= unpackUnorm4x8(tintBits);
#ifndef TRANSLUCENT
    if ((mat.flags & SG_MATERIAL_ALPHA_TEST) != 0u && base.a < 0.5) discard;
#endif
    vec3 color = sgVgDebugColor(record, debug.mode);
#ifdef TRANSLUCENT
    float alpha = clamp(base.a, 0.0, 1.0);
    outColor = vec4(color * alpha, (mat.flags & SG_MATERIAL_ADDITIVE) != 0u ? 0.0 : alpha);
#else
    outColor = vec4(color, 1.0);
    outId = uvec2(inst.entityId, (inst.flags & SG_INSTANCE_SELECTED) != 0u ? 1u : 0u);
#endif
}
