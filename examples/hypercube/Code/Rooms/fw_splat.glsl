// fw_splat.glsl — every frame (one thread per spray particle): each live drop is projected with the game camera
// (sg_camera, set by this frame's OnUpdate) and drawn into the spray's screen buffer as a short streak along its
// motion, keeping the nearest distance per texel (atomicMin) and counting the drops (atomicAdd). The water's screen
// pass (Flood.gs) reads the buffer: no CPU, no extra copies of the particles.
#include "fw_common.glsl"
#include "sgpu_scene.glsl"

void mainCompute(uvec3 id)
{
	int k = int(id.x);
	if (k >= FW_P || !fwRun()) return;
	if (sg_camera.position.w < 0.5) return;
	vec4 a = fwParticleA(k);
	if (a.w <= 0.0) return;
	vec4 b = fwParticleB(k);
	int W = int(sg_state[fwH(FW_H_SPLATW)]), H = int(sg_state[fwH(FW_H_SPLATH)]);
	if (W <= 0 || H <= 0) return;
	vec3 centre = fwCenter();
	vec3 eye = sg_camera.position.xyz;
	vec4 q = normalize(sg_camera.rotation);
	vec3 r = sgQuatRotate(q, vec3(1, 0, 0)), u = sgQuatRotate(q, vec3(0, 1, 0)), bk = sgQuatRotate(q, vec3(0, 0, 1));
	float t = 1.0 / tan(radians(clamp(sg_camera.params.x, 1.0, 179.0)) * 0.5);
	float aspect = iResolution.x / iResolution.y;
	// the streak: from where the drop is to where it was a little earlier (motion blur)
	vec3 p0 = fwFromSbox(centre + a.xyz) - eye;
	vec3 p1 = fwFromSbox(centre + a.xyz - b.xyz * (0.3 / 60.0)) - eye;
	float z0 = -dot(p0, bk), z1 = -dot(p1, bk);
	if (z0 < 0.05 || z1 < 0.05) return;
	vec2 s0 = (vec2(dot(p0, r) * t / aspect, dot(p0, u) * t) / z0) * 0.5 + 0.5;
	vec2 s1 = (vec2(dot(p1, r) * t / aspect, dot(p1, u) * t) / z1) * 0.5 + 0.5;
	s0 *= vec2(W, H); s1 *= vec2(W, H);
	float dist = length(p0) / FW_INCH;
	float rad0 = b.w / dist * t * 0.5 * float(H);
	float rad = clamp(rad0, 0.4, 1.8);
	uint weight = uint(clamp(rad0 * rad0 / (rad * rad), 0.12, 1.0) * 16.0);   // a drop smaller than a texel covers part of it   // radius in texels
	if (max(s0.x, s1.x) < -rad || min(s0.x, s1.x) > float(W) + rad || max(s0.y, s1.y) < -rad || min(s0.y, s1.y) > float(H) + rad) return;
	float len = min(length(s1 - s0), 12.0);
	vec2 dir = len > 0.01 ? normalize(s1 - s0) : vec2(0.0);
	float stride = max(rad, 1.0);                 // discs along the streak, a radius apart (they overlap)
	int steps = int(ceil(len / stride));
	uint depthBits = floatBitsToUint(dist);
	int R = int(ceil(rad + 0.5));
	for (int j = 0; j <= steps; j++) {
		vec2 c = s0 + dir * min(float(j) * stride, len);
		ivec2 base = ivec2(floor(c));
		for (int y = -R; y <= R; y++)
			for (int x = -R; x <= R; x++) {
				ivec2 px = base + ivec2(x, y);
				vec2 off = vec2(px) + 0.5 - c;           // from the drop's sub-texel centre: it moves smoothly
				float r2 = dot(off, off);
				if (r2 > (rad + 0.5) * (rad + 0.5)) continue;
				float edge = clamp(rad + 0.5 - sqrt(r2), 0.0, 1.0);          // anti-aliased rim: partial cover at the edge
				if (px.x < 0 || px.y < 0 || px.x >= W || px.y >= H) continue;
				int i = px.y * W + px.x;
				// a drop is a ball: the middle of it is nearer than its rim
				float bulge = sqrt(max(rad * rad - r2, 0.0)) / max(rad, 0.5) * b.w;
				atomicMin(sg_state[FW_SPLAT + i], floatBitsToUint(max(dist - bulge, 0.1)));
				uint wgt = uint(float(weight) * edge + 0.5);
				if (wgt > 0u) atomicAdd(sg_state[FW_SPLAT + FW_SPLAT_MAX + i], wgt);
			}
	}
}
