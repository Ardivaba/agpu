// fw_bodies.glsl — one thread per physics body slot (FW_BODY_THREADS), plus 256 for the torrent's spray.
//   bodies   lists the bodies inside the room (fw_occ pushes the water away from them), and splashes: a body that
//            plunges into the water throws a crown of spray and leaves a splash event for OnAudio. Positions and
//            velocities are read straight from the physics solver's body buffer.
//   torrent  the column's foot throws spray outwards and up; droplets peel off the falling column.
#include "fw_common.glsl"

#define FW_BODY_THREADS 8192         // = the project's physics.maxBodies (or more)

void bodySplash(uint b, vec3 centre, float t)
{
	if (!sgBodyAlive(b) || sgBodyType(b) == SG_BODY_STATIC) { if (b < uint(FW_NN)) fwSetAF(FW_A_BSUB, int(b), 0.0); return; }
	uint shape = sgBodyShape(b);
	if (shape > SG_SHAPE_BOX) return;
	vec3 l = fwToSbox(sgBodyPosition(b)) - centre;
	if (abs(l.x) > FW_HALF || abs(l.y) > FW_HALF || abs(l.z) > FW_HALF + 48.0) { if (b < uint(FW_NN)) fwSetAF(FW_A_BSUB, int(b), 0.0); return; }
	vec3 dims = sgBodyDims(b);
	vec3 half_ = shape == SG_SHAPE_SPHERE ? vec3(dims.x) : shape == SG_SHAPE_BOX ? dims : vec3(dims.x, dims.y + dims.x, dims.x);
	vec3 up = sgPhysInvRotate(sgBodyRotation(b), vec3(0.0, 1.0, 0.0));
	float ext = dot(abs(up), half_) / FW_INCH;
	float radius = (shape == SG_SHAPE_SPHERE ? dims.x : length(half_) ) / FW_INCH;
	// the water level round the body: a ring just outside it (the columns it fills can't tell, they hold the body)
	float ring = 0.0, wet = 0.0;
	for (int j = 0; j < 8; j++) {
		float a = 0.785398 * float(j);
		float s_ = fwSample(l.xy + vec2(cos(a), sin(a)) * (radius + 2.0 * FW_CELL)).x;
		if (s_ > 0.05) { ring += s_; wet += 1.0; }
	}
	float depth = wet > 0.0 ? ring / wet : 0.0;
	// floating bodies must not fall asleep at rest on the water (the waves would stop moving them)
	bool awake_ = (sgBodyFlags(b) & SG_BODYF_NOSLEEP) != 0u;
	if (sgBodyType(b) == SG_BODY_DYNAMIC && !awake_ && depth > 1.0) sgSetBodyFlags(b, SG_BODYF_NOSLEEP, 0u);
	uint k = atomicAdd(sg_state[fwH(FW_H_NBODY)], 1u);
	if (k < uint(FW_BODIES)) {
		sg_state[fwA(FW_A_LIST, int(k))] = b;
		sg_state[fwA(FW_A_LIST, FW_BODIES + int(k))] = floatBitsToUint(depth);
	}

	// how much of it is under water now, against last tick
	float s = FW_FLOOR + depth;
	float frac = depth > 0.5 ? clamp((s - (l.z - ext)) / (2.0 * ext), 0.0, 1.0) : 0.0;
	if (b >= uint(FW_NN)) return;                                 // (splash memory for the first FW_NN slots)
	float before = fwAF(FW_A_BSUB, int(b));
	fwSetAF(FW_A_BSUB, int(b), frac);
	if (sgBodyType(b) != SG_BODY_DYNAMIC) return;
	vec3 v = fwToSbox(sgBodyVelocity(b));
	float m = sgBodyMass(b);
	float plunge = frac - before;
	bool into = plunge > 0.02 && v.z < -70.0;
	bool outOf = plunge < -0.03 && v.z > 90.0;
	if (!into && !outOf) return;
	float e = m * v.z * v.z * 1e-4 * (into ? 1.0 : 0.3);
	int count = clamp(int(e * 0.5), 6, 480);
	int first = fwAllocSpray(count);
	float speed = abs(v.z);
	uint seed = fwHash(b * 7919u + uint(iTick) * 31u);
	for (int j = 0; j < count; j++) {
		uint r = seed + uint(j) * 4u;
		float a = 6.2831853 * fwRand(r);
		vec2 dir = vec2(cos(a), sin(a));
		float ring = radius * mix(0.7, 1.15, fwRand(r + 1u));
		float up_ = mix(0.25, 1.1, fwRand(r + 2u)) * speed * 0.75 + 40.0;
		float out_ = mix(0.15, 0.7, fwRand(r + 3u)) * speed * 0.5 + 20.0;
		vec3 p = vec3(l.xy + dir * ring, s + 1.0);
		vec3 vel = vec3(dir * out_ + v.xy * 0.3, up_);
		fwSetParticle(first + j, p, mix(1.2, 2.6, fwRand(r + 5u)), vel, mix(0.2, 0.9, fwRand(r + 6u) * fwRand(r + 7u) + 0.2));
	}
	fwSplashEvent(clamp(sqrt(e) / 60.0, 0.05, 1.0), (centre + l).xy);
}

void torrentSpray(uint k, vec3 centre, float t)
{
	float q = fwHF(FW_H_POUR);
	if (q <= 0.0) return;
	vec3 footAt = fwTorrentFoot();                         // where the column meets the water (or the floor)
	float s = footAt.z;
	float rFoot = fwTorrentRadius(s);
	if (rFoot <= 0.0) return;
	float vFoot = fwTorrentSpeed(s);
	float strength = clamp(q / 600000.0, 0.05, 1.0);
	uint seed = fwHash(k * 104729u + uint(iTick) * 7u);
	if (fwRand(seed) > strength * 1.6) return;
	int n = 2;
	int first = fwAllocSpray(n);
	for (int j = 0; j < n; j++) {
		uint r = seed + 11u + uint(j) * 8u;
		float a = 6.2831853 * fwRand(r);
		vec2 dir = vec2(cos(a), sin(a));
		if (k < 160u) {
			// the foot: a ring of spray thrown out and up where the column hits
			float out_ = mix(60.0, 320.0, fwRand(r + 1u)) * (0.4 + 0.6 * strength);
			float up_ = mix(30.0, 420.0, fwRand(r + 2u) * fwRand(r + 3u)) * (0.5 + 0.5 * strength);
			vec3 p = vec3(footAt.xy + dir * rFoot * mix(0.6, 1.2, fwRand(r + 4u)), s + mix(0.0, 6.0, fwRand(r + 5u)));
			fwSetParticle(first + j, p, mix(0.6, 1.8, fwRand(r + 6u)), vec3(dir * out_, up_), mix(0.2, 0.9, fwRand(r + 7u)));
		} else {
			// droplets peeling off the falling column
			float z = mix(s + 10.0, FW_HALF - 6.0, fwRand(r + 1u));
			float rz = fwTorrentRadius(z);
			vec3 p = vec3(fwTorrentAxis(z) + dir * rz * mix(0.95, 1.2, fwRand(r + 5u)), z);   // off the lumpy surface
			vec3 vel = vec3(dir * mix(15.0, 110.0, fwRand(r + 2u) * fwRand(r + 6u)), -fwTorrentSpeed(z) * mix(0.8, 1.0, fwRand(r + 3u)));
			fwSetParticle(first + j, p, 1.5, vel, mix(0.25, 0.7, fwRand(r + 4u)));
		}
	}
}

void mainCompute(uvec3 id)
{
	if (!fwRun()) return;
	vec3 centre = fwCenter();
	float t = fwHF(FW_H_TIME);
	if (id.x < uint(FW_BODY_THREADS)) { if (id.x < sgBodyCount()) bodySplash(id.x, centre, t); }
	else torrentSpray(id.x - uint(FW_BODY_THREADS), centre, t);
}
