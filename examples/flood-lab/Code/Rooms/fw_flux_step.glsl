// fw_flux.glsl — the shallow water solver, half 1 of a substep (one thread per column): the virtual pipes between
// neighbouring columns. Each column's outflow to its four neighbours speeds up with the difference in height (water
// plus what bodies fill), through a pipe as wide as the column is deep, so waves run at sqrt(g depth) like real
// shallow water; the walls are closed. The pipes keep their flow between substeps (momentum). Scaled so a column never gives away more water than it holds.
#include "fw_common.glsl"
// (included by fw_flux1..4.glsl: one file per substep, so each pass has its own source)


float height(ivec2 c) { int i = fwIdx(c); return fwAF(FW_A_DEPTH, i) + fwAF(FW_A_OCC, i); }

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
	float damp = exp(-0.35 * dt) * (d < 1.0 ? 0.98 : 1.0);
	f = max(vec4(0.0), f * damp + dt * g * d * (h - nh));         // pipe area / length = depth
	f = mix(f, vec4(0.0), vec4(greaterThan(nh, vec4(1e8))));
	// a little diffusion on top (not kept as momentum): it damps the grid-scale chop the pipes can't, and leaves the
	// long waves (whose curvature is small) alone
	vec4 t = f + 25.0 * max(h - nh, vec4(0.0)) * vec4(lessThan(nh, vec4(1e8)));
	float out_ = t.x + t.y + t.z + t.w;
	float k = out_ > 0.0 ? min(1.0, d * l * l / (out_ * dt)) : 1.0;
	f *= k; t *= k;
	int t0 = fwAN(FW_A_FLUXT, i, 4, 0);
	sg_state[t0] = floatBitsToUint(t.x); sg_state[t0 + 1] = floatBitsToUint(t.y);
	sg_state[t0 + 2] = floatBitsToUint(t.z); sg_state[t0 + 3] = floatBitsToUint(t.w);
	sg_state[f0] = floatBitsToUint(f.x); sg_state[f0 + 1] = floatBitsToUint(f.y);
	sg_state[f0 + 2] = floatBitsToUint(f.z); sg_state[f0 + 3] = floatBitsToUint(f.w);
}
