/* skin_common.glsl — engine-side skinning buffers (normal SSBO bindings; gameplay uses the BDA table instead) */
#ifndef SKIN_COMMON_GLSL
#define SKIN_COMMON_GLSL
layout(std430, set = 0, binding = B_SKINS) buffer SkinSlots { SgSkin skins[]; };
mat4 trsMatrix(vec3 t, vec4 q, vec3 s)
{
    vec3 x = sgQuatRotate(q, vec3(1, 0, 0)) * s.x, y = sgQuatRotate(q, vec3(0, 1, 0)) * s.y, z = sgQuatRotate(q, vec3(0, 0, 1)) * s.z;
    return mat4(vec4(x, 0), vec4(y, 0), vec4(z, 0), vec4(t, 1));
}
#endif
