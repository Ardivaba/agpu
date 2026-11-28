// sw_splat.glsl — every frame (one thread per creature): each creature is projected with the game camera (sg_camera,
// set by this frame's OnUpdate) and added into the swarm's screen buffers. Far creatures are soft points stretched into
// a streak along their motion; near ones are drawn as a moth: a bright body and two wing lobes across its motion that
// flap. Each texel sums the light (intensity, intensity x hue: the colour) and keeps the nearest creature's distance,
// which the screen pass tests against the scene. Seen from outside the room, only creatures in line with a hatch draw.
#include "sw_common.glsl"
#include "sgpu_scene.glsl"

void swDeposit(int W, int H, vec2 c, float wgt, float hue, uint depthBits)
{
	vec2 g = c - 0.5;
	ivec2 b = ivec2(floor(g));
	vec2 f = g - vec2(b);
	for (int k = 0; k < 4; k++) {
		ivec2 t = b + ivec2(k & 1, k >> 1);
		if (t.x < 0 || t.y < 0 || t.x >= W || t.y >= H) continue;
		float ww = ((k & 1) == 1 ? f.x : 1.0 - f.x) * ((k >> 1) == 1 ? f.y : 1.0 - f.y) * wgt;
		uint I = uint(ww * 1024.0 + 0.5);
		if (I == 0u) continue;
		int idx = t.y * W + t.x;
		atomicAdd(sg_state[SW_SPL + idx], I);
		atomicAdd(sg_state[SW_SPL + SW_SPLAT_MAX + idx], uint(ww * hue * 1024.0 + 0.5));
		if (ww > 0.02) atomicMin(sg_state[SW_SPL + 2 * SW_SPLAT_MAX + idx], depthBits);
	}
}

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_N || !swRun()) return;
	if (sg_camera.position.w < 0.5) return;
	int W = int(sg_state[swH(SW_H_SPLATW)]), H = int(sg_state[swH(SW_H_SPLATH)]);
	if (W <= 0 || H <= 0) return;
	int w = swAgW(i);
	vec4 a0 = swLoad4(w), a1 = swLoad4(w + 4);
	vec2 eh = unpackUnorm2x16(sg_state[w + 7]);
	vec3 centre = swCenter();
	vec3 eye = sg_camera.position.xyz;
	vec3 camL = swToSbox(eye) - centre;
	vec3 p = a0.xyz;

	// from outside the room the walls hide it, but for the hatches (wall faces only: 96 in square, on the floor)
	if (max(max(abs(camL.x), abs(camL.y)), abs(camL.z)) > SW_HALF) {
		vec3 d = camL - p;
		float te = 1e9;
		int ax = 0;
		for (int a = 0; a < 3; a++)
			if (abs(d[a]) > 1e-5) {
				float tt = (sign(d[a]) * SW_HALF - p[a]) / d[a];
				if (tt < te) { te = tt; ax = a; }
			}
		vec3 x = p + d * te;
		if (ax == 2) return;
		float u = ax == 0 ? x.y : x.x;
		if (abs(u) > 48.0 || abs(x.z - (48.0 - SW_HALF)) > 48.0) return;
	}

	vec3 world = centre + p;
	vec4 q = normalize(sg_camera.rotation);
	vec3 R = sgQuatRotate(q, vec3(1, 0, 0)), U = sgQuatRotate(q, vec3(0, 1, 0)), BK = sgQuatRotate(q, vec3(0, 0, 1));
	float tf = 1.0 / tan(radians(clamp(sg_camera.params.x, 1.0, 179.0)) * 0.5);
	float aspect = iResolution.x / iResolution.y;
	float e = eh.x;
	bool ringed = eh.y >= 0.5;                                       // in its ring round the still visitor
	float hue = (eh.y - (ringed ? 0.5 : 0.0)) / 0.499;
	float trail = ringed ? 0.3 : 0.018 + 0.05 * e;                                   // seconds of motion behind it: the streak
	vec3 p0 = swFromSbox(world) - eye;
	vec3 p1 = swFromSbox(world - a1.xyz * trail) - eye;
	float z0 = -dot(p0, BK), z1 = -dot(p1, BK);
	if (z0 < 0.05) return;
	if (z1 < 0.05) { p1 = p0; z1 = z0; }
	vec2 s0 = ((vec2(dot(p0, R) * tf / aspect, dot(p0, U) * tf) / z0) * 0.5 + 0.5) * vec2(W, H);
	vec2 s1 = ((vec2(dot(p1, R) * tf / aspect, dot(p1, U) * tf) / z1) * 0.5 + 0.5) * vec2(W, H);
	float dist = length(p0) / SW_INCH;
	float ppi = tf * 0.5 * float(H) / max(dist, 1.0);                // texels per inch at its distance
	float rad0 = 0.6 * ppi;                                         // its body's glow, in texels
	float ph = a0.w;
	float flash = pow(0.5 + 0.5 * cos(6.2831853 * ph), 10.0);
	float wing = sin(6.2831853 * (16.0 + 7.0 * swRand(uint(i), 20u)) * iTime + ph * 40.0);
	float bright = (ringed ? 0.5 + 2.0 * flash : 0.12 + 0.04 * wing + 1.0 * flash) + 1.2 * e;
	bright *= 1.0 * smoothstep(8.0, 26.0, dist) * swHF(SW_H_WAKE);
	bright *= (1.0 - 0.25 * swHF(SW_H_DIM)) * (1.0 + 0.8 * swHF(SW_H_WATCH) * flash);   // the puzzle: dim while they sleep, a hard shared flash while they watch
	if (swRand(uint(i), 2u) >= SW_GATHERERS) bright *= 1.0 - 0.55 * swHF(SW_H_GATHER);   // the ones not in the rings dim
	if (bright < 0.002) return;
	float m = 8.0;
	if (max(s0.x, s1.x) < -m || min(s0.x, s1.x) > float(W) + m || max(s0.y, s1.y) < -m || min(s0.y, s1.y) > float(H) + m) return;
	uint depthBits = floatBitsToUint(dist);

	vec2 md = s1 - s0;
	float len = min(length(md), ringed ? 32.0 : 16.0);   // the rings: a long arc each, so they join into a band
	vec2 dir = len > 0.01 ? normalize(md) : vec2(1.0, 0.0);
	// near ones are drawn as moths, while the frame's budget lasts (a crowd right at the camera would cost too much)
	bool moth = rad0 >= 2.5 && !ringed;
	if (moth) {
		uint area = uint(ceil(min(rad0, 4.5) * 1.3)) * 2u + 1u;
		moth = atomicAdd(sg_state[swH(SW_H_SPLATCOST)], area * area) < SW_SPLAT_BUDGET;
	}
	if (!moth) {
		// a point of light and its streak: the same light spread along where it was this last moment
		float total = bright * clamp(rad0 * rad0, 0.12, 1.0) * (1.0 + 0.12 * min(len, 16.0));
		int steps = min(int(ceil(len)), 16);
		float stepLen = steps > 0 ? len / float(steps) : 0.0;
		float taper = ringed ? 0.3 : 0.8;
		float norm = 0.0;
		for (int j = 0; j <= 16; j++) { if (j > steps) break; norm += 1.0 - taper * float(j) / max(float(steps), 1.0); }
		for (int j = 0; j <= 16; j++) {
			if (j > steps) break;
			float fj = float(j) / max(float(steps), 1.0);
			swDeposit(W, H, s0 + dir * (float(j) * stepLen), total * (1.0 - taper * fj) / norm, hue, depthBits);
		}
		if (rad0 > 1.1 && !ringed) {                                            // a soft halo round the nearer ones
			float o = min(0.8 * rad0, 1.3);
			for (int k = 0; k < 4; k++) swDeposit(W, H, s0 + vec2(k < 2 ? (k == 0 ? o : -o) : 0.0, k >= 2 ? (k == 2 ? o : -o) : 0.0), total * 0.18, hue, depthBits);
		}
		return;
	}
	// near: a moth, flapping, facing the way it flies
	float rad = min(rad0, 4.5);
	vec2 along = -dir, across = vec2(-dir.y, dir.x);
	float flap = 0.3 + 0.7 * abs(wing);
	int Rr = int(ceil(rad * 1.3));
	vec2 base = floor(s0);
	float b = bright * 0.8;
	for (int y = -6; y <= 6; y++) {
		if (y < -Rr || y > Rr) continue;
		for (int x = -6; x <= 6; x++) {
			if (x < -Rr || x > Rr) continue;
			ivec2 t = ivec2(base) + ivec2(x, y);
			if (t.x < 0 || t.y < 0 || t.x >= W || t.y >= H) continue;
			vec2 o = vec2(t) + 0.5 - s0;
			float u = dot(o, along) / (rad * 0.55), v = dot(o, across) / (rad * (0.3 + 0.9 * flap));
			float body = exp(-(u * u * 1.2 + v * v * 5.0) * 2.0);
			float wings = 0.6 * exp(-((u + 0.15) * (u + 0.15) * 2.5 + (abs(v) - 0.6) * (abs(v) - 0.6) * 7.0));
			float k = body + 0.55 * wings * flap;
			if (k < 0.03) continue;
			float ww = b * k;
			int idx = t.y * W + t.x;
			atomicAdd(sg_state[SW_SPL + idx], uint(ww * 1024.0 + 0.5));
			atomicAdd(sg_state[SW_SPL + SW_SPLAT_MAX + idx], uint(ww * hue * 1024.0 + 0.5));
			if (k > 0.5) atomicMin(sg_state[SW_SPL + 2 * SW_SPLAT_MAX + idx], depthBits);
		}
	}
}
