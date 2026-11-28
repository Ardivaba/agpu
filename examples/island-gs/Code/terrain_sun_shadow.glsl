#ifndef ISLAND_TERRAIN_SUN_SHADOW_GLSL
#define ISLAND_TERRAIN_SUN_SHADOW_GLSL
// Terrain receivers only. Props and water keep the native sunShadow filter unchanged.
vec3 islandTerrainPlaneNormal(vec3 world, vec3 fallback) {
#if (defined(SG_COMP_MESH_FRAGMENT) && !defined(SG_COMP_MESH_SHADOW)) || (defined(SG_RENDER_PIXEL) && defined(SGPU_SCENE_GLSL))
    vec3 n = cross(dFdx(world), dFdy(world));
    float q = dot(n, n);
    if (q > 1e-20) {
        n *= inversesqrt(q);
        return dot(n, fallback) >= 0.0 ? n : -n;
    }
#endif
    return fallback;
}

float islandTerrainSunShadow(vec3 world, vec3 N) {
#if (defined(SG_COMP_MESH_FRAGMENT) && !defined(SG_COMP_MESH_SHADOW)) || (defined(SG_RENDER_PIXEL) && defined(SGPU_SCENE_GLSL))
    if ((SL_FRAME.counts.w & SCENE_FLAG_SHADOWS) == 0u || SL_FRAME.sunDir.w == 0.0) return 1.0;
    // Plane filtering removes the filter-width acne without separating the receiver
    // by a whole shadow texel. Retain the authored physical normal/depth biases.
    vec3 p = world + N * max(SL_FRAME.shadowConfig.y, 0.0);
    vec4 c = SL_FRAME.shadowViewProj * vec4(p, 1.0);
    vec3 s = c.xyz / c.w;
    vec2 uv = s.xy * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || s.z < 0.0 || s.z > 1.0) return 1.0;

    // The directional map is orthographic: rows are orthogonal scaled world axes.
    // Intersecting the receiver plane with each light ray gives this exact z/uv
    // gradient. The factor2 converts NDC x/y to texture coordinates; z stays0..1.
    mat4 vp = SL_FRAME.shadowViewProj;
    vec3 X = vec3(vp[0][0], vp[1][0], vp[2][0]);
    vec3 Y = vec3(vp[0][1], vp[1][1], vp[2][1]);
    vec3 Z = vec3(vp[0][2], vp[1][2], vp[2][2]);
    float zScale = length(Z), facing = dot(N, Z) / max(zScale, 1e-12);
    // A near-parallel receiver has an unbounded plane intersection. Such triangles
    // receive vanishing direct sunlight; use the stable native fallback there.
    if (facing <= 0.02) return sunShadow(world, N);
    vec2 gradient = -2.0 * vec2(dot(N, X) / dot(X, X), dot(N, Y) / dot(Y, Y))
                    * (dot(Z, Z) / dot(N, Z));
    float texel = SL_FRAME.fogParams.w, size = 1.0 / texel;
    float bias = SL_FRAME.shadowParams.x, radius = max(SL_FRAME.shadowParams.z, 0.0);
    float lit = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 suv = uv + vec2(x, y) * texel * radius;
        vec2 st = suv * size - 0.5, base = floor(st), f = fract(st);
        vec4 d = textureGather(SL_SHADOW_MAP, (base + 1.0) * texel, 0);
        // textureGather order: (0,1), (1,1), (1,0), (0,0).
        vec4 dx = (base.x + 0.5 + vec4(0.0, 1.0, 1.0, 0.0)) * texel - uv.x;
        vec4 dy = (base.y + 0.5 + vec4(1.0, 1.0, 0.0, 0.0)) * texel - uv.y;
        vec4 receiver = vec4(s.z + bias) + gradient.x * dx + gradient.y * dy;
        vec4 l = step(d, receiver); // reverse-Z: receiver >= occluder is lit.
        lit += mix(mix(l.w, l.z, f.x), mix(l.x, l.y, f.x), f.y);
    }
    return mix(1.0, lit / 9.0, SL_FRAME.shadowParams.w);
#else
    return 1.0;
#endif
}
#endif
