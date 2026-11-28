// sw_bloom_blur.glsl — a separable 13-tap Gaussian over the bloom (sw_bloom_h: ping → pong across, sw_bloom_v:
// pong → ping down). SW_BLUR_V selects the direction.
#include "sw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_BLOOM_MAX || !swRun()) return;
	int BW = int(sg_state[swH(SW_H_BLOOMW)]), BH = int(sg_state[swH(SW_H_BLOOMH)]);
	if (BW <= 0 || i >= BW * BH) return;
	int bx = i % BW, by = i / BW;
#ifdef SW_BLUR_V
	int src = SW_BLB, dst = SW_BLA;
	ivec2 step_ = ivec2(0, 1);
#else
	int src = SW_BLA, dst = SW_BLB;
	ivec2 step_ = ivec2(1, 0);
#endif
	vec2 s = vec2(0.0);
	float wsum = 0.0;
	for (int k = -6; k <= 6; k++) {
		ivec2 q = clamp(ivec2(bx, by) + step_ * k, ivec2(0), ivec2(BW - 1, BH - 1));
		int j = q.y * BW + q.x;
		float w = exp(-float(k * k) / 18.0);
		s += vec2(uintBitsToFloat(sg_state[src + j]), uintBitsToFloat(sg_state[src + SW_BLOOM_MAX + j])) * w;
		wsum += w;
	}
	s /= wsum;
	sg_state[dst + i] = floatBitsToUint(s.x);
	sg_state[dst + SW_BLOOM_MAX + i] = floatBitsToUint(s.y);
}
