// fw_occ.glsl — one thread per column: how much of the column the room's bodies fill below the water's surface. The
// solver adds it to the water's height, so a floating ball pushes the water aside, a dropped crate heaves a ring of
// it outwards, and anything moving through the water leaves a wake.
#include "fw_common.glsl"

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= FW_NN || !fwRun()) return;
	ivec2 c = ivec2(i % FW_N, i / FW_N);
	vec2 lxy = fwCellCentre(c);
	vec3 centre = fwCenter();
	float occ = 0.0;
	int n = min(int(sg_state[fwH(FW_H_NBODY)]), FW_BODIES);
	float top = 0.0;
	{
		for (int k = 0; k < n; k++) {
			uint b = fwListBody(k);
			float line = fwListLine(k);                          // the water level round this body (fw_bodies)
			if (line <= 0.05) continue;
			float z0, z1;
			if (!fwBodySpan(b, lxy, centre, z0, z1)) continue;
			z0 -= FW_FLOOR; z1 -= FW_FLOOR;
			occ += max(min(z1, line) - max(z0, 0.0), 0.0);
			top = max(top, line);
		}
	}
	// at most what the water could have been pushed out of: a body resting on a dry floor isn't water
	fwSetAF(FW_A_OCC, i, min(occ, top));
}
