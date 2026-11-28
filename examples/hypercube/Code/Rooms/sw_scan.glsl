// sw_scan.glsl — one workgroup of 1024 threads: the prefix sum of the grid's cell counts (32 cells a thread, then a
// scan of the 1024 partial sums in shared memory): the first sorted slot of every cell.
#include "sw_common.glsl"

shared uint swScanS[1024];

void mainCompute(uvec3 id)
{
	uint t = id.x;
	if (!swRun()) return;                       // uniform: every thread reads the same words
	int base = int(t) * (SW_G3 / 1024);
	uint sum = 0u;
	for (int k = 0; k < SW_G3 / 1024; k++) sum += sg_state[SW_CNT + base + k];
	swScanS[t] = sum;
	barrier();
	for (uint off = 1u; off < 1024u; off <<= 1) {
		uint add = t >= off ? swScanS[t - off] : 0u;
		barrier();
		swScanS[t] += add;
		barrier();
	}
	uint run = swScanS[t] - sum;
	for (int k = 0; k < SW_G3 / 1024; k++) {
		sg_state[SW_STA + base + k] = run;
		run += sg_state[SW_CNT + base + k];
	}
}
