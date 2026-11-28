#ifndef ISLAND_VOLUMETRIC_LIGHT_GLSL
#define ISLAND_VOLUMETRIC_LIGHT_GLSL
// VolumetricLight.gs: the view's rays and the sun shadow map at points of the air (internal space: metres, +Y up).

// The sun shadow map at a point in the air: 1 lit, 0 shadowed, -1 outside the map (the caller decides). One gathered
// 2x2 bilinear compare: the froxels jitter and accumulate over frames, which is the filter. AfterOpaque kernels only
// (the engine binds this render's map there: SG_HAS_SUN_SHADOW).
float islandVolumeSunShadow(vec3 world) {
#ifdef SG_HAS_SUN_SHADOW
    if ((SL_FRAME.counts.w & SCENE_FLAG_SHADOWS) == 0u || SL_FRAME.sunDir.w == 0.0) return -1.0;
    vec4 c = SL_FRAME.shadowViewProj * vec4(world, 1.0);
    vec3 s = c.xyz / c.w;
    vec2 uv = s.xy * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || s.z < 0.0 || s.z > 1.0) return -1.0;
    float texel = SL_FRAME.fogParams.w, size = 1.0 / texel;
    vec2 st = uv * size - 0.5, f = fract(st);
    vec4 d = textureGather(SL_SHADOW_MAP, (floor(st) + 1.0) * texel, 0);   // (0,1) (1,1) (1,0) (0,0)
    vec4 l = step(d, vec4(s.z + SL_FRAME.shadowParams.x));                  // reverse-Z: lit when receiver >= occluder
    float lit = mix(mix(l.w, l.z, f.x), mix(l.x, l.y, f.x), f.y);
    // fade out towards the map's border so the hand-over to "unshadowed" never shows as an edge in the air
    vec2 edge = min(uv, 1.0 - uv);
    float border = smoothstep(0.0, 0.08, min(edge.x, edge.y));
    return mix(1.0, mix(1.0, lit, SL_FRAME.shadowParams.w), border);
#else
    return -1.0;
#endif
}

// The unit ray (internal space) of this render through screen uv (0,0 bottom left), and its eye. Render programs and
// AfterOpaque kernels (this render's camera); a fixed forward ray elsewhere.
vec3 islandViewRay(vec2 uv) {
#if defined(SG_COMP_RENDER_PROGRAM) || defined(SG_COMP_AFTER_OPAQUE)
    vec4 w = sg_frame.invViewProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0);   // reverse-Z: 1 = the near plane
    return normalize(w.xyz / w.w - sg_frame.cameraPos.xyz);
#else
    return vec3(0.0, 0.0, -1.0);
#endif
}
vec3 islandViewEye() {
#if defined(SG_COMP_RENDER_PROGRAM) || defined(SG_COMP_AFTER_OPAQUE)
    return sg_frame.cameraPos.xyz;
#else
    return vec3(0.0);
#endif
}
#endif
