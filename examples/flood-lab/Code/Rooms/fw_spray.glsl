// fw_spray.glsl — one thread per spray particle: ballistic flight under the room's gravity with a little air drag,
// bouncing off the walls; a drop that falls back into the water (or onto the floor) is gone.
#include "fw_common.glsl"

void mainCompute(uvec3 id)
{
	int k = int(id.x);
	if (k >= FW_P || !fwRun()) return;
	int w = FW_PARTS + k * 8;
	float life = uintBitsToFloat(sg_state[w + 3]);
	if (life <= 0.0) return;
	float dt = fwDt(), g = fwG();
	vec3 p = vec3(uintBitsToFloat(sg_state[w]), uintBitsToFloat(sg_state[w + 1]), uintBitsToFloat(sg_state[w + 2]));
	vec3 v = vec3(uintBitsToFloat(sg_state[w + 4]), uintBitsToFloat(sg_state[w + 5]), uintBitsToFloat(sg_state[w + 6]));
	v.z -= g * dt;
	v *= exp(-0.25 * dt);
	p += v * dt;
	life -= dt;
	// walls and ceiling: bounce, losing most of the speed
	for (int a = 0; a < 3; a++) {
		float lim = FW_HALF - 1.0;
		if (abs(p[a]) > lim && p[a] * v[a] > 0.0) { p[a] = sign(p[a]) * lim; v[a] *= -0.3; }
	}
	float s = FW_FLOOR + fwSample(p.xy).x;
	if (p.z < s && v.z < 0.0) life = 0.0;                // back into the water, or onto the floor
	sg_state[w] = floatBitsToUint(p.x); sg_state[w + 1] = floatBitsToUint(p.y); sg_state[w + 2] = floatBitsToUint(p.z);
	sg_state[w + 3] = floatBitsToUint(life);
	sg_state[w + 4] = floatBitsToUint(v.x); sg_state[w + 5] = floatBitsToUint(v.y); sg_state[w + 6] = floatBitsToUint(v.z);
	if (life > 0.0) atomicAdd(sg_state[fwH(FW_H_SPRAY_ACC)], 1u);
}
