// sw_begin.glsl — first pass of the Swarm's tick (one thread per grid cell): spawns the swarm on the first tick after
// a wake (four clouds round the leaders), empties the hash grid, and thread 0 publishes last tick's statistics.
#include "sw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_G3 || !swFits() || swHF(SW_H_AWAKE) < 0.5) return;
	if (sg_state[swH(SW_H_INIT)] != 1u) {
		for (int k = 0; k < SW_MAX / SW_G3; k++) {
			int a = i + k * SW_G3;
			uint s = uint(a);
			float gr = swRand(s, 30u);
			int g = gr < 0.4 ? 0 : (gr < 0.65 ? 1 : (gr < 0.85 ? 2 : 3));
			vec3 dir = normalize(vec3(swRand(s, 1u), swRand(s, 2u), swRand(s, 3u)) * 2.0 - 1.0 + vec3(1e-4));
			vec3 p = swLeader(g, 0.0) + dir * pow(swRand(s, 4u), 0.33) * 45.0;
			p = clamp(p, vec3(-SW_HALF + 30.0), vec3(SW_HALF - 30.0));
			vec3 v = normalize(vec3(swRand(s, 5u), swRand(s, 6u), swRand(s, 7u)) * 2.0 - 1.0 + vec3(1e-4)) * 60.0;
			int w = swAgW(a);
			swStore4(w, vec4(p, swRand(s, 8u)));
			swStore4(w + 4, vec4(v, 0.0));
			sg_state[w + 7] = packUnorm2x16(vec2(0.0, 0.3));
		}
		sg_state[SW_CNT + i] = 0u;
		if (i == 0) for (int k = SW_ACC; k < SW_HEADER; k++) sg_state[swH(k)] = 0u;
		return;
	}
	sg_state[SW_CNT + i] = 0u;
	if (i != 0) return;
	// publish last tick's statistics, then clear the accumulators
	float acc[SW_NSTATS];
	for (int k = 0; k < SW_NSTATS; k++) acc[k] = float(int(sg_state[swH(SW_ACC + k)]));
	float W = max(acc[SW_S_AUDW] / 1000.0, 1e-4);
	swSetHF(SW_PUB + SW_S_PART, acc[SW_S_PART]);
	swSetHF(SW_PUB + SW_S_SETTLED, acc[SW_S_SETTLED]);
	swSetHF(SW_PUB + SW_S_SMOTHER, acc[SW_S_SMOTHER] / 100.0);
	swSetHF(SW_PUB + SW_S_AUDW, acc[SW_S_AUDW] / 1000.0);
	swSetHF(SW_PUB + SW_S_AUDSPD, acc[SW_S_AUDSPD] / 10.0 / W);
	swSetHF(SW_PUB + SW_S_AUDPAN, acc[SW_S_AUDPAN] / 1000.0 / W);
	swSetHF(SW_PUB + SW_S_AUDFL, acc[SW_S_AUDFL] / 1000.0 / W);
	vec2 cs = vec2(acc[SW_S_AUDSYNC], acc[SW_S_AUDPH]) / 1000.0;
	swSetHF(SW_PUB + SW_S_AUDSYNC, clamp(length(cs) / W, 0.0, 1.0));
	swSetHF(SW_PUB + SW_S_AUDPH, atan(cs.y, cs.x + 1e-9) / 6.2831853);
	swSetHF(SW_PUB + SW_S_HUE, acc[SW_S_HUE] / 100.0 / float(SW_N));
	swSetHF(SW_PUB + SW_S_SPEED, acc[SW_S_SPEED] / float(SW_N));
	swSetHF(SW_PUB + SW_S_NEAR, acc[SW_S_NEAR]);
	swSetHF(SW_PUB + SW_S_CLOSE, acc[SW_S_CLOSE]);
	float cn = max(acc[SW_S_CLOSE], 1.0);
	for (int k = 0; k < 3; k++) swSetHF(SW_PUB + SW_S_CLOSEX + k, acc[SW_S_CLOSEX + k] / cn);
	for (int k = 0; k < SW_NSTATS; k++) sg_state[swH(SW_ACC + k)] = 0u;
}
