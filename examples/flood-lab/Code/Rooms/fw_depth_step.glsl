// fw_depth.glsl — the shallow water solver, half 2 of a substep (one thread per column): each column gains what its
// neighbours' pipes send it and loses its own outflow, the torrent pours in where it lands, and an open floor hatch
// drains like an orifice (Torricelli: v = sqrt(2 g depth)).
#include "fw_common.glsl"
// (included by fw_depth1..4.glsl: one file per substep, so each pass has its own source)


float fluxOf(ivec2 c, int dir) { return fwAF(FW_A_FLUXT, fwIdx(c) * 4 + dir); }

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= FW_NN || !fwRun() || float(FW_SUBSTEP) > FW_SUBSTEPS) return;   // the web tier runs fewer substeps
	ivec2 c = ivec2(i % FW_N, i / FW_N);
	float dt = fwDt() / FW_SUBSTEPS, g = fwG(), l = FW_CELL;
	int f0 = fwAN(FW_A_FLUXT, i, 4, 0);
	float out_ = uintBitsToFloat(sg_state[f0]) + uintBitsToFloat(sg_state[f0 + 1]) + uintBitsToFloat(sg_state[f0 + 2]) + uintBitsToFloat(sg_state[f0 + 3]);
	float in_ = (c.x > 0 ? fluxOf(c + ivec2(-1, 0), 1) : 0.0) + (c.x < FW_N - 1 ? fluxOf(c + ivec2(1, 0), 0) : 0.0)
	          + (c.y > 0 ? fluxOf(c + ivec2(0, -1), 3) : 0.0) + (c.y < FW_N - 1 ? fluxOf(c + ivec2(0, 1), 2) : 0.0);
	float d = fwAF(FW_A_DEPTH, i) + dt * (in_ - out_) / (l * l);

	vec2 p = fwCellCentre(c);
	// the torrent: Q cubic inches a second spread over the column's foot
	float q = fwHF(FW_H_POUR);
	if (q > 0.0) {
		float r = max(fwTorrentRadius(FW_FLOOR + fwRend(fwCellOf(vec2(0.0))).x), 2.0 * l);
		float w = 1.0 - smoothstep(r * 0.8, r * 1.2, length(p));
		d += dt * q * w / (3.14159265 * r * r);
	}
	// the floor hatch: its doors slide apart along x (Cube: the down face's doors slide forward/back)
	float open = fwHF(FW_H_DRAIN);
	if (open > 0.0 && abs(p.x) < 48.0 * open && abs(p.y) < 48.0)
		d -= dt * 0.6 * sqrt(2.0 * g * max(d, 0.0));
	fwSetAF(FW_A_DEPTH, i, max(d, 0.0));
}
