/* Debug-only draw metadata. Normal material shaders never include this file.
 * Records are (material ID, stable cluster key, LOD level, residency flags).
 * Flags: 1 emergency complete fallback, 2 retained coarse while finer pages stream, 4 pinned. */
#ifndef SG_SCENE_VG_DEBUG_GLSL
#define SG_SCENE_VG_DEBUG_GLSL
layout(std430, set = 0, binding = 27) readonly buffer SgVgDebugRecords { uvec4 sg_vg_debug_records[]; };
vec3 sgVgDebugColor(uvec4 sg_debug_record, uint sg_debug_mode) {
    if (sg_debug_mode == 3u) {
        if ((sg_debug_record.w & 1u) != 0u) return vec3(1.0, 0.06, 0.04);
        if ((sg_debug_record.w & 2u) != 0u) return vec3(1.0, 0.55, 0.035);
        if ((sg_debug_record.w & 4u) != 0u) return vec3(0.05, 0.5, 1.0);
        return vec3(0.08, 0.8, 0.22);
    }
    if (sg_debug_mode == 2u) {
        const vec3 sg_debug_lod_colors[8] = vec3[8](
            vec3(0.08, 0.2, 1.0), vec3(0.0, 0.65, 1.0), vec3(0.0, 0.85, 0.5), vec3(0.3, 0.85, 0.08),
            vec3(0.95, 0.85, 0.03), vec3(1.0, 0.4, 0.025), vec3(1.0, 0.08, 0.04), vec3(0.8, 0.05, 0.7));
        return sg_debug_lod_colors[min(sg_debug_record.z, 7u)];
    }
    uint sg_debug_hash = sg_debug_record.y;
    sg_debug_hash ^= sg_debug_hash >> 16u;
    sg_debug_hash *= 0x7feb352du;
    sg_debug_hash ^= sg_debug_hash >> 15u;
    sg_debug_hash *= 0x846ca68bu;
    sg_debug_hash ^= sg_debug_hash >> 16u;
    return vec3(0.12) + vec3(float(sg_debug_hash & 255u), float((sg_debug_hash >> 8u) & 255u),
                           float((sg_debug_hash >> 16u) & 255u)) * (0.88 / 255.0);
}
#endif
