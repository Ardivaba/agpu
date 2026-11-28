// sw_boids.glsl — one thread per creature, every tick: the flock. Each creature looks at its neighbours in the 27
// hash grid cells round it (in the sorted copy, at most SW_CAP of them, its own cell first) for separation, alignment
// and cohesion, and steers by the curl-noise wander, its group's leader, the room's lamp, the walls and the visitor:
//
//   walking   they part round him: a personal space that widens with his speed, a bow wave pushing them aside
//   punch     a burst (SW_H_PULSE): they scatter from it, flaring white, and fly fast for a while
//   still     the gatherers (62%) come in to orbits round him at eye height, and their fireflies pull into step
//   provoked  the attackers (a share that grows with SW_H_ATTACK) dive for his head: the smother (the Peril)
//
// Then it integrates, keeps inside the walls, advances its firefly phase (Kuramoto-coupled to its neighbours'), and
// adds what it contributes to the statistics (the audio round the listener, the density on the visitor).
#include "sw_common.glsl"

#define SW_CAP  48                     // neighbours looked at
#define SW_R    10.0                   // neighbourhood radius (in)
#define SW_RS   3.2                    // separation radius

void mainCompute(uvec3 id)
{
	int i = int(id.x);
	if (i >= SW_N || !swRun()) return;
	int w = swAgW(i);
	vec4 a0 = swLoad4(w), a1 = swLoad4(w + 4);
	vec3 p = a0.xyz, v = a1.xyz;
	float ph = a0.w;
	vec2 eh = unpackUnorm2x16(sg_state[w + 7]);
	float e = eh.x;
	float dt = swDt(), t = swHF(SW_H_TIME);
	uint s = uint(i);

	// ---- neighbours (the sorted copy)
	ivec3 c = swCellOf(p);
	vec3 sep = vec3(0.0), ali = vec3(0.0), coh = vec3(0.0);
	float n = 0.0, kur = 0.0;
	int seen = 0;
	for (int k = 0; k < 27; k++) {
		int o = (k + 13) % 27;                             // the creature's own cell first
		ivec3 cc = c + ivec3(o % 3, (o / 3) % 3, o / 9) - 1;
		if (any(lessThan(cc, ivec3(0))) || any(greaterThanEqual(cc, ivec3(SW_GRID)))) continue;
		int ci = swCellIdx(cc);
		int st = int(sg_state[SW_STA + ci]), cnt = int(sg_state[SW_CNT + ci]);
		for (int m = 0; m < SW_CAP; m++) {
			if (m >= cnt || seen >= SW_CAP) break;
			int j = SW_SO + (st + m) * 8;
			seen++;
			vec3 q = swLoad3(j);
			vec3 d = p - q;
			float d2 = dot(d, d);
			if (d2 < 1e-6 || d2 > SW_R * SW_R) continue;
			n += 1.0;
			ali += swLoad3(j + 4);
			coh += q;
			if (d2 < SW_RS * SW_RS) sep += d / (d2 + 0.6);
			kur += sin(6.2831853 * (uintBitsToFloat(sg_state[j + 3]) - ph));
		}
		if (seen >= SW_CAP) break;
	}

	float spd = length(v);
	vec3 fwd = spd > 1e-3 ? v / spd : vec3(1.0, 0.0, 0.0);
	float gather = swHF(SW_H_GATHER), attack = swHF(SW_H_ATTACK), sync = swHF(SW_H_SYNC);
	float mood = swHF(SW_H_MOOD);                       // the puzzle: 0 asleep .. 1 watching
	float light = swHF(SW_H_LIGHT);
	float cruise = (40.0 + 26.0 * swRand(s, 8u)) * (1.0 + 1.8 * e);

	// ---- free flight: boids, the wander, the group's leader, the lamp
	vec3 fly = vec3(0.0);
	if (n > 0.0) {
		fly += (ali / n - v) * 1.5;
		fly += (coh / n - p) * 1.2;
	}
	fly += swCurl(p, t) * 40.0;
	float gr = swRand(s, 30u);
	int g = gr < 0.4 ? 0 : (gr < 0.65 ? 1 : (gr < 0.85 ? 2 : 3));     // four flocks: 40, 25, 20 and 15%
	vec3 lead = swLeader(g, t);
	if (g == 0 && swHF(SW_H_PRESENT) > 0.5)     // the biggest flock is curious: it hangs round the visitor
		lead = mix(lead, swHV(SW_H_EYE) + vec3(cos(t * 0.35) * 80.0, sin(t * 0.35) * 80.0, 14.0), 0.7);
	vec3 toLead = lead - p;
	float ld = length(toLead);
	fly += toLead / max(ld, 1.0) * min(ld * 0.6 + max(ld - 32.0, 0.0) * 5.0, 420.0);            // a spring to the group: four murmurations
	fly += -p / (length(p) + 60.0) * 14.0 * light;      // moths: a pull towards the room's lamp, as bright as it is
	fly += fwd * (cruise - spd) * 1.6;

	vec3 acc = fly;
	vec3 push = sep * 650.0;                             // separation: in every mode
	bool gatherer = swRand(s, 2u) < SW_GATHERERS;
	float roleA = swRand(s, 3u);
	bool attacker = roleA < attack * 0.3;               // at most 30% of them come for him
	float settledHere = 0.0;

	// ---- the visitor
	if (swHF(SW_H_PRESENT) > 0.5) {
		vec3 feet = swHV(SW_H_FEET), eye = swHV(SW_H_EYE), pv = swHV(SW_H_PVEL);
		vec3 A = feet + vec3(0.0, 0.0, 10.0), B = eye + vec3(0.0, 0.0, 6.0), ab = B - A;
		vec3 Q = A + ab * clamp(dot(p - A, ab) / max(dot(ab, ab), 1.0), 0.0, 1.0);
		vec3 dq = p - Q;
		float r = length(dq);
		vec3 dir = r > 1e-3 ? dq / r : vec3(0.0, 0.0, 1.0);
		float walk = length(pv.xy);
		vec3 wdir = walk > 1.0 ? vec3(pv.xy / walk, 0.0) : vec3(0.0);
		float ahead = max(dot(dir, wdir), 0.0);

		// gather: three thin rings of light round him, an armillary at eye height, each turning its own way and slowly
		// precessing; the creatures come in a few at a time
		if (gatherer && gather > 0.001 && !attacker) {
			int ring = int(swRand(s, 4u) * 3.0);
			float rk = float(ring);
			float fit = clamp((SW_HALF - 14.0 - max(abs(feet.x), abs(feet.y))) / 115.0, 0.55, 1.0);   // near a wall the rings shrink to fit
			float ro = (50.0 + 31.0 * rk) * fit + 4.0 * (swRand(s, 5u) - 0.5);
			vec3 C = vec3(feet.xy, eye.z - 15.0 + 20.0 * rk);           // round his chest, at his eyes, above him
			vec3 nrm = normalize(vec3(sin(t * 0.07 + rk * 2.1) * 0.13, cos(t * 0.05 + rk * 1.3) * 0.11, 1.0));
			vec3 rel = p - C;
			float h = dot(rel, nrm);
			vec3 inp = rel - nrm * h;
			float rr = length(inp);
			vec3 radial = rr > 1e-3 ? inp / rr : vec3(1.0, 0.0, 0.0);
			vec3 tang = cross(nrm, radial) * (ring == 1 ? -1.0 : 1.0);
			float om = (0.36 - 0.07 * rk) * (0.9 + 0.2 * swRand(s, 6u));
			float hh = 3.0 * (swRand(s, 15u) - 0.5);
			vec3 want = tang * om * ro + radial * clamp((ro - rr) * 3.5, -120.0, 120.0) + nrm * clamp((hh - h) * 3.5, -90.0, 90.0);
			vec3 ga = (want - v) * 3.5;
			float gw = gather * smoothstep(0.0, 1.0, gather * 1.6 - swRand(s, 17u) * 0.6);
			acc = mix(acc, ga, gw);
			push *= 1.0 - gw;                                 // in orbit nobody shoves: separation would swell each ring into a fat torus
			if (abs(ro - rr) < 10.0 && abs(h - hh) < 8.0) { settledHere = gw; swAcc(SW_S_SETTLED, 1.0); }
		}
		else if (gather > 0.001 && !attacker) {
			// the rest calm down and drift up under the ceiling, dimmer
			acc += vec3(0.0, 0.0, (70.0 - p.z) * 0.6 - v.z * 0.8) * gather;
		}
		// the puzzle's mood: Stirring, then Watching, the rest turn their heads to him and hang there, facing him
		if (mood > 0.001 && !attacker && !(gatherer && gather > 0.001)) {
			vec3 toEye = eye - p;
			float de = length(toEye);
			vec3 face = toEye / max(de, 1.0);
			float keep = 70.0 + 90.0 * swRand(s, 18u);                // each hangs at its own distance
			vec3 want = face * (16.0 + clamp((de - keep) * 0.5, -30.0, 40.0));
			acc = mix(acc, (want - v) * 2.6, mood * 0.9);
		}
		// provoked: the attackers dive for his head and chest
		if (attacker) {
			vec3 off = normalize(vec3(swRand(s, 9u), swRand(s, 10u), swRand(s, 11u)) * 2.0 - 1.0 + 1e-4) * (6.0 + 12.0 * swRand(s, 12u));
			vec3 tgt = mix(eye, (A + B) * 0.5, 0.35) + off + vec3(swCurl(p * 3.0, t * 4.0).xy * 8.0, 0.0);
			vec3 want = normalize(tgt - p + vec3(1e-4)) * (170.0 + 140.0 * attack);
			acc = mix(acc, (want - v) * 3.2, smoothstep(0.0, 0.3, attack));
		}
		// personal space: they part round him, wider ahead of him the faster he walks (none for the attackers)
		float Rps = (22.0 + 0.3 * walk * (0.55 + 0.9 * ahead)) * (attacker ? 0.0 : 1.0) * (1.0 - 0.3 * gather);
		if (r < Rps) {
			float k = 1.0 - r / Rps;
			vec3 side = dir - wdir * dot(dir, wdir);
			side.z *= 0.4;
			push += (dir * 1500.0 + normalize(side + vec3(1e-4)) * 800.0 * ahead) * k * k;
			if (walk > 40.0 && r < Rps * 0.8) swAcc(SW_S_PART, 1.0);
		}
		if (r < 18.0) swAcc(SW_S_SMOTHER, (1.0 - r / 18.0) * 100.0);
		if (r < 80.0) swAcc(SW_S_NEAR, 1.0);
	}

	// ---- the walls: a soft push inside the last 40 in
	for (int ax = 0; ax < 3; ax++) {
		float d = SW_HALF - abs(p[ax]);
		float m = ax == 2 && p[ax] < 0.0 ? 26.0 : 40.0;
		if (d < m) { float k = 1.0 - d / m; push[ax] -= sign(p[ax]) * k * k * 1300.0; }
	}

	// ---- a scatter burst (a punch, a jump): away from it, flaring
	vec4 pulse = vec4(swHV(SW_H_PULSE), swHF(SW_H_PULSE + 3));
	if (pulse.w > 0.0) {
		vec3 d = p - pulse.xyz;
		float dl = length(d) + 1.0;
		float k = pulse.w * exp(-dl / 120.0);
		v += (d / dl + swCurl(p * 2.0, t) * 0.4) * 560.0 * k;
		e = min(e + k * 1.4, 1.0);
	}

	// ---- integrate
	v += (acc + push) * dt;
	spd = length(v);
	float vmax = 230.0 + 280.0 * e + (attacker ? 170.0 * attack : 0.0);
	if (spd > vmax) v *= vmax / spd;
	else if (spd < 14.0) v = (spd > 1e-3 ? v / spd : fwd) * 14.0;
	p += v * dt;
	for (int ax = 0; ax < 3; ax++) {
		float lim = SW_HALF - 2.0;
		if (abs(p[ax]) > lim) { p[ax] = sign(p[ax]) * lim; if (p[ax] * v[ax] > 0.0) v[ax] *= -0.5; }
	}
	spd = length(v);
	e *= exp(-dt * 0.8);

	// ---- the firefly: its own rhythm, pulled into step with its neighbours' as the settled ring syncs
	float w0 = mix(0.6 + 0.7 * swRand(s, 13u), 0.85, sync * settledHere);
	float cpl = n > 0.0 ? kur / n : 0.0;
	ph = fract(ph + dt * (mix(w0, 2.0, mood) + (0.25 + 2.4 * sync * settledHere) * cpl));
	if (mood > 0.001) {
		// Stirring and Watching: every light falls into step with the room's shared 2 Hz clock
		float phg = fract(2.0 * (t - swHF(SW_H_MOODT)));
		float dph = fract(phg - ph + 0.5) - 0.5;
		ph = fract(ph + dph * min(1.0, dt * 7.0 * mood * mood));
	}
	float flash = pow(0.5 + 0.5 * cos(6.2831853 * ph), 10.0);

	// ---- the colour: teal when sparse and slow, lime when they stream, gold when settled, white scared, red attacking
	float dens = min(n / 10.0, 1.0);
	float hue = 0.05 + 0.20 * dens + 0.12 * smoothstep(50.0, 200.0, spd);
	hue = mix(hue, 0.585 + 0.05 * sync + 0.03 * swHF(SW_H_WARMTH), settledHere);   // the rings: warm white-gold
	hue = mix(hue, 0.74, e);
	if (attacker) hue = mix(hue, 0.97, smoothstep(0.2, 0.7, attack));

	swStore4(w, vec4(p, ph));
	swStore4(w + 4, vec4(v, 0.0));
	sg_state[w + 7] = packUnorm2x16(vec2(clamp(e, 0.0, 1.0), clamp(hue, 0.0, 1.0) * 0.499 + (settledHere > 0.5 ? 0.5 : 0.0)));   // hue, and whether it is in its ring

	// ---- statistics
	if ((i & 15) == 0) { swAcc(SW_S_HUE, hue * 1600.0); swAcc(SW_S_SPEED, spd * 16.0); }   // a sample: one in 16
	vec3 L = swHV(SW_H_LISTEN);
	vec3 dl = p - L;
	float dd = dot(dl, dl);
	if (dd < 220.0 * 220.0) {
		float aw = 1.0 / (1.0 + dd / (40.0 * 40.0));
		swAcc(SW_S_AUDW, aw * 1000.0);
		swAcc(SW_S_AUDSPD, aw * spd * 10.0);
		swAcc(SW_S_AUDPAN, aw * clamp(dot(dl, swHV(SW_H_RIGHT)) / (sqrt(dd) + 8.0), -1.0, 1.0) * 1000.0);
		swAcc(SW_S_AUDFL, aw * flash * 1000.0);
		swAcc(SW_S_AUDSYNC, aw * cos(6.2831853 * ph) * 1000.0);
		swAcc(SW_S_AUDPH, aw * sin(6.2831853 * ph) * 1000.0);
		if (dd < 16.0 * 16.0 && spd > 50.0) { swAcc(SW_S_CLOSE, 1.0); for (int k = 0; k < 3; k++) swAcc(SW_S_CLOSEX + k, dl[k]); }
	}
}
