# src/particles — GPU particles

Particle systems that live, spawn, simulate, collide, sort, light and draw entirely on the GPU. The CPU builds the
emitter table when the scene changes and records dispatches; it never reads anything back.

| File | What |
|---|---|
| `particles.c` | The `particles` sg_module (order 22): the built-in ParticleEmitter component, emitter table, pool, scene render hooks, sprite array, `sg_particles_schema_json`, `sg_game_particle_stats` |
| `particles.h` | Module API (`sg_particles_is_builtin_type`, binding 26) |
| `particles_shaders.gen.h` | SPIR-V of `shaders/particles/*` (generated, committed) |
| `gen_shaders.mjs` | Regenerates it: `node src/particles/gen_shaders.mjs [--spv-dir dir]` (after editing a particle shader) |
| `shaders/particles/sgpu_particles.glsl` | **Gameplay include** (binding 26 of every scene pass): emit, burst, overrides |
| `shaders/particles/pt_*.comp/.vert/.frag` | The kernels and the draw program (`pt_common.glsl`: layouts, `pt_frame.glsl`: lighting) |
| `tests/components/particles/` | Test project + `particles_test.h` (run by `node tests/components/run.mjs`) |
| `examples/particles/` | The demo: fountain, curl-noise smoke, embers, GPU# sparks on physics hits |

## Emitters: the built-in ParticleEmitter component

An emitter is an entry of an entity's `"components"` array, like a GPU component, values in s&box space (inches,
degrees, Z up, linear colours). Scene files, the editor's live entities (`sg_game_set_entity_components`) and the
exporter all use it; the editor maps s&box's ParticleEffect / ParticleEmitter / ParticleSpriteRenderer onto it
(done by the s&box editor addon, which is not in this repository). The components module doesn't warn about the type. An entity may carry
several; they follow the entity's scene instance (position and rotation, read on the GPU every frame, so gameplay and
physics move them).

```jsonc
{ "id": 12, "name": "Embers", "position": [3.5, 0.2, 1.5],
  "components": [ { "type": "ParticleEmitter", "Rate": 400, "Lifetime": [1.2, 2.5], "Shape": "Sphere", "Radius": 10,
                    "Speed": [40, 120], "Gravity": [0, 0, 120], "Turbulence": 600, "Size": [1.6, 1.4, 1.0, 0.4],
                    "Sprite": "builtin:spark", "Blend": "Additive", "Brightness": 6, "Lighting": 0 } ] }
```

| Group | Fields (defaults) |
|---|---|
| Emission | `Rate` 50 /s, `Burst` 0 (at the start and every `BurstInterval` s, 0 = once), `Duration` 0 (0 = forever), `Delay` 0, `Loop` true (restart after Duration), `AlongPath` true (rate spawns spread along the emitter's motion) |
| Lifetime | `Lifetime` [1, 2] s; [0, 0] = until killed (OnParticle, `Particles.Clear`) |
| Shape | `Shape` 0 point / 1 sphere / 2 box / 3 cone / 4 ring (or the names), `Radius` 0 in, `BoxSize` [16,16,16] in, `ConeAngle` 15° (half angle of the velocity cone around Direction, any shape), `OnSurface`, `RingThickness` 0..1 |
| Velocity | `Direction` [0,0,1] (local; zero = outwards from the shape), `LocalSpace` true, `Speed` [50,100] in/s, `VelocityRandom` 0, `InheritVelocity` 0..1 |
| Forces | `Gravity` [0,0,0] in/s² (world), `Drag` 0 /s, `Turbulence` 0 in/s² (curl noise), `TurbulenceSize` 64 in, `TurbulenceSpeed` 1 |
| Size | `Size` diameters (in) at `SizeTimes` (4 keys over the life), `SizeRandom` 0..1; or `"SizeCurve": [[t, v], ...]` |
| Color | `Color0..3` at `ColorTimes` (linear rgba, alpha = opacity; default fades out), `ColorRandom` (multiplies by a random mix of white and it), `Brightness` (HDR); or `"Gradient": [[t, r, g, b, a], ...]` |
| Rotation | `StartRotation` [0,360]°, `Spin` [0,0] °/s |
| Render | `Sprite` (png/jpg/tga; `builtin:soft`, `builtin:smoke`, `builtin:spark`), `Sheet` [cols, rows], `Frames`, `FrameRate` (0 = over the life), `RandomFrame`, `Blend` 0 alpha / 1 additive, `Orientation` 0 camera facing / 1 along the velocity / 2 flat, `Stretch` (s of motion), `Lighting` 0..1, `Shadows` 0..1, `Softness` 8 in |
| Collision | `CollidePlane` + `PlaneHeight` (world Z), `CollidePhysics` (the physics world's spheres, capsules, boxes), `CollideDepth` (what the camera saw last frame), `Bounce` 0.4, `Friction` 0.2, `CollisionRadius` 1 in, `DieOnCollision`, `CollisionEmitter` (an entity whose emitter bursts at hits) + `CollisionBurst` 4, `CollisionMinSpeed` 50 in/s, `CollisionChance` 1, `DepthThickness` 24 in |
| Behaviour | `Neighbours` 0 in (the flock grid radius for `Particles.Flock` in OnParticle), `Reserve` 0 (pool room for bursts from code) |

`"enabled": false` stops an emitter. `sg_particles_schema_json` returns the schema (the components' format: fields,
groups, ranges, descriptions) for inspectors; the editor's Add Component lists it next to the project's GPU
components. Sprites resolve against the project folder and the assets root and are resampled into one 512² RGBA8 sRGB
array (16 layers, three procedural built-ins).

## Gameplay (sgpu_particles.glsl, GPU# `Particles`)

Every pass of a scene project (GPU components included) sees binding 26 = `SgParticleQueue`: a header, an entity →
emitters map, 16 words of state per emitter, and a ring of spawn requests appended with one atomic each. The next
scene render spawns them (OnFixedUpdate, OnCollisionStart and OnUpdate requests show in the same frame). Internal-space
and `*Sbox` variants:

| GLSL | GPU# | |
|---|---|---|
| `sgParticlesEmitSbox(pos, vel, color, size, life)` | `Particles.Emit( pos, vel, color, size, life )` | one particle of the default style (soft dot, alpha, fading out) |
| `sgParticlesEmitFromSbox(entity, pos, vel)` | `Particles.Emit( emitter, pos, vel )`, `emitter.Emit( pos, vel )` | one particle of an emitter's style |
| `sgParticlesBurst(entity, count)` | `Particles.Burst( go, n )`, `emitter.Burst( n )` | from each emitter of the entity, its shape and rules |
| `sgParticlesBurstAtSbox(entity, count, pos, dir)` | `Particles.BurstAt( go, n, pos, dir )`, `emitter.BurstAt( n, pos, dir )` | at a point, the emitter's direction turned to dir (a contact normal) |
| `sgParticlesSetRate/SetEnabled/SetTint(entity, x)` | `emitter.RateScale`, `.Enabled`, `.Tint` | GPU overrides until set again (a scene rebuild resets them) |
| `sgParticleEmitter(entity)`, `sgParticleHasEmitter` | `emitter.IsValid()` | |
| `sgParticleRequest(emitter, count, flags, pos, size, vel, life, color)` | | the general request (`SG_PQ_F_*` say which values replace the emitter's) |

**Per-particle behaviour: OnParticle.** A component type with `void OnParticle(inout SgParticle p)` (GPU# `OnParticle( ref
Particle p )`) gets a compute program (`comp_particle_code`, src/components) that the simulation dispatches after the
spawns and before integration, one thread per pool slot: a live particle whose emitter's GameObject has an enabled
instance of the type runs it with that instance as `this` (fields read-only), then is written back (position, velocity,
lifetime, colour, scale, rotation). The particle buffers reach it through push constants
(`shaders/particles/sgpu_particle_hook.glsl`, compiled with `SG_PARTICLE_HOOK_PROGRAM`; other programs get stubs).
`sgParticleFlock(pos)` (GPU# `Particles.Flock`) reads a per-frame grid of the particles of emitters with a
`Neighbours` radius (`pt_flock`: per cell count, position and velocity sums by atomics; the query weighs the 27 cells
around the point with a smooth kernel): average centre and velocity, count, and a separation push. Emitters with
`Lifetime` 0 keep particles until killed (`sgParticlesClear`). Each emitter also publishes statistics every
simulation (state words 24..30: count, mean speed, nearness to the render camera and its mean speed, centre; summed per
workgroup in shared memory), readable from any program, OnAudio included (`sgParticlesCount/Nearby/SpeedSbox/
NearbySpeedSbox/CentreSbox`, GPU# `emitter.Count`...). Example: `examples/particles/Code/Flock.gs` (100k boids,
wing audio).

Requests beyond the queue (8192 per frame, `project.json` `sgpu.particles.requests`) are dropped and counted
(`sgParticlesDropped()`).

## Per frame (scene render hooks, no CPU work)

The module registers a scene render hook (`sg_scene_add_hook`):

1. **prepare** (the first render of a frame: the game's clock while playing, the wall clock in the editor's edit mode):
   `pt_emit` (one thread per emitter: follow the scene instance, turn rate / bursts into a request), `pt_args`
   (indirect spawn dispatch: requests × chunks of 256), `pt_spawn` (one workgroup per request chunk: one reservation of
   free slots per workgroup from the free stack, initial state from the shape, the request or the emitter), the
   collider grid when an emitter collides with physics (`pt_grid`: clear, count, scan, fill a 16384-cell hashed grid
   of the bodies; bodies spanning more than 4 cells go to a list every particle tests), the components' **OnParticle** programs, `pt_sim` (one thread per slot:
   gravity, drag, curl noise, plane / body / depth collisions with bounce and friction, collision sub-emitter requests,
   deaths pushed back with one atomic per workgroup).
2. **prepare_lit** (every render, after the shadow pass): `pt_bin` (frustum cull; 65536 log-depth bins far → near; the
   rank inside the bin from one atomic), `pt_scan` (bin offsets in three passes, the indirect draw), `pt_scatter`
   (each visible particle's draw record at its sorted place: size / colour over life, flipbook frame, the scene's
   light (sun with a 2×2 shadow lookup, point / spot lights, ambient), fog, the quad's world axes: camera facing with
   rotation, velocity streak, or flat).
3. **post_late** (every render, after every module's post, so after the components' screen passes): one triangle per particle (the quad inscribed: three vertices) blended back to front into
   the HDR target (premultiplied: alpha particles over, additive ones added, one pipeline), depth tested in the
   fragment shader against the render's depth, soft near surfaces; then, for main renders, `pt_depth` keeps the
   camera and a half-res depth copy for the next frame's depth collisions.

Draws come after the translucent meshes and after the components' screen hooks (a water or fog pass would otherwise
paint over sprites, which carry no depth), before tone mapping. Secondary (direct) views don't draw particles; texture views do.

## Budget and cost

Pool: `sgpu.particles.capacity` in project.json, else 1.25 × what the emitters keep alive (+65536 when the code emits),
at least 4096. 64 B per particle + 4 (free stack) + 8 (bin key) + 64 (draw record). Grows (device wait) when emitters
need more. A game without emitters and without code that mentions particles keeps a 64-byte queue whose header says
"off": no pool, no dispatches, nothing recorded. The binding is declared in scene projects only.

RTX A4500, 1920×1080, GPU timestamps averaged over 120 frames (`SGPU_PARTICLES_PROFILE=1` logs them; `SGPU_PARTICLES_SKIP`
= 1 sim / 2 sort / 4 draw for experiments):

| scene | simulate | sort + light | draw | total |
|---|---|---|---|---|
| 100k snow (spread over the view) | 0.08 | 0.11 | 0.05 | 0.23 ms |
| 1M snow (spread over the view) | 0.31 | 0.39 | 0.36 | 1.06 ms |
| 1M fountain (dense: ~40 layers of overdraw) | 0.33 | 0.57 | 1.05 | 1.96 ms |

## Web

Plain Vulkan subset: storage buffers, atomics on buffer words, indirect dispatch and draw, push descriptors. The
kernels translate to WGSL (spvweb + naga) and compile in Chrome (`node tools/web/spvweb-test.mjs` and
`wgsl-check.mjs` on `gen_shaders.mjs --spv-dir`). The request queue is reached by GPU components (buffer addresses,
arena mode), so `SgParticleQueue` is in spvweb's `ARENA_NAMES` and allocated with `SG_BUFFER_USAGE_WEB_ATOMICS`.

## Not done

* Ribbons / trails, mesh particles, lights on particles, particles casting shadows, refraction.
* Particles inside direct views (portals, monitors); orthographic cameras (soft particles and the depth test assume
  perspective).
* Collision with static triangle meshes of the physics world (use `CollidePlane` or `CollideDepth`), hulls and
  compounds.
* Sorting is per depth bin (65536 log bins): particles inside one bin blend in arbitrary order.
* Per-particle simulation in the emitter's local space (particles keep world positions once spawned).
