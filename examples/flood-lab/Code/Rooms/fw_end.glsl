// fw_end.glsl — last pass of the Flood's tick (one thread): the block is initialised, the sim's tick advances, and
// twice a second a log event carries the totals (headless runs print them with --event-log).
#include "fw_common.glsl"

void mainCompute(uvec3 id)
{
	if (id.x != 0u || sg_state.length() < FW_BASE + FW_WORDS || uintBitsToFloat(sg_state[fwH(FW_H_AWAKE)]) < 0.5) return;
	sg_state[fwH(FW_H_INIT)] = 1u;
	uint tick = sg_state[fwH(FW_H_TICK)] + 1u;
	sg_state[fwH(FW_H_TICK)] = tick;
	if (tick % 30u == 0u)
		sgEmit(SG_EVENT_LOG, tick, uint(fwHF(FW_H_SPRAY)), uint(fwHF(FW_H_POUR)),
		       vec4(fwHF(FW_H_VOL) / 1e6, fwHF(FW_H_LEVEL), fwHF(FW_H_MAXS), fwHF(FW_H_KE)));
	if (tick == 840u)
		for (int k = 0; k < 16; k++) {
			int y = 64;
			sgEmit(SG_EVENT_LOG, 9000u + uint(k), 0u, 0u, vec4(fwRend(ivec2(k * 2, y)).x, fwRend(ivec2(k * 2 + 1, y)).x, fwAF(FW_A_DEPTH, fwIdx(ivec2(k * 2, y))), fwAF(FW_A_OCC, fwIdx(ivec2(k * 2, y)))));
		}
}
