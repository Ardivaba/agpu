/* pt_grid_common.glsl — the particles' collider grid over the physics bodies (spheres, capsules, boxes), rebuilt every
   frame from the physics world on the GPU: a hashed uniform grid (counting sort), plus a short list of large bodies
   every particle tests. Words of PT_B_GRID: */
#ifndef PT_GRID_COMMON_GLSL
#define PT_GRID_COMMON_GLSL
#define PT_G_ENTRIES   0u   /* entries written (may exceed the capacity) */
#define PT_G_LARGE     1u   /* large bodies listed */
#define PT_G_LARGE_MAX 64u
#define PT_G_LARGE_BASE 8u  /* [8, 72): large body indices */
#define PT_G_COUNTS    (PT_G_LARGE_BASE + PT_G_LARGE_MAX)   /* cells: count, then (after the scan) the fill cursor = end */
/* starts at PT_G_COUNTS + cells, entries at PT_G_COUNTS + 2 * cells */
#define PT_G_CELL_SPAN 4    /* bodies covering more than 4 cells along an axis go to the large list */

struct PtBody {
    vec4 posType; vec4 rot; vec4 velShape; vec4 angVelSleep; vec4 dimsFlags;
    vec4 r5; vec4 r6; vec4 r7; vec4 r8; vec4 r9; vec4 r10; vec4 forceRest; vec4 r12; vec4 r13; vec4 r14; vec4 r15;
};

uint ptCellHash(ivec3 c, uint cells)
{
    return (uint(c.x) * 73856093u ^ uint(c.y) * 19349663u ^ uint(c.z) * 83492791u) & (cells - 1u);
}

/* bounding radius of a body's shape (0 = not a collider for particles) */
float ptBodyRadius(PtBody b)
{
    uint shape = uint(b.velShape.w);
    vec3 d = b.dimsFlags.xyz;
    if (shape == 0u) return d.x;
    if (shape == 1u) return d.x + d.y;
    if (shape == 2u) return length(d);
    return 0.0;
}
#endif
