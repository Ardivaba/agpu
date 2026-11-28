/* acoustics_probes_common.glsl — the probe grid's layout in the scratch buffer (acoustics_probes / _sssp / _paths). */
#ifndef ACOUSTICS_PROBES_COMMON_GLSL
#define ACOUSTICS_PROBES_COMMON_GLSL 1
#include "acoustics_common.glsl"

#define AC_GX 32
#define AC_GY 8
#define AC_GZ 32
#define AC_PROBES 8192u
#define AC_CELL 1.0
#define AC_PROBE_MASK   8192u            /* scratch words: per probe, bit k = edge to neighbour k clear, bit 31 = valid */
#define AC_PROBE_DIST   (8192u + 8192u)  /* float bits: shortest way to the listener (m), 1e30 = none */
#define AC_PROBE_PARENT (8192u + 16384u) /* next probe towards the listener, AC_NONE = the listener itself */
#define AC_PROBE_DIST2  (8192u + 24576u) /* the other half of the Jacobi relaxation's double buffer */
#define AC_PROBE_STATE  (8192u + 32768u + 80u) /* the grid origin the edges were tested for (3 words), 1 = test all now */
#define AC_SCRATCH_WORDS (8192u + 32768u + 96u)   /* + the live list (AC_LIVE) + AC_PROBE_STATE */

ivec3 acGridOrigin()
{
    vec3 L = sources[AC_LISTENER].pos.xyz;
    return ivec3(floor(L / AC_CELL)) - ivec3(AC_GX / 2, AC_GY / 2, AC_GZ / 2);
}
ivec3 acProbeCell(uint p) { return ivec3(int(p % uint(AC_GX)), int((p / uint(AC_GX)) % uint(AC_GY)), int(p / uint(AC_GX * AC_GY))); }
uint acProbeIndex(ivec3 c) { return uint(c.x + AC_GX * (c.y + AC_GY * c.z)); }
bool acCellInside(ivec3 c) { return all(greaterThanEqual(c, ivec3(0))) && all(lessThan(c, ivec3(AC_GX, AC_GY, AC_GZ))); }
vec3 acProbePos(uint p) { return (vec3(acGridOrigin() + acProbeCell(p)) + 0.5) * AC_CELL; }
ivec3 acNeighbour(uint k)
{
    uint j = k < 13u ? k : k + 1u;   /* skip the centre of the 3x3x3 block */
    return ivec3(int(j % 3u) - 1, int((j / 3u) % 3u) - 1, int(j / 9u) - 1);
}
#endif
