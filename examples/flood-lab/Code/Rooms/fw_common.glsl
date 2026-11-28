// fw_common.glsl — what the Flood's compute passes share: the water block, the physics bodies (read in place from the
// solver's own buffer), s&box conversions and fixed-point accumulators.
#include "flood_water.glsl"
#include "sgpu_physics.glsl"

#define FW_INCH 0.0254
vec3 fwToSbox(vec3 p)   { return vec3(-p.z, -p.x, p.y) / FW_INCH; }
vec3 fwFromSbox(vec3 p) { return vec3(-p.y, p.z, -p.x) * FW_INCH; }

float fwG()    { float g = fwHF(FW_H_GRAVITY); return g > 1.0 ? g : 800.0; }
float fwDt()   { return iTickDelta > 0.0 ? iTickDelta : 1.0 / 60.0; }

uint fwHash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float fwRand(uint x) { return float(fwHash(x) >> 8) * (1.0 / 16777216.0); }

// a body's column span: where the vertical line through room-local xy enters and leaves the body (room-local z);
// false if it misses. Spheres exactly, boxes as their oriented box, capsules as a box round the capsule.
bool fwBodySpan(uint b, vec2 lxy, vec3 centre, out float z0, out float z1)
{
	uint shape = sgBodyShape(b);
	vec3 dims = sgBodyDims(b);
	vec3 pc = fwToSbox(sgBodyPosition(b)) - centre;
	if (shape == SG_SHAPE_SPHERE) {
		float r = dims.x / FW_INCH;
		vec2 d = lxy - pc.xy;
		float q = r * r - dot(d, d);
		if (q <= 0.0) return false;
		float h = sqrt(q);
		z0 = pc.z - h; z1 = pc.z + h;
		return true;
	}
	vec3 half_ = shape == SG_SHAPE_BOX ? dims : vec3(dims.x, dims.y + dims.x, dims.x);   // internal metres
	if (shape != SG_SHAPE_BOX && shape != SG_SHAPE_CAPSULE) return false;
	// the line in the body's frame (internal space): origin at the column at the body's height, direction up (+Y)
	vec3 o = sgBodyToLocal(b, fwFromSbox(vec3(lxy, pc.z) + centre));
	vec3 dir = sgPhysInvRotate(sgBodyRotation(b), vec3(0.0, 1.0, 0.0));
	vec3 inv = 1.0 / mix(dir, vec3(1e-6), lessThan(abs(dir), vec3(1e-6)));
	vec3 t0 = (-half_ - o) * inv, t1 = (half_ - o) * inv;
	vec3 tn = min(t0, t1), tf = max(t0, t1);
	float a = max(max(tn.x, tn.y), tn.z), c = min(min(tf.x, tf.y), tf.z);
	if (a >= c) return false;
	z0 = pc.z + a / FW_INCH; z1 = pc.z + c / FW_INCH;
	return true;
}

// spray: k particles from a ring cursor (old ones are overwritten)
int fwAllocSpray(int count) { return int(atomicAdd(sg_state[fwH(FW_H_PCURSOR)], uint(count)) % uint(FW_P)); }
void fwSetParticle(int k, vec3 local, float life, vec3 vel, float radius)
{
	int w = FW_PARTS + (k % FW_P) * 8;
	sg_state[w] = floatBitsToUint(local.x); sg_state[w + 1] = floatBitsToUint(local.y); sg_state[w + 2] = floatBitsToUint(local.z);
	sg_state[w + 3] = floatBitsToUint(life);
	sg_state[w + 4] = floatBitsToUint(vel.x); sg_state[w + 5] = floatBitsToUint(vel.y); sg_state[w + 6] = floatBitsToUint(vel.z);
	sg_state[w + 7] = floatBitsToUint(radius);
}

void fwSplashEvent(float energy, vec2 world)
{
	uint n = atomicAdd(sg_state[fwH(FW_H_SPLASHN)], 1u);
	int w = fwH(FW_H_SPLASH + int(n % 8u) * 4);
	sg_state[w] = floatBitsToUint(fwHF(FW_H_TIME));
	sg_state[w + 1] = floatBitsToUint(energy);
	sg_state[w + 2] = floatBitsToUint(world.x);
	sg_state[w + 3] = floatBitsToUint(world.y);
}
