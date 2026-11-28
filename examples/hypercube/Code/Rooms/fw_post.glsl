// fw_post.glsl — after the substeps (one thread per column): the depth-averaged velocity from the pipes, the foam
// (carried by the flow, made where the torrent lands, where water runs fast or steep, and fading), the renderer's view
// of the column (surface height, slope, foam), the caustic the column focuses onto the floor, and the totals.
#include "fw_common.glsl"

float depthAt(ivec2 c) { c = clamp(c, ivec2(0), ivec2(FW_N - 1)); return fwAF(FW_A_DEPTH, fwIdx(c)); }
float surfAt(ivec2 c)  { c = clamp(c, ivec2(0), ivec2(FW_N - 1)); int i = fwIdx(c); float d = fwAF(FW_A_DEPTH, i); return d + fwAF(FW_A_OCC, i); }
float fluxOf(ivec2 c, int dir) { if (any(lessThan(c, ivec2(0))) || any(greaterThanEqual(c, ivec2(FW_N)))) return 0.0; return fwAF(FW_A_FLUXT, fwIdx(c) * 4 + dir); }

float foamAt(int buf, vec2 g)
{
	ivec2 c = ivec2(floor(g));
	vec2 f = g - vec2(c);
	ivec2 m = ivec2(FW_N - 1);
	float a = fwAF(FW_A_FOAM + buf, fwIdx(clamp(c, ivec2(0), m))), b = fwAF(FW_A_FOAM + buf, fwIdx(clamp(c + ivec2(1, 0), ivec2(0), m)));
	float d = fwAF(FW_A_FOAM + buf, fwIdx(clamp(c + ivec2(0, 1), ivec2(0), m))), e = fwAF(FW_A_FOAM + buf, fwIdx(clamp(c + ivec2(1, 1), ivec2(0), m)));
	return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
}

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= FW_NN || !fwRun()) return;
	ivec2 c = ivec2(i % FW_N, i / FW_N);
	float dt = fwDt(), l = FW_CELL;
	float d = depthAt(c);
	bool wet = d > 0.05;

	// velocity: the mean of the flows through the column's faces, over the face's area
	float fx = 0.5 * (fluxOf(c + ivec2(-1, 0), 1) - fluxOf(c, 0) + fluxOf(c, 1) - fluxOf(c + ivec2(1, 0), 0));
	float fy = 0.5 * (fluxOf(c + ivec2(0, -1), 3) - fluxOf(c, 2) + fluxOf(c, 3) - fluxOf(c + ivec2(0, 1), 2));
	vec2 u = wet ? vec2(fx, fy) / (l * max(d, 0.5)) : vec2(0.0);
	float sp = length(u);
	if (sp > 600.0) u *= 600.0 / sp;

	// surface and slope (one-sided at dry neighbours, so the shoreline doesn't slope into the floor)
	float s = wet ? d + fwAF(FW_A_OCC, i) : 0.0;
	float sl = depthAt(c + ivec2(-1, 0)) > 0.05 && c.x > 0 ? surfAt(c + ivec2(-1, 0)) : s;
	float sr = depthAt(c + ivec2(1, 0)) > 0.05 && c.x < FW_N - 1 ? surfAt(c + ivec2(1, 0)) : s;
	float sb = depthAt(c + ivec2(0, -1)) > 0.05 && c.y > 0 ? surfAt(c + ivec2(0, -1)) : s;
	float st = depthAt(c + ivec2(0, 1)) > 0.05 && c.y < FW_N - 1 ? surfAt(c + ivec2(0, 1)) : s;
	vec2 grad = vec2(sr - sl, st - sb) / (2.0 * l);

	// foam: carried back along the flow (semi-Lagrangian), made by the torrent, fast or steep water and plunging bodies
	uint tick = sg_state[fwH(FW_H_TICK)];
	int rd = int(tick & 1u), wr = 1 - rd;
	vec2 p = fwCellCentre(c);
	// an open drain spins the water round it (the solver has no swirl of its own): the foam rides a vortex in
	float open = fwHF(FW_H_DRAIN);
	vec2 swirl = open > 0.0 ? vec2(-p.y, p.x) / max(length(p), 1.0) * 260.0 * open * exp(-length(p) / 70.0) : vec2(0.0);
	vec2 gpos = vec2(c) - (u + swirl) * dt / l;
	float foam = wet ? foamAt(rd, gpos) * exp(-dt / 2.5) : 0.0;
	if (open > 0.0 && wet) foam += dt * 2.0 * open * exp(-length(p) / 45.0);
	// what floating bodies are dragged by (OnPhysicsStep): the flow, plus the vortex and its pull into the drain
	vec2 pull = open > 0.0 ? -p / max(length(p), 1.0) * 90.0 * open * exp(-length(p) / 90.0) : vec2(0.0);
	vec2 drag = wet ? u + swirl + pull : vec2(0.0);
	int v0 = fwAN(FW_A_VEL, i, 2, 0);
	sg_state[v0] = floatBitsToUint(drag.x); sg_state[v0 + 1] = floatBitsToUint(drag.y);
	float q = fwHF(FW_H_POUR);
	if (q > 0.0 && wet) {
		vec3 foot = fwTorrentFoot();
		float r = max(fwTorrentRadius(foot.z), 2.0 * l);
		foam += dt * 0.6 * (1.0 - smoothstep(r * 0.5, r * 1.2, length(p - foot.xy))) * clamp(q / 300000.0, 0.2, 1.0);
	}
	float lap = sl + sr + sb + st - 4.0 * s;
	foam += dt * (smoothstep(400.0, 750.0, sp) * 0.3 + smoothstep(0.8, 1.8, length(grad)) * 0.7) * smoothstep(2.0, 8.0, d);
	float occ = fwAF(FW_A_OCC, i);
	foam += dt * smoothstep(1.0, 8.0, occ) * smoothstep(40.0, 160.0, sp) * 2.0;
	foam = clamp(foam, 0.0, 1.0);
	fwSetAF(FW_A_FOAM + wr, i, foam);

	int r0 = fwAN(FW_A_REND, i, 4, 0);
	sg_state[r0] = floatBitsToUint(s);
	sg_state[r0 + 1] = floatBitsToUint(grad.x);
	sg_state[r0 + 2] = floatBitsToUint(grad.y);
	sg_state[r0 + 3] = floatBitsToUint(foam);

	// caustics: light from straight above bends at the surface and lands displaced by k * depth * slope; where the
	// landing points crowd together (the Jacobian of that map shrinks) the floor is brighter
	float k = 0.25 * min(d, 40.0);
	float sxx = (sl + sr - 2.0 * s) / (l * l), syy = (sb + st - 2.0 * s) / (l * l);
	float sxy = (surfAt(c + ivec2(1, 1)) - surfAt(c + ivec2(1, -1)) - surfAt(c + ivec2(-1, 1)) + surfAt(c + ivec2(-1, -1))) / (4.0 * l * l);
	float det = (1.0 - k * sxx) * (1.0 - k * syy) - k * k * sxy * sxy;
	float caustic = wet ? clamp(1.0 / max(abs(det), 0.15), 0.0, 4.0) : 1.0;
	fwSetAF(FW_A_CAUST, i, caustic);

	// totals for the next tick (fw_begin publishes them): volume, kinetic energy, foam, the highest surface
	if (wet) {
		atomicAdd(sg_state[fwH(FW_H_VOL_ACC)], uint(d * l * l * 16.0));
		atomicAdd(sg_state[fwH(FW_H_KE_ACC)], uint(0.5 * d * l * l * dot(u, u) * 1e-4));
		atomicAdd(sg_state[fwH(FW_H_FOAM_ACC)], uint(foam * 256.0));
		atomicMax(sg_state[fwH(FW_H_MAXS_ACC)], floatBitsToUint(s));
	}
}
