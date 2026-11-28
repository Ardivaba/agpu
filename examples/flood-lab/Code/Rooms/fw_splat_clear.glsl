// fw_splat_clear.glsl — every frame, before fw_splat (one thread per splat texel): empties the spray's screen buffer
// and sizes it for this frame's resolution (at most 960 x 544 texels: half resolution at 1080p).
#include "fw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= FW_SPLAT_MAX || !fwRun()) return;
	sg_state[FW_SPLAT + i] = 0xFFFFFFFFu;
	sg_state[FW_SPLAT + FW_SPLAT_MAX + i] = 0u;
	if (i == 0) {
		float s = max(1.0, ceil(max(iResolution.x / 960.0, iResolution.y / 544.0)));
		sg_state[fwH(FW_H_SPLATW)] = uint(ceil(iResolution.x / s));
		sg_state[fwH(FW_H_SPLATH)] = uint(ceil(iResolution.y / s));
		fwSetHF(FW_H_SPLATS, s);
	}
}
