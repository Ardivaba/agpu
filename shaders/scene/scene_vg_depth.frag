#version 450
#extension GL_GOOGLE_include_directive : require
/* Camera-space depth-only coverage, identical alpha cutouts to forward.frag. Translucent lists are excluded
   by the scheduler; they must never become opaque HiZ occluders. */
#include "scene_common.glsl"
layout(set=0,binding=B_TEXTURES) uniform sampler2DArray materialTextures;
layout(location=2) in vec2 vUV;
layout(location=3) flat in uint vSlot;
layout(location=4) flat in uint vMaterial;
void main() {
    SgMaterial mat=sg_materials[min(vMaterial,uint(sg_materials.length())-1u)];
    if((mat.flags&SG_MATERIAL_ALPHA_TEST)==0u) return;
    float alpha=mat.color.a;
    if(mat.texture>=0) alpha*=texture(materialTextures,vec3(vUV,float(mat.texture))).a;
    uint tint=floatBitsToUint(sg_instances[vSlot].scale.w);
    if(tint!=0u) alpha*=unpackUnorm4x8(tint).a;
    if(alpha<0.5) discard;
}
