#version 450
#extension GL_GOOGLE_include_directive : require
/* Direct views: builds view k's mask depth from the main render's ids (flag bits 8..11 = view + 1, written by the
   surfaces that show it: the components' sgShowView). The target was cleared to 0 (far: everything passes); every
   pixel not marked for this view gets 1 (near), so the view's passes only reach the marked pixels and early depth
   rejects the rest. Marks the view visible this render for camera.comp (no marked pixel: it culls everything). */
#include "scene_common.glsl"

layout(set = 0, binding = B_IDS) uniform usampler2D idTex;
layout(std430, set = 0, binding = B_CAMERA) buffer ViewCameras { SgCamera mainCam; SgViewCamera views[SG_SCENE_VIEWS]; uvec4 flags; } cams;
layout(push_constant) uniform Push { uint view; } pc;   /* k + 1 */

void main() {
    uint mark = (texelFetch(idTex, ivec2(gl_FragCoord.xy), 0).g >> 8) & 15u;
    if (mark == pc.view && cams.views[pc.view - 1u].position.w > 0.5) {   /* a disabled view leaves the surface black */
        if ((cams.flags.x & (1u << (pc.view - 1u))) == 0u) atomicOr(cams.flags.x, 1u << (pc.view - 1u));
        discard;
    }
    gl_FragDepth = 1.0;
}
