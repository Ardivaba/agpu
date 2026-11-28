// fw_begin.glsl — first pass of the Flood's tick (one thread per column): clears the block on the first tick, and
// thread 0 publishes last tick's totals (volume, energy, foam, spray) and resets the accumulators and the body list.
#include "fw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= FW_NN || sg_state.length() < FW_BASE + FW_WORDS || uintBitsToFloat(sg_state[fwH(FW_H_AWAKE)]) < 0.5) return;
	if (sg_state[fwH(FW_H_INIT)] != 1u) {
		for (int a = 0; a < FW_A_END; a++) sg_state[fwA(a, i)] = 0u;
		int per = FW_P * 8 / FW_NN;
		for (int k = 0; k < per; k++) sg_state[FW_PARTS + i * per + k] = 0u;
		fwSetAF(FW_A_CAUST, i, 1.0);
		if (i == 0) {
			for (int k = FW_H_MAXS_ACC; k < FW_HEADER; k++) if (k < FW_H_KEEP0 || k > FW_H_KEEP1) sg_state[fwH(k)] = 0u;   // keep the controls
		}
		return;
	}
	if (i != 0) return;
	fwSetHF(FW_H_MAXS, uintBitsToFloat(sg_state[fwH(FW_H_MAXS_ACC)]));
	fwSetHF(FW_H_KE, float(sg_state[fwH(FW_H_KE_ACC)]) * 1e4);
	fwSetHF(FW_H_VOL, float(sg_state[fwH(FW_H_VOL_ACC)]) / 16.0);
	fwSetHF(FW_H_LEVEL, float(sg_state[fwH(FW_H_VOL_ACC)]) / 16.0 / (4.0 * FW_HALF * FW_HALF));
	fwSetHF(FW_H_FOAM, float(sg_state[fwH(FW_H_FOAM_ACC)]) / 256.0);
	fwSetHF(FW_H_SPRAY, float(sg_state[fwH(FW_H_SPRAY_ACC)]));
	sg_state[fwH(FW_H_MAXS_ACC)] = 0u;
	sg_state[fwH(FW_H_KE_ACC)] = 0u;
	sg_state[fwH(FW_H_VOL_ACC)] = 0u;
	sg_state[fwH(FW_H_FOAM_ACC)] = 0u;
	sg_state[fwH(FW_H_SPRAY_ACC)] = 0u;
	sg_state[fwH(FW_H_NBODY)] = 0u;
}
