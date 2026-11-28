// flood_water.glsl — The Flood's water: one block of sg_state words that every part of the room reads in place.
//
//   writes                                   reads (the same words, the same frame, no copies)
//   ---------------------------------------  ------------------------------------------------------------------
//   Flood.gs OnFixedUpdate: the controls     fw_*.glsl compute passes: the shallow water solver, bodies, spray
//   fw_*.glsl passes: the water itself       Flood.gs OnPhysicsStep: buoyancy and drag inside the physics solver
//                                            Flood.gs [Draw] screen pass: the water surface, the torrent, caustics
//                                            Flood.gs OnAudio: splashes, the slosh rumble, the torrent's roar
//
// Shared code, not a component (no fields, no lifecycle functions): the compute passes #include it, Flood.gs reaches it
// through [GlslBuiltins] Fw. Units and axes are s&box's (inches, Z up), relative to the room's centre; the grid covers
// the room's floor, FW_N x FW_N columns FW_CELL inches wide; depth is measured up from the floor (FW_FLOOR).
#ifndef FLOOD_WATER_GLSL
#define FLOOD_WATER_GLSL 1

#ifndef FW_BASE
#define FW_BASE 0                    // first sg_state word of the Flood's block (the project's sg_state layout)
#endif
// The web tier (define FW_WEB): a quarter of the columns (6 in each), a quarter of the drops, two substeps.
#ifdef FW_WEB
#define FW_N      64
#define FW_P      8192
#define FW_SUBSTEPS 2.0
#else
#define FW_N      128                // columns per side
#define FW_P      32768              // spray drops
#define FW_SUBSTEPS 4.0              // solver substeps per tick (fw_flux1-4 / fw_depth1-4; the web runs 1-2)
#endif
#define FW_NN     (FW_N * FW_N)
#define FW_HALF   192.0              // the room's inner half size (Cube.Half)
#define FW_CELL   (2.0 * FW_HALF / float(FW_N))
#define FW_FLOOR  (-FW_HALF)
#define FW_BODIES 256                // bodies in or near the room per tick (the member list)

// ---------------------------------------------------------------- header words (FW_BASE + ...)
#define FW_H_INIT      0             // 1 once the grids are cleared
#define FW_H_CENTER    1             // 3: the room's centre (world, s&box)       [Flood.gs]
#define FW_H_POUR      4             // inflow at the ceiling hatch (cubic inches per second)  [Flood.gs]
#define FW_H_DRAIN     5             // floor hatch opening 0..1                   [Flood.gs]
#define FW_H_TIME      6             // room clock (s)                             [Flood.gs]
#define FW_H_GRAVITY   7             // in/s^2                                     [Flood.gs]
#define FW_H_HATCH     8             // ceiling hatch opening 0..1 (the torrent's width)  [Flood.gs]
#define FW_H_MAXS_ACC  9             // max surface height this tick (float bits, atomicMax)
#define FW_H_MAXS      10            // last tick's max surface height above the floor (render bound)
#define FW_H_KE_ACC    11            // kinetic energy this tick (fixed point, atomicAdd)
#define FW_H_KE        12            // last tick's kinetic energy of the water (arbitrary units)
#define FW_H_VOL_ACC   13            // volume this tick (fixed point)
#define FW_H_VOL       14            // last tick's water volume (cubic inches)
#define FW_H_LEVEL     15            // mean depth (in)
#define FW_H_NBODY     16            // bodies listed this tick
#define FW_H_PCURSOR   17            // spray ring cursor (atomicAdd)
#define FW_H_SPLASHN   18            // splash events written (ring of 8)
#define FW_H_FOAM_ACC  19            // foam total this tick (fixed point)
#define FW_H_FOAM      20            // last tick's foam total (bubbling)
#define FW_H_TICK      21            // the sim's tick counter (foam ping-pong)
#define FW_H_STREAM    22            // torrent: the falling column's top speed (in/s) [Flood.gs]
#define FW_H_IMPACT    23            // torrent: depth-weighted impact energy this tick (roar)
#define FW_H_SPRAY_ACC 24            // spray particles alive (counted by the particle pass)
#define FW_H_SPRAY     25
#define FW_H_SPLATW    26            // the spray splat buffer's size this frame (fw_splat_clear)
#define FW_H_SPLATH    27
#define FW_H_SPLATS    28            // its pixels per buffer texel
#define FW_H_AWAKE     29            // 1 while the room is awake: every pass returns at once otherwise  [Flood.gs]
#define FW_H_JET       30            // 2: the torrent's sideways speed out of the hatch (in/s, room xy)  [Flood.gs]
#define FW_H_POCKET    32            // 4: the air pocket: centre xy (room), half size, the water's ceiling there (in over the floor)
#define FW_H_KEEP0     29            // header words 29..35 are controls: a reset (fw_begin) keeps them
#define FW_H_KEEP1     35
#define FW_H_SPLASH    96            // 8 x 4: (time, energy, x, y) of the latest splashes (OnAudio plays them)
#define FW_HEADER      256

// ---------------------------------------------------------------- arrays (FW_BASE + FW_HEADER + ...)
#define FW_A_DEPTH   0               // water depth per column (in)
#define FW_A_OCC     1               // how much of the column bodies fill below the surface (in): the bodies' push
#define FW_A_FLUX    2               // 4 per column: outflow L R B T (cubic inches per second), FW_NN * 4
#define FW_A_VEL     6               // 2 per column: depth-averaged velocity (in/s), FW_NN * 2
#define FW_A_FOAM    8               // 2 ping-pong foam fields
#define FW_A_REND    10              // 4 per column: surface height, dS/dx, dS/dy, foam   (the renderer's view)
#define FW_A_CAUST   14              // caustic light on the floor below the column (1 = none)
#define FW_A_FLUXT   15              // 4 per column: the substep's actual outflow (the pipes plus a little diffusion)
#define FW_A_BSUB    19              // per body slot: its submerged fraction last tick (splash detection), 4096 words
#define FW_A_LIST    20              // the room's member list: [0, FW_BODIES) body slots, then the water line round each
#define FW_A_END     21
#define FW_PARTS     (FW_BASE + FW_HEADER + FW_A_END * FW_NN)   // spray: FW_P x 8 words (pos.xyz, life, vel.xyz, size)
#define FW_SPLAT_MAX (960 * 544)     // spray splats, screen space (at most 960 x 544 texels): nearest drop distance, cover
#define FW_SPLAT     (FW_PARTS + FW_P * 8)
#define FW_WORDS     (FW_HEADER + FW_A_END * FW_NN + FW_P * 8 + 2 * FW_SPLAT_MAX)

#define fwH(k)          (FW_BASE + (k))
#define fwA(a, i)       (FW_BASE + FW_HEADER + (a) * FW_NN + (i))
#define fwAN(a, i, n, c) (FW_BASE + FW_HEADER + (a) * FW_NN + (i) * (n) + (c))

float fwHF(int k)          { return uintBitsToFloat(sg_state[fwH(k)]); }
void  fwSetHF(int k, float v) { sg_state[fwH(k)] = floatBitsToUint(v); }
float fwAF(int a, int i)   { return uintBitsToFloat(sg_state[fwA(a, i)]); }
void  fwSetAF(int a, int i, float v) { sg_state[fwA(a, i)] = floatBitsToUint(v); }

vec3 fwCenter() { return vec3(fwHF(FW_H_CENTER), fwHF(FW_H_CENTER + 1), fwHF(FW_H_CENTER + 2)); }
bool fwReady()  { return sg_state.length() >= FW_BASE + FW_WORDS && sg_state[fwH(FW_H_INIT)] == 1u; }
// the passes run only while the block is initialised and the room awake
bool fwRun()    { return fwReady() && uintBitsToFloat(sg_state[fwH(FW_H_AWAKE)]) > 0.5; }

// grid index of a room-local point (clamped), and its continuous cell coordinates (cell centres at integers)
ivec2 fwCellOf(vec2 l)   { return clamp(ivec2(floor((l + FW_HALF) / FW_CELL)), ivec2(0), ivec2(FW_N - 1)); }
vec2  fwGridOf(vec2 l)   { return (l + FW_HALF) / FW_CELL - 0.5; }
vec2  fwCellCentre(ivec2 c) { return (vec2(c) + 0.5) * FW_CELL - FW_HALF; }
int   fwIdx(ivec2 c)     { return c.y * FW_N + c.x; }

// the renderer's view of a column: (surface height above the floor, dS/dx, dS/dy, foam)
vec4 fwRend(ivec2 c)
{
	c = clamp(c, ivec2(0), ivec2(FW_N - 1));
	int i = fwAN(FW_A_REND, fwIdx(c), 4, 0);
	return vec4(uintBitsToFloat(sg_state[i]), uintBitsToFloat(sg_state[i + 1]), uintBitsToFloat(sg_state[i + 2]), uintBitsToFloat(sg_state[i + 3]));
}

// bilinear (surface, slope x, slope y, foam) at a room-local xy
vec4 fwSample(vec2 l)
{
	vec2 g = fwGridOf(l);
	ivec2 c = ivec2(floor(g));
	vec2 f = g - vec2(c);
	vec4 a = fwRend(c), b = fwRend(c + ivec2(1, 0)), d = fwRend(c + ivec2(0, 1)), e = fwRend(c + ivec2(1, 1));
	return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
}

// the water's surface height (room-local z) at a room-local xy; FW_FLOOR where it is dry
float fwSurfaceZ(vec2 l) { return FW_FLOOR + fwSample(l).x; }

vec2 fwVel(ivec2 c)
{
	c = clamp(c, ivec2(0), ivec2(FW_N - 1));
	int i = fwAN(FW_A_VEL, fwIdx(c), 2, 0);
	return vec2(uintBitsToFloat(sg_state[i]), uintBitsToFloat(sg_state[i + 1]));
}

// bilinear, so what follows the flow (foam streaks, ripples, floating bodies) has no seams at column edges
vec2 fwVelocity(vec2 l)
{
	vec2 g = fwGridOf(l);
	ivec2 c = ivec2(floor(g));
	vec2 f = g - vec2(c);
	return mix(mix(fwVel(c), fwVel(c + ivec2(1, 0)), f.x), mix(fwVel(c + ivec2(0, 1)), fwVel(c + ivec2(1, 1)), f.x), f.y);
}

float fwCaustic(vec2 l)
{
	vec2 g = fwGridOf(l);
	ivec2 c = ivec2(floor(g));
	vec2 f = g - vec2(c);
	ivec2 m = ivec2(FW_N - 1);
	float a = fwAF(FW_A_CAUST, fwIdx(clamp(c, ivec2(0), m))), b = fwAF(FW_A_CAUST, fwIdx(clamp(c + ivec2(1, 0), ivec2(0), m)));
	float d = fwAF(FW_A_CAUST, fwIdx(clamp(c + ivec2(0, 1), ivec2(0), m))), e = fwAF(FW_A_CAUST, fwIdx(clamp(c + ivec2(1, 1), ivec2(0), m)));
	return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
}

// ---------------------------------------------------------------- the member list (fw_bodies builds it every tick, one thread
// per body slot, before the physics step; fw_occ and Flood.OnPhysicsStep walk only these bodies)
#define fwListBody(k)  sg_state[fwA(FW_A_LIST, (k))]
#define fwListLine(k)  uintBitsToFloat(sg_state[fwA(FW_A_LIST, FW_BODIES + (k))])
int fwBodyCount() { return fwReady() ? min(int(sg_state[fwH(FW_H_NBODY)]), FW_BODIES) : 0; }
int fwBodyAt(int k) { return int(fwListBody(k)); }

// ---------------------------------------------------------------- world-space helpers (what Flood.gs calls)

/// The water's surface height (world z) below/above a world point; -1e9 outside the room or before the first tick.
float fwWorldSurface(vec3 p)
{
	if (!fwReady()) return -1e9;
	vec3 l = p - fwCenter();
	if (abs(l.x) > FW_HALF || abs(l.y) > FW_HALF) return -1e9;
	return fwCenter().z + fwSurfaceZ(l.xy);
}

vec3 fwWorldVelocity(vec3 p)
{
	if (!fwReady()) return vec3(0.0);
	vec3 l = p - fwCenter();
	if (abs(l.x) > FW_HALF || abs(l.y) > FW_HALF) return vec3(0.0);
	return vec3(fwVelocity(l.xy), 0.0);
}

float fwStat(int k) { return fwReady() ? fwHF(k) : 0.0; }

// splash events written so far (the ring keeps the newest 8)
int fwSplashCount() { return fwReady() ? int(sg_state[fwH(FW_H_SPLASHN)]) : 0; }

// splash event k (0 = newest .. 7): (time, energy, world x, world y)
vec4 fwSplash(int k)
{
	if (!fwReady()) return vec4(-100.0, 0.0, 0.0, 0.0);
	int n = int(sg_state[fwH(FW_H_SPLASHN)]);
	int j = ((n - 1 - k) % 8 + 8) % 8;
	if (k >= n) return vec4(-100.0, 0.0, 0.0, 0.0);
	int w = fwH(FW_H_SPLASH + j * 4);
	return vec4(uintBitsToFloat(sg_state[w]), uintBitsToFloat(sg_state[w + 1]), uintBitsToFloat(sg_state[w + 2]), uintBitsToFloat(sg_state[w + 3]));
}

// spray particle k: (world position, life 0..1), (velocity, radius)
vec4 fwParticleA(int k) { int w = FW_PARTS + k * 8; return vec4(uintBitsToFloat(sg_state[w]), uintBitsToFloat(sg_state[w + 1]), uintBitsToFloat(sg_state[w + 2]), uintBitsToFloat(sg_state[w + 3])); }
vec4 fwParticleB(int k) { int w = FW_PARTS + k * 8 + 4; return vec4(uintBitsToFloat(sg_state[w]), uintBitsToFloat(sg_state[w + 1]), uintBitsToFloat(sg_state[w + 2]), uintBitsToFloat(sg_state[w + 3])); }


// ---------------------------------------------------------------- the torrent (the column falling from the ceiling hatch)
// Q = FW_H_POUR cubic inches a second leave the hatch at FW_H_STREAM in/s and fall freely, so the column necks: its
// cross-section is Q / v(z). The solver pours it in where it lands, the renderer draws it, the spray leaves its foot.
float fwTorrentSpeed(float z)   { float v0 = max(fwHF(FW_H_STREAM), 1.0); float g = fwHF(FW_H_GRAVITY); return sqrt(v0 * v0 + 2.0 * max(g, 1.0) * max(FW_HALF - z, 0.0)); }
// how long the water takes to fall from the hatch to z, and where the column is at z: it leaves the hatch with a
// sideways speed (FW_H_JET) and arcs towards the exit wall, its foot at most 150 in off the room's axis
float fwTorrentFall(float z)
{
	float v0 = max(fwHF(FW_H_STREAM), 1.0), g = max(fwHF(FW_H_GRAVITY), 1.0);
	return (sqrt(v0 * v0 + 2.0 * g * max(FW_HALF - z, 0.0)) - v0) / g;
}
vec2 fwTorrentAxis(float z)
{
	vec2 o = vec2(fwHF(FW_H_JET), fwHF(FW_H_JET + 1)) * fwTorrentFall(z);
	float L = length(o);
	return L > 150.0 ? o * (150.0 / L) : o;
}
// where the column meets the water: (room xy, surface z)
vec3 fwTorrentFoot()
{
	vec2 a = fwTorrentAxis(FW_FLOOR + fwRend(fwCellOf(vec2(0.0))).x);
	float s = FW_FLOOR + fwRend(fwCellOf(a)).x;
	return vec3(fwTorrentAxis(s), s);
}
float fwTorrentRadius(float z)
{
	float q = fwHF(FW_H_POUR);
	if (q <= 0.0) return 0.0;
	return min(sqrt(q / fwTorrentSpeed(z) / 3.14159265), 48.0 * max(fwHF(FW_H_HATCH), 0.0));
}

// spray splats at a screen uv: (distance to the nearest drop in inches or 1e30, drops covering the texel, texel size)
vec4 fwSplatAt(vec2 uv)
{
	if (!fwReady()) return vec4(1e30, 0.0, 0.0, 0.0);
	int w = int(sg_state[fwH(FW_H_SPLATW)]), h = int(sg_state[fwH(FW_H_SPLATH)]);
	if (w <= 0 || h <= 0) return vec4(1e30, 0.0, 0.0, 0.0);
	ivec2 p = clamp(ivec2(uv * vec2(w, h)), ivec2(0), ivec2(w - 1, h - 1));
	int i = p.y * w + p.x;
	uint d = sg_state[FW_SPLAT + i];
	return vec4(d == 0xFFFFFFFFu ? 1e30 : uintBitsToFloat(d), float(sg_state[FW_SPLAT + FW_SPLAT_MAX + i]) / 16.0, 1.0 / float(w), 1.0 / float(h));
}

// spray splats filtered: the 2x2 texels round uv, the nearest drop distance among them and their drop cover blended
// bilinearly, so a drop's edge is a smooth ramp at full resolution instead of a half-resolution block.
// (distance or 1e30, cover, texel size)
vec4 fwSplatSoft(vec2 uv)
{
	if (!fwReady()) return vec4(1e30, 0.0, 0.0, 0.0);
	int w = int(sg_state[fwH(FW_H_SPLATW)]), h = int(sg_state[fwH(FW_H_SPLATH)]);
	if (w <= 0 || h <= 0) return vec4(1e30, 0.0, 0.0, 0.0);
	vec2 g = uv * vec2(w, h) - 0.5;
	ivec2 c = ivec2(floor(g));
	vec2 f = g - vec2(c);
	ivec2 m = ivec2(w - 1, h - 1);
	int i00 = clamp(c, ivec2(0), m).y * w + clamp(c, ivec2(0), m).x;
	int i10 = clamp(c + ivec2(1, 0), ivec2(0), m).y * w + clamp(c + ivec2(1, 0), ivec2(0), m).x;
	int i01 = clamp(c + ivec2(0, 1), ivec2(0), m).y * w + clamp(c + ivec2(0, 1), ivec2(0), m).x;
	int i11 = clamp(c + ivec2(1, 1), ivec2(0), m).y * w + clamp(c + ivec2(1, 1), ivec2(0), m).x;
	uvec4 d = uvec4(sg_state[FW_SPLAT + i00], sg_state[FW_SPLAT + i10], sg_state[FW_SPLAT + i01], sg_state[FW_SPLAT + i11]);
	uint near = min(min(d.x, d.y), min(d.z, d.w));
	if (near == 0xFFFFFFFFu) return vec4(1e30, 0.0, 1.0 / float(w), 1.0 / float(h));   // most pixels: no drop near
	vec4 n = vec4(float(sg_state[FW_SPLAT + FW_SPLAT_MAX + i00]), float(sg_state[FW_SPLAT + FW_SPLAT_MAX + i10]),
	              float(sg_state[FW_SPLAT + FW_SPLAT_MAX + i01]), float(sg_state[FW_SPLAT + FW_SPLAT_MAX + i11])) / 16.0;
	// a texel holding a drop much farther than the nearest one doesn't cover this nearer drop's edge
	float nd = uintBitsToFloat(near);
	vec4 dd = vec4(d.x == 0xFFFFFFFFu ? 1e30 : uintBitsToFloat(d.x), d.y == 0xFFFFFFFFu ? 1e30 : uintBitsToFloat(d.y),
	               d.z == 0xFFFFFFFFu ? 1e30 : uintBitsToFloat(d.z), d.w == 0xFFFFFFFFu ? 1e30 : uintBitsToFloat(d.w));
	n *= 1.0 - smoothstep(vec4(nd + 24.0), vec4(nd + 60.0), dd);
	float cover = mix(mix(n.x, n.y, f.x), mix(n.z, n.w, f.x), f.y);
	return vec4(nd, cover, 1.0 / float(w), 1.0 / float(h));
}

// controls (Flood.gs OnFixedUpdate, one instance): written before the tick's passes run
void fwControl(vec3 centre, float pour, float drain, float clock, float gravity, float hatch, float stream)
{
	if (sg_state.length() < FW_BASE + FW_WORDS) return;
	fwSetHF(FW_H_AWAKE, 1.0);
	fwSetHF(FW_H_CENTER, centre.x); fwSetHF(FW_H_CENTER + 1, centre.y); fwSetHF(FW_H_CENTER + 2, centre.z);
	fwSetHF(FW_H_POUR, pour);
	fwSetHF(FW_H_DRAIN, drain);
	fwSetHF(FW_H_TIME, clock);
	fwSetHF(FW_H_GRAVITY, gravity);
	fwSetHF(FW_H_HATCH, hatch);
	fwSetHF(FW_H_STREAM, stream);
}

// the room fell asleep: the passes stop (and cost a dispatch each); wake clears the water (fw_begin)
// the puzzle's controls (Flood.gs, every tick): the jet, and the air pocket (centre, half size, the water's ceiling)
void fwControlPuzzle(vec2 jet, vec2 pocket, float pocketHalf, float pocketCap)
{
	if (sg_state.length() < FW_BASE + FW_WORDS) return;
	fwSetHF(FW_H_JET, jet.x); fwSetHF(FW_H_JET + 1, jet.y);
	fwSetHF(FW_H_POCKET, pocket.x); fwSetHF(FW_H_POCKET + 1, pocket.y);
	fwSetHF(FW_H_POCKET + 2, pocketHalf); fwSetHF(FW_H_POCKET + 3, pocketCap);
}
// a room-local xy is inside the air pocket
bool fwInPocket(vec2 l)
{
	float h = fwHF(FW_H_POCKET + 2);
	return h > 0.0 && all(lessThan(abs(l - vec2(fwHF(FW_H_POCKET), fwHF(FW_H_POCKET + 1))), vec2(h)));
}

void fwSleep() { if (sg_state.length() >= FW_BASE + FW_WORDS) { fwSetHF(FW_H_AWAKE, 0.0); fwSetHF(FW_H_POUR, 0.0); } }
void fwReset() { if (sg_state.length() >= FW_BASE + FW_WORDS) sg_state[fwH(FW_H_INIT)] = 0u; }

#endif
