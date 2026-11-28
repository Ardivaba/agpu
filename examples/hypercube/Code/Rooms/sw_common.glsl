// sw_common.glsl — what the Swarm's compute passes share: the block, the creature records, the hash grid, the wander
// field (curl noise), and the camera conversions.
#include "swarm_sim.glsl"

#define SW_INCH 0.0254
vec3 swToSbox(vec3 p)   { return vec3(-p.z, -p.x, p.y) / SW_INCH; }
vec3 swFromSbox(vec3 p) { return vec3(-p.y, p.z, -p.x) * SW_INCH; }
float swDt() { return iTickDelta > 0.0 ? iTickDelta : 1.0 / 60.0; }

uint  swHash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float swRand(uint seed, uint salt) { return float(swHash(seed * 0x9E3779B9u + salt * 0x85EBCA6Bu + 0x632BE5ABu) >> 8) * (1.0 / 16777216.0); }

// a creature: (pos.xyz, phase) (vel.xyz, energy | hue)
int   swAgW(int i) { return SW_AG + i * 8; }
vec4  swLoad4(int w) { return vec4(uintBitsToFloat(sg_state[w]), uintBitsToFloat(sg_state[w + 1]), uintBitsToFloat(sg_state[w + 2]), uintBitsToFloat(sg_state[w + 3])); }
void  swStore4(int w, vec4 v) { sg_state[w] = floatBitsToUint(v.x); sg_state[w + 1] = floatBitsToUint(v.y); sg_state[w + 2] = floatBitsToUint(v.z); sg_state[w + 3] = floatBitsToUint(v.w); }
vec3  swLoad3(int w) { return vec3(uintBitsToFloat(sg_state[w]), uintBitsToFloat(sg_state[w + 1]), uintBitsToFloat(sg_state[w + 2])); }

ivec3 swCellOf(vec3 p) { return clamp(ivec3(floor((p + SW_HALF) / SW_CELL)), ivec3(0), ivec3(SW_GRID - 1)); }
int   swCellIdx(ivec3 c) { return (c.z * SW_GRID + c.y) * SW_GRID + c.x; }

// the wander: a divergence-free (curl) field of two drifting octaves, so the swarm swirls without bunching up
vec3 swCurlOctave(vec3 p, float a, float b, vec3 ph)
{
	float sy = sin(a * p.y + ph.x), cy = cos(a * p.y + ph.x), sz = sin(b * p.z + ph.y), cz = cos(b * p.z + ph.y);
	float sz2 = sin(a * p.z + ph.z), cz2 = cos(a * p.z + ph.z), sx = sin(b * p.x + ph.x * 1.3), cx = cos(b * p.x + ph.x * 1.3);
	float sx2 = sin(a * p.x + ph.y * 0.7), cx2 = cos(a * p.x + ph.y * 0.7), sy2 = sin(b * p.y + ph.z * 1.1), cy2 = cos(b * p.y + ph.z * 1.1);
	// A = (sin(ay)cos(bz), sin(az)cos(bx), sin(ax)cos(by)); curl A
	float dAx_dy = a * cy * cz, dAx_dz = -b * sy * sz;
	float dAy_dz = a * cz2 * cx, dAy_dx = -b * sz2 * sx;
	float dAz_dx = a * cx2 * cy2, dAz_dy = -b * sx2 * sy2;
	return vec3(dAz_dy - dAy_dz, dAx_dz - dAz_dx, dAy_dx - dAx_dy) / (a + b);
}
vec3 swCurl(vec3 p, float t)
{
	return swCurlOctave(p, 0.016, 0.021, vec3(t * 0.11, t * 0.07, t * 0.09))
	     + 0.5 * swCurlOctave(p, 0.041, 0.035, vec3(-t * 0.23, t * 0.19, -t * 0.17));
}

// four drifting leaders (room-local) the creatures of each group stream round
vec3 swLeader(int g, float t)
{
	float k = float(g);
	return vec3(sin(t * (0.23 + 0.05 * k) + k * 1.7) * 105.0 + sin(t * 0.61 + k) * 20.0,
	            cos(t * (0.19 + 0.04 * k) + k * 2.9) * 105.0 + cos(t * 0.53 + k * 2.0) * 20.0,
	            -40.0 + sin(t * (0.29 + 0.03 * k) + k * 1.1) * 85.0);
}

// accumulators (sw_begin publishes and clears them)
void swAcc(int s, float v) { atomicAdd(sg_state[swH(SW_ACC + s)], uint(int(round(v)))); }
