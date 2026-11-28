// sw_splat_clear.glsl — every frame, before sw_splat (one thread per texel): empties the screen buffers and sizes them
// for this frame's resolution (at most 960 x 544: half resolution at 1080p; the bloom a quarter of that per side).
#include "sw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_SPLAT_MAX || !swRun()) return;
	sg_state[SW_SPL + i] = 0u;
	sg_state[SW_SPL + SW_SPLAT_MAX + i] = 0u;
	sg_state[SW_SPL + 2 * SW_SPLAT_MAX + i] = 0xFFFFFFFFu;
	if (i == 0) {
		float sc = max(1.0, ceil(max(iResolution.x / 960.0, iResolution.y / 544.0)));
		uint W = uint(ceil(iResolution.x / sc)), H = uint(ceil(iResolution.y / sc));
		sg_state[swH(SW_H_SPLATW)] = W;
		sg_state[swH(SW_H_SPLATH)] = H;
		sg_state[swH(SW_H_BLOOMW)] = (W + 3u) / 4u;
		sg_state[swH(SW_H_BLOOMH)] = (H + 3u) / 4u;
		sg_state[swH(SW_H_SPLATCOST)] = 0u;
	}
}
