// sw_scatter.glsl — one thread per creature: copies it into its cell's run of the sorted array.
#include "sw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_N || !swRun()) return;
	uint key = sg_state[SW_KEY + i];
	int dst = int(sg_state[SW_STA + int(key >> 17)] + (key & 0x1FFFFu));
	if (dst >= SW_MAX) return;
	int s = swAgW(i), d = SW_SO + dst * 8;
	for (int k = 0; k < 8; k++) sg_state[d + k] = sg_state[s + k];
}
