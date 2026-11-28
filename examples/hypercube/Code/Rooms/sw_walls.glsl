// sw_walls.glsl — last pass of the Swarm's tick (one thread per wall light texel, 6 faces x 32 x 32): the light the
// swarm casts on the walls, floor and ceiling, gathered from the hash grid's counts in front of each texel (the 3 x 3
// columns of cells nearest the wall, eight cells deep, falling off with distance). Thread 0 ends the tick.
#include "sw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= 6 * SW_WALLN * SW_WALLN || !swFits() || swHF(SW_H_AWAKE) < 0.5) return;
	if (sg_state[swH(SW_H_INIT)] != 1u) {
		if (i == 0) sg_state[swH(SW_H_INIT)] = 1u;     // sw_begin spawned them this tick
		sg_state[SW_WALL + i] = floatBitsToUint(0.0);
		return;
	}
	int f = i / (SW_WALLN * SW_WALLN), tu = i % SW_WALLN, tv = (i / SW_WALLN) % SW_WALLN;
	int ax = f / 2;
	bool plus = (f & 1) == 1;
	float L = 0.0;
	for (int dv = -1; dv <= 1; dv++)
		for (int du = -1; du <= 1; du++) {
			int u = tu + du, vv = tv + dv;
			if (u < 0 || vv < 0 || u >= SW_GRID || vv >= SW_GRID) continue;
			float lat = (du == 0 ? 1.0 : 0.55) * (dv == 0 ? 1.0 : 0.55);
			for (int k = 0; k < 8; k++) {
				int ca = plus ? SW_GRID - 1 - k : k;
				ivec3 c = ax == 0 ? ivec3(ca, u, vv) : (ax == 1 ? ivec3(u, ca, vv) : ivec3(u, vv, ca));
				float d = (float(k) + 0.5) * SW_CELL;
				L += float(sg_state[SW_CNT + swCellIdx(c)]) * lat / (1.0 + d * d / 500.0);
			}
		}
	sg_state[SW_WALL + i] = floatBitsToUint(L * 0.00022 * swHF(SW_H_WAKE));
	if (i == 0) {
		uint tick = sg_state[swH(SW_H_TICK)] + 1u;
		sg_state[swH(SW_H_TICK)] = tick;
		if (tick % 15u == 0u)
			sgEmit(SG_EVENT_LOG, 7300u + tick % 1000000u, uint(swHF(SW_PUB + SW_S_SETTLED)), uint(swHF(SW_PUB + SW_S_PART)),
			       vec4(swHF(SW_PUB + SW_S_SMOTHER), swHF(SW_H_MOOD), swHF(SW_H_WATCH), swHF(SW_H_PLATE)));
	}
}
