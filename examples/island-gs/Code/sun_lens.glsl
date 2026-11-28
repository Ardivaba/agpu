#ifndef ISLAND_SUN_LENS_GLSL
#define ISLAND_SUN_LENS_GLSL
// These wrappers expose existing renderer data only; all lens behavior is authored in GSharp.
#if defined(SG_COMP_SCREEN)
vec4 islandSunClip(vec3 world) {
    return abs(sg_frame.proj[2][3]) > 0.5 ? sg_frame.viewProj * vec4(world, 1.0) : vec4(0.0);
}
vec3 islandSunRay(vec2 uv) {
    // Match the native screen hook. Subtracting a reconstructed near-plane point from
    // a distant camera loses the ray to cancellation once 0.05 m is below its float ULP.
    vec2 ndc = uv * 2.0 - 1.0;
    mat4 p = sg_frame.proj;
    vec3 direction = vec3((ndc.x + p[2][0]) / p[0][0], (ndc.y + p[2][1]) / p[1][1], -1.0);
    return normalize(transpose(mat3(sg_frame.view)) * direction);
}
vec3 islandSunRight() { return vec3(sg_frame.view[0][0], sg_frame.view[1][0], sg_frame.view[2][0]); }
vec3 islandSunUp() { return vec3(sg_frame.view[0][1], sg_frame.view[1][1], sg_frame.view[2][1]); }
float islandSunRawDepth(vec2 uv) { return _sgRawDepth(uv); }
#else
vec4 islandSunClip(vec3 world) { return vec4(0.0); }
vec3 islandSunRay(vec2 uv) { return vec3(0.0, 0.0, -1.0); }
vec3 islandSunRight() { return vec3(1.0, 0.0, 0.0); }
vec3 islandSunUp() { return vec3(0.0, 1.0, 0.0); }
float islandSunRawDepth(vec2 uv) { return 0.0; }
#endif
#endif
