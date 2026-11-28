// swarm_sim.glsl — The Swarm's creatures: one block of sg_state words that every part of the room reads in place.
//
//   writes                                    reads (the same words, the same frame, no copies)
//   ----------------------------------------  ----------------------------------------------------------------
//   Swarm.gs OnShowTick: the controls         sw_*.glsl tick passes: the boids (hash grid, flocking, fireflies)
//   sw_* tick passes: the creatures, stats    sw_* frame passes: the splats (motion streaks, wings) and the bloom
//   sw_* frame passes: the screen buffers     Swarm.gs [Draw] screen pass: creatures, bloom, light on the walls
//                                             Swarm.gs OnShowTick: Peril, the events; OnAudio: the wings
//
// Shared code, not a component: the passes #include it, Swarm.gs reaches it through [GlslBuiltins] Sw. Units and axes
// are s&box's (inches, Z up). Creatures live in room-local coordinates (the room's centre is 0, walls at ±SW_HALF).
#ifndef SWARM_SIM_GLSL
#define SWARM_SIM_GLSL 1

#define SW_BASE    2461384            // first sg_state word (ROOMS.md registry: The Swarm)
#define SW_MAX     131072             // capacity of the creature arrays
#ifndef SW_N
#define SW_N       100352             // creatures alive (the count to tune; <= SW_MAX)
#endif
#define SW_GATHERERS 0.36            // the share of them that come in to orbit a still visitor
#define SW_HALF    192.0              // the room's inner half size
#define SW_GRID    32                 // hash grid cells per side
#define SW_G3      (SW_GRID * SW_GRID * SW_GRID)
#define SW_CELL    (2.0 * SW_HALF / float(SW_GRID))   // 12 in
#define SW_WALLN   32                 // wall light map texels per side (one per grid cell)
#define SW_SPLAT_MAX (960 * 544)      // screen buffers: at most half resolution at 1080p
#define SW_BLOOM_MAX (240 * 136)      // bloom: a quarter of the splat buffer per side

// ---------------------------------------------------------------- header (SW_BASE + ...)
#define SW_H_INIT    0                // 1 once the creatures are spawned
#define SW_H_CENTER  1                // 3: the room's centre (world)                    [Swarm.gs]
#define SW_H_TIME    4                // room clock (s)                                  [Swarm.gs]
#define SW_H_AWAKE   5                // 1 while the room is awake (every pass returns at once otherwise)
#define SW_H_TICK    6
#define SW_H_WAKE    7                // 0..1 fade                                       [Swarm.gs]
#define SW_H_FEET    8                // 3: the visitor's feet (room-local)              [Swarm.gs]
#define SW_H_EYE     11               // 3: his eye (room-local)
#define SW_H_PVEL    14               // 3: his velocity
#define SW_H_PRESENT 17               // 1: he is in the room
#define SW_H_GATHER  18               // 0..1: he stands still, they come and orbit him
#define SW_H_ATTACK  19               // 0..1: provoked, they go for him
#define SW_H_SYNC    20               // 0..1: the settled ring's fireflies pull into step
#define SW_H_WARMTH  21               // the narrator's warmth
#define SW_H_PULSE   22               // 4: a scatter burst this tick (room-local xyz, strength)
#define SW_H_LISTEN  26               // 3: the listener (room-local)
#define SW_H_RIGHT   29               // 3: the listener's right
#define SW_H_LIGHT   32               // the room's light, 0..1
#define SW_H_SPLATW  36
#define SW_H_SPLATH  37
#define SW_H_BLOOMW  39
#define SW_H_BLOOMH  40
#define SW_H_SPLATCOST 41             // texels the near moths cover this frame (sw_splat: past SW_SPLAT_BUDGET they draw as points)
#define SW_SPLAT_BUDGET 2000000u
#define SW_H_MOOD    42               // the puzzle's mood (Swarm.gs): 0 asleep, rising through the Stirring, 1 Watching
#define SW_H_MOODT   43               // when the shared 2 Hz clock started (the Stirring's start)
#define SW_H_WATCH   44               // 1 while they watch (all flash together on the 2 Hz clock)
#define SW_H_DIM     45               // 0..1: how dim the asleep room is
#define SW_H_PLATE   46               // the plate's fill (0..1), for the logs
#define SW_ACC       64               // tick accumulators (atomicAdd, fixed point), published by sw_begin at SW_PUB
#define SW_PUB       96
#define SW_HEADER    256

// stats (swStat( k )): published floats, last tick's
#define SW_S_PART    0                // creatures shoved aside by the walking visitor
#define SW_S_SETTLED 1                // creatures in their orbit round the still visitor
#define SW_S_SMOTHER 2                // weighted count on him (within 18 in of his body): the Peril
#define SW_S_AUDW    3                // Σ w round the listener, w = 1 / (1 + (d / 40 in)²)
#define SW_S_AUDSPD  4                // their w-weighted mean speed (in/s)
#define SW_S_AUDPAN  5                // their w-weighted pan, -1 left .. 1 right
#define SW_S_AUDFL   6                // their w-weighted flash brightness
#define SW_S_AUDSYNC 7                // the phase coherence of the fireflies round the listener, 0..1
#define SW_S_AUDPH   8                // and their mean phase (cycles)
#define SW_S_HUE     9                // the swarm's mean hue
#define SW_S_SPEED   10               // the swarm's mean speed
#define SW_S_NEAR    11               // creatures within 80 in of him
#define SW_S_CLOSE   12               // fast creatures within 16 in of the listener (flybys)
#define SW_S_CLOSEX  13               // 3: their mean offset from the listener (world axes, inches)
#define SW_NSTATS    16

// ---------------------------------------------------------------- arrays
#define SW_AG   (SW_BASE + SW_HEADER)             // creatures: 8 words (pos.xyz, phase, vel.xyz, packed energy & hue)
#define SW_SO   (SW_AG + SW_MAX * 8)              // the same, sorted by grid cell (the neighbour search reads these)
#define SW_KEY  (SW_SO + SW_MAX * 8)              // per creature: cell << 17 | rank in the cell
#define SW_CNT  (SW_KEY + SW_MAX)                 // creatures per cell
#define SW_STA  (SW_CNT + SW_G3)                  // first sorted slot per cell
#define SW_WALL (SW_STA + SW_G3)                  // 6 faces x 32 x 32: light the swarm casts on the walls
#define SW_SPL  (SW_WALL + 6 * SW_WALLN * SW_WALLN) // splats: intensity, intensity x hue (fixed 1/1024), nearest depth
#define SW_BLA  (SW_SPL + 3 * SW_SPLAT_MAX)       // bloom ping (intensity, intensity x hue as floats)
#define SW_BLB  (SW_BLA + 2 * SW_BLOOM_MAX)       // bloom pong
#define SW_WORDS (SW_BLB + 2 * SW_BLOOM_MAX - SW_BASE)

#define swH(k) (SW_BASE + (k))
float swHF(int k)            { return uintBitsToFloat(sg_state[swH(k)]); }
void  swSetHF(int k, float v){ sg_state[swH(k)] = floatBitsToUint(v); }
vec3  swHV(int k)            { return vec3(swHF(k), swHF(k + 1), swHF(k + 2)); }
void  swSetHV(int k, vec3 v) { swSetHF(k, v.x); swSetHF(k + 1, v.y); swSetHF(k + 2, v.z); }

bool swFits()  { return sg_state.length() >= SW_BASE + SW_WORDS; }
bool swReady() { return swFits() && sg_state[swH(SW_H_INIT)] == 1u; }
bool swRun()   { return swReady() && swHF(SW_H_AWAKE) > 0.5; }
vec3 swCenter(){ return swHV(SW_H_CENTER); }

float swStat(int k) { return swReady() ? swHF(SW_PUB + k) : 0.0; }
float swWatchFlash();

// the creatures' glow: deep teal when sparse and slow, cyan, the room's lime when they stream, gold when they settle,
// white when scared, red when they come for him
vec3 swPalette(float h)
{
	h = clamp(h, 0.0, 1.0);
	vec3 c0 = vec3(0.02, 0.22, 0.60), c1 = vec3(0.04, 0.80, 0.85), c2 = vec3(0.50, 1.00, 0.28);
	vec3 c3 = vec3(1.00, 0.70, 0.22), c4 = vec3(1.00, 0.94, 0.82), c5 = vec3(1.00, 0.16, 0.10);
	if (h < 0.25) return mix(c0, c1, h / 0.25);
	if (h < 0.45) return mix(c1, c2, (h - 0.25) / 0.20);
	if (h < 0.62) return mix(c2, c3, (h - 0.45) / 0.17);
	if (h < 0.76) return mix(c3, c4, (h - 0.62) / 0.14);
	return mix(c4, c5, (h - 0.76) / 0.24);
}

// ---------------------------------------------------------------- the screen (Swarm.gs's [Draw] pass)

// splat texel i: (intensity, intensity x hue, nearest depth)
vec3 swSplatTexel(int i)
{
	uint d = sg_state[SW_SPL + 2 * SW_SPLAT_MAX + i];
	return vec3(float(sg_state[SW_SPL + i]), float(sg_state[SW_SPL + SW_SPLAT_MAX + i]), d == 0xFFFFFFFFu ? 1e30 : uintBitsToFloat(d)) * vec3(1.0 / 1024.0, 1.0 / 1024.0, 1.0);
}
vec2 swBloomTexel(int i) { return vec2(uintBitsToFloat(sg_state[SW_BLA + i]), uintBitsToFloat(sg_state[SW_BLA + SW_BLOOM_MAX + i])); }

// the light the swarm casts on a wall point (world); 0 off the walls
float swWallLight(vec3 world)
{
	vec3 l = world - swCenter(), al = abs(l);
	float m = max(max(al.x, al.y), al.z);
	if (m > SW_HALF + 3.0 || m < SW_HALF - 4.0) return 0.0;
	int a = al.x >= al.y && al.x >= al.z ? 0 : (al.y >= al.z ? 1 : 2);
	int f = a * 2 + (l[a] > 0.0 ? 1 : 0);
	vec2 q = a == 0 ? l.yz : (a == 1 ? l.xz : l.xy);
	vec2 g = (q + SW_HALF) / SW_CELL - 0.5;
	ivec2 c = ivec2(floor(g));
	vec2 fr = g - vec2(c);
	float s[4];
	for (int k = 0; k < 4; k++) {
		ivec2 cc = clamp(c + ivec2(k & 1, k >> 1), ivec2(0), ivec2(SW_WALLN - 1));
		s[k] = uintBitsToFloat(sg_state[SW_WALL + f * SW_WALLN * SW_WALLN + cc.y * SW_WALLN + cc.x]);
	}
	return mix(mix(s[0], s[1], fr.x), mix(s[2], s[3], fr.x), fr.y);
}

// what the swarm adds to a screen pixel (HDR, linear): the creatures (depth tested against the scene), their bloom,
// and their light on the walls. depth = the scene's distance along the pixel's ray (inches).
vec3 swComposite(vec2 uv, float depth, vec3 world, float exposure)
{
	if (!swReady()) return vec3(0.0);
	int W = int(sg_state[swH(SW_H_SPLATW)]), H = int(sg_state[swH(SW_H_SPLATH)]);
	vec3 col = vec3(0.0);
	if (W > 0 && H > 0) {
		vec2 g = uv * vec2(W, H) - 0.5;
		ivec2 c = ivec2(floor(g));
		vec2 f = g - vec2(c);
		vec2 acc = vec2(0.0);
		for (int k = 0; k < 4; k++) {
			ivec2 cc = clamp(c + ivec2(k & 1, k >> 1), ivec2(0), ivec2(W - 1, H - 1));
			vec3 s = swSplatTexel(cc.y * W + cc.x);
			float w = ((k & 1) == 1 ? f.x : 1.0 - f.x) * ((k >> 1) == 1 ? f.y : 1.0 - f.y);
			float vis = s.z < depth + 3.0 ? 1.0 : 0.0;       // in front of the scene (creatures never hide behind each other: they glow)
			acc += s.xy * w * vis;
		}
		if (acc.x > 1e-4) col += swPalette(acc.y / acc.x) * (acc.x / (1.0 + 0.35 * acc.x)) * 0.9;     // a soft knee: a crowd glows, never floods
		int BW = int(sg_state[swH(SW_H_BLOOMW)]), BH = int(sg_state[swH(SW_H_BLOOMH)]);
		if (BW > 0 && BH > 0) {
			vec2 bg = uv * vec2(BW, BH) - 0.5;
			ivec2 bc = ivec2(floor(bg));
			vec2 bf = bg - vec2(bc);
			vec2 b = vec2(0.0);
			for (int k = 0; k < 4; k++) {
				ivec2 cc = clamp(bc + ivec2(k & 1, k >> 1), ivec2(0), ivec2(BW - 1, BH - 1));
				float w = ((k & 1) == 1 ? bf.x : 1.0 - bf.x) * ((k >> 1) == 1 ? bf.y : 1.0 - bf.y);
				b += swBloomTexel(cc.y * BW + cc.x) * w;
			}
			if (b.x > 1e-5) col += swPalette(b.y / b.x) * (b.x / (1.0 + 1.0 * b.x)) * 0.6;
		}
	}
	float wl = swWallLight(world);
	if (wl > 0.0) col += swPalette(swStat(SW_S_HUE)) * (wl / (1.0 + 2.0 * wl)) * (1.0 - 0.5 * swHF(SW_H_DIM) + 2.5 * swWatchFlash());   // their shared flash lights the walls
	return col * exposure;
}

// ---------------------------------------------------------------- controls (Swarm.gs OnShowTick, before the passes)
void swControl(vec3 centre, float clock, float wake, float light)
{
	if (!swFits()) return;
	swSetHF(SW_H_AWAKE, 1.0);
	swSetHV(SW_H_CENTER, centre);
	swSetHF(SW_H_TIME, clock);
	swSetHF(SW_H_WAKE, wake);
	swSetHF(SW_H_LIGHT, light);
}
void swVisitor(vec3 feet, vec3 eye, vec3 vel, bool present)
{
	if (!swFits()) return;
	vec3 c = swCenter();
	swSetHV(SW_H_FEET, feet - c);
	swSetHV(SW_H_EYE, eye - c);
	swSetHV(SW_H_PVEL, vel);
	swSetHF(SW_H_PRESENT, present ? 1.0 : 0.0);
}
void swMood(float gather, float attack, float sync, float warmth)
{
	if (!swFits()) return;
	swSetHF(SW_H_GATHER, gather); swSetHF(SW_H_ATTACK, attack); swSetHF(SW_H_SYNC, sync); swSetHF(SW_H_WARMTH, warmth);
}
void swPulse(vec3 world, float strength)
{
	if (!swFits()) return;
	swSetHV(SW_H_PULSE, world - swCenter());
	swSetHF(SW_H_PULSE + 3, strength);
}
void swListener(vec3 world, vec3 right)
{
	if (!swFits()) return;
	swSetHV(SW_H_LISTEN, world - swCenter());
	swSetHV(SW_H_RIGHT, right);
}
// the puzzle's mood cycle (Swarm.gs OnShowTick)
void swMoodCycle(float mood, float clockStart, float watch, float dim, float plate)
{
	if (!swFits()) return;
	swSetHF(SW_H_PLATE, plate);
	swSetHF(SW_H_MOOD, mood); swSetHF(SW_H_MOODT, clockStart); swSetHF(SW_H_WATCH, watch); swSetHF(SW_H_DIM, dim);
}
// 0..1: the watching swarm's shared flash, on the 2 Hz clock (0 unless they watch)
float swWatchFlash()
{
	if (!swReady()) return 0.0;
	return swHF(SW_H_WATCH) * pow(0.5 + 0.5 * cos(6.2831853 * 2.0 * (swHF(SW_H_TIME) - swHF(SW_H_MOODT))), 10.0);
}

// the room fell asleep: every pass returns at once from now on; wake respawns the swarm (sw_begin)
void swSleep() { if (swFits()) swSetHF(SW_H_AWAKE, 0.0); }
void swReset() { if (swFits()) sg_state[swH(SW_H_INIT)] = 0u; }

#endif
