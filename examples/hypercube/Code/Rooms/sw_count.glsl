// sw_count.glsl — one thread per creature: counts the creatures per hash grid cell, and keeps each one's cell and
// rank in it (the atomic's old value), so sw_scatter can sort them without a second atomic.
#include "sw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_N || !swRun()) return;
	int c = swCellIdx(swCellOf(swLoad3(swAgW(i))));
	uint rank = atomicAdd(sg_state[SW_CNT + c], 1u);
	sg_state[SW_KEY + i] = (uint(c) << 17) | min(rank, 0x1FFFFu);
}
