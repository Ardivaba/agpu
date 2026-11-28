// fw_flux.glsl — the shallow water solver, half 1 of a substep (one thread per column): the virtual pipes between
// neighbouring columns. Each column's outflow to its four neighbours speeds up with the difference in height (water
// plus what bodies fill), through a pipe as wide as the column is deep, so waves run at sqrt(g depth) like real
// shallow water; the walls are closed. The pipes keep their flow between substeps (momentum). Scaled so a column never gives away more water than it holds.
#include "fw_common.glsl"
// (included by fw_flux1..4.glsl: one file per substep, so each pass has its own source)


float height(ivec2 c) { int i = fwIdx(c); return fwAF(FW_A_DEPTH, i) + fwAF(FW_A_OCC, i); }

// the lid over a column: the room's ceiling, lower in the air pocket. A pipe never sends a column more than the room
// left under its lid (a quarter each, for its four neighbours), so a column fills up to the lid and stops there. (Not a
// wall that switches on: that let a full column and its neighbours trade the water back and forth every substep and
// pile it into pillars far above the ceiling.)
float lid(ivec2 c) { return fwInPocket(fwCellCentre(c)) ? fwHF(FW_H_POCKET + 3) : 2.0 * FW_HALF; }
float room(ivec2 c, float l, float dt) { return max(lid(c) - fwAF(FW_A_DEPTH, fwIdx(c)), 0.0) * l * l / dt * 0.25; }

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= FW_NN || !fwRun() || float(FW_SUBSTEP) > FW_SUBSTEPS) return;   // the web tier runs fewer substeps
	ivec2 c = ivec2(i % FW_N, i / FW_N);
	float dt = fwDt() / FW_SUBSTEPS, g = fwG(), l = FW_CELL;
	float d = fwAF(FW_A_DEPTH, i);
	float h = d + fwAF(FW_A_OCC, i);
	int f0 = fwAN(FW_A_FLUX, i, 4, 0);
	vec4 f = vec4(uintBitsToFloat(sg_state[f0]), uintBitsToFloat(sg_state[f0 + 1]), uintBitsToFloat(sg_state[f0 + 2]), uintBitsToFloat(sg_state[f0 + 3]));
	vec4 nh = vec4(c.x > 0 ? height(c + ivec2(-1, 0)) : 1e9, c.x < FW_N - 1 ? height(c + ivec2(1, 0)) : 1e9,
	               c.y > 0 ? height(c + ivec2(0, -1)) : 1e9, c.y < FW_N - 1 ? height(c + ivec2(0, 1)) : 1e9);
	vec4 space = vec4(c.x > 0 ? room(c + ivec2(-1, 0), l, dt) : 0.0, c.x < FW_N - 1 ? room(c + ivec2(1, 0), l, dt) : 0.0,
	                  c.y > 0 ? room(c + ivec2(0, -1), l, dt) : 0.0, c.y < FW_N - 1 ? room(c + ivec2(0, 1), l, dt) : 0.0);
	// deep water is damped harder: under a 380 in fill the pipes' capped speed would otherwise let a slosh build up
	// for good between the walls (and the hump under the torrent with it)
	float damp = exp(-(0.35 + 1.5 * smoothstep(150.0, 300.0, d)) * dt) * (d < 1.0 ? 0.98 : 1.0);
	// pipe area / length = depth, capped at 160 in: the room fills to 380 in, and waves at sqrt(g * 380) would outrun a
	// 3 in column in a quarter tick (CFL); deep water just keeps the speed of 160 in
	f = max(vec4(0.0), f * damp + dt * g * min(d, 160.0) * (h - nh));
	f = mix(f, vec4(0.0), vec4(greaterThan(nh, vec4(1e8))));
	// a little diffusion on top (not kept as momentum): it damps the grid-scale chop the pipes can't, and leaves the
	// long waves (whose curvature is small) alone
	vec4 t = f + 25.0 * max(h - nh, vec4(0.0)) * vec4(lessThan(nh, vec4(1e8)));
	t = min(t, space);                          // never past a neighbour's lid
	f = min(f, space);
	float out_ = t.x + t.y + t.z + t.w;
	float k = out_ > 0.0 ? min(1.0, d * l * l / (out_ * dt)) : 1.0;
	f *= k; t *= k;
	int t0 = fwAN(FW_A_FLUXT, i, 4, 0);
	sg_state[t0] = floatBitsToUint(t.x); sg_state[t0 + 1] = floatBitsToUint(t.y);
	sg_state[t0 + 2] = floatBitsToUint(t.z); sg_state[t0 + 3] = floatBitsToUint(t.w);
	sg_state[f0] = floatBitsToUint(f.x); sg_state[f0 + 1] = floatBitsToUint(f.y);
	sg_state[f0 + 2] = floatBitsToUint(f.z); sg_state[f0 + 3] = floatBitsToUint(f.w);
}
