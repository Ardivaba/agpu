// sw_bloom_down.glsl — every frame (one thread per bloom texel): the splat buffer averaged 4 x 4 into the bloom.
#include "sw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_BLOOM_MAX || !swRun()) return;
	int W = int(sg_state[swH(SW_H_SPLATW)]), H = int(sg_state[swH(SW_H_SPLATH)]);
	int BW = int(sg_state[swH(SW_H_BLOOMW)]), BH = int(sg_state[swH(SW_H_BLOOMH)]);
	if (BW <= 0 || i >= BW * BH) return;
	int bx = i % BW, by = i / BW;
	vec2 s = vec2(0.0);
	for (int y = 0; y < 4; y++)
		for (int x = 0; x < 4; x++) {
			int px = min(bx * 4 + x, W - 1), py = min(by * 4 + y, H - 1);
			int k = py * W + px;
			s += vec2(float(sg_state[SW_SPL + k]), float(sg_state[SW_SPL + SW_SPLAT_MAX + k]));
		}
	s *= 1.0 / (16.0 * 1024.0);
	sg_state[SW_BLA + i] = floatBitsToUint(s.x);
	sg_state[SW_BLA + SW_BLOOM_MAX + i] = floatBitsToUint(s.y);
}
