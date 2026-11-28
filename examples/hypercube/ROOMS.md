# Hypercube rooms: the room interface

Hypercube is nine rooms in a 3 x 3 grid, toured in a snake. Each room is a self-contained GPU showcase:

```
   +Y
   7  8  9        1 The Cell        4 The Rewind      7 The Fractal
   6  5  4        2 The Flood       5 The Shatter     8 The Instrument
   1  2  3  +X    3 The Swarm       6 The Infinite    9 The Singularity
```

A room has two parts, both on the room's GameObject:

| Part | File | What it does |
|---|---|---|
| **The shell** | `Code/Room.gs` (`Room`, one type for all nine) | walls, hatches, the number and name etched on the walls, the signs and floor chevrons to the next room, the arrival transition and title card, the light, the hum, the soft walls (the Cube's membrane), and **whether the room is awake** |
| **The show** | `Code/Rooms/<Name>.gs` (a `RoomShow` subclass) | the showcase itself. Runs only while its room is awake. |

Rooms 2-9 currently hold a teaser. Replace the teaser file with the real show. You only edit your own
`Code/Rooms/<Name>.gs` (plus its assets and its lines in `tools/make-scene.mjs`).

## Awake, asleep, and the hooks

A room is **awake** while a visitor is inside it, or within `Room.Reach` (170 in) of one of its open hatches, from
either side. The door slides open at the same distance. It **sleeps** when no one is near. `Wake` eases from 0 to 1 in
0.4 s and from 1 back to 0 in 1 s. Walking the tour, at most two rooms are awake at once: the one you're in, and the
next or previous one while you stand in the hatch between them.

`RoomShow` (`Code/RoomShow.gs`) mirrors the room's state every tick and calls these hooks. Override the hooks, not
`OnFixedUpdate`/`OnUpdate`:

| Hook | When |
|---|---|
| `OnWake()` | the room woke: set the show up (spawn, reset) |
| `OnSleep()` | the room fell asleep and `Wake` reached 0: park everything. From now on the show must cost nothing |
| `OnEnter()` / `OnExit()` | the first visitor came in, or the last one left |
| `OnShowTick()` | every tick while awake (gameplay; `Time.Delta` = the tick) |
| `OnShowFrame()` | every frame while awake (cameras, views; `Time.Delta` = the frame) |

| Member | |
|---|---|
| `Awake`, `Wake` | gate on `Awake` and fade with `Wake` (0..1) |
| `Occupied`, `AwakeFor`, `OccupiedFor` | a visitor is inside; seconds since the room woke, or since someone came in |
| `Seen` | `[Local]`: this machine's camera is inside the room (0..1). Gate screen effects on it |
| `Room` | the shell: `Room.Number`, `Room.Tint`, `Room.Wake`, `Room.SetClock( s )`, `Room.Push( p, r, 0 )`, `Room.Door( face )`... |
| `Floor`, `Local( p )`, `Inside( p )` | the floor's centre; p in room axes (centre 0, walls at ±`Half` = 192 in); p is inside the walls |
| `Raise( k )`, `EventCount[k]`, `EventAt[k]` | story events (see "Events for the narrator") |
| `Peril` | `[State]`, 0..1: how close the room is to killing a visitor right now. **Set it every tick.** The base zeroes it while the room sleeps. |
| `OpenHatch( face, open )` | open any hatch 0..1 (face 4 is the floor, 5 the ceiling). It is passable above 0.98, and the base shuts it again on sleep. |
| `Duck`, `Warmth`, `Asked` | the narrator's mood, mirrored from the Room every tick (see "Story hooks") |

### Hooks on the visitor (pull hooks: the visitor calls them, read-only)

GPU# doesn't let a show write the visitor, and a `[Message]` lands a tick late, so the visitor asks the show of the
room he is in, every tick. Override these three:

| Override (on your show) | Called | Return |
|---|---|---|
| `public override Vector3 Pull( Vector3 p )` | after gravity, while awake | an acceleration in in/s² (a black hole's pull, a wind). Default: `Vector3.Zero` |
| `public override Vector4 Warp( Vector3 from, Vector3 to )` | right after he moves, before he collides | a portal's rigid map when his eye went from `from` to `to` through it: `p' = Rotation.FromYaw( w ) * p + xyz` (world). He moves `Feet`, `PrevFeet`, `Velocity` and `Body` by it, teleports his body, and finds his room again. Default: `Vector4.Zero` (nothing crossed) |
| `public override Vector3 Solid( Vector3 p, float r )` | in his collision, after the walls (`Room.Push`), both passes | where a sphere at p of radius r has to be to stay out of your solids: corridors, frames, an SDF. Default: `p` |

They run on the visitor's thread (a remote read of your show), so they can't write fields. Keep them cheap.

The water (The Flood): the visitor reads `Flood.BuoyancyFor( feet, height )` (x = upward acceleration, y = water depth
over the feet) and `Flood.FlowAt( p )`. With them he floats, swims (Space swims up), and is dragged by the flow.
`Visitor.Breath` (0..1) fills while his eyes are under water. At 1 he drowns and respawns. Flood turns `Breath` into
its `Peril`.

**The visitor is first person only. He has no body while he lives** (single player at heart; the slots stay). The
citizen model is drawn only when he dies.

**Killing the visitor:** `v.Kill( impulse )` (a `[Message]` on `Visitor`; impulse in kg·in/s, his mass is
`Visitor.Mass` = 80):

1. For about 5 ticks the body keeps moving with his velocity plus `impulse / Mass`. The engine takes the ragdoll's
   start velocity from that tracked motion, so the whole body flies the way the death threw it.
2. Then it goes limp (`Ragdoll( impulse * 0.3 )`, a twist on the nearest part).
3. The camera lifts out of his head and watches the body while the world drains and a vignette closes to black.
4. `DeadTime` (2.2 s) after the death, he is back on his feet at the room's entry hatch and `RespawnedAt` is stamped
   (the narrator counts deaths by it).

Suggested impulses:

| Death | Impulse |
|---|---|
| a shockwave or a brick | `(direction + Vector3.Up * 0.4f) * 600 * Visitor.Mass` |
| a sweeper arm | its tangential velocity × `Visitor.Mass` |
| the singularity | `toward * 400 * Visitor.Mass` |
| a fall or drowning | `Vector3.Zero` (the motion he had carries on) |

**The ragdoll's parts are ordinary dynamic bodies in your room.** Your `OnPhysicsStep` forces keep acting on them: a
singularity's pull sucks the body in, the Flood's buoyancy floats it, and a pit lets it fall into the void. Rooms that
are neither soft nor a pit are `solid` (static colliders), so the body lands. In the soft rooms (1, 4) the membrane
holds it, though the shell's gravity is added on top of the world's.

`v.Respawn( 0 )` is the same as `v.Kill( Vector3.Zero )`. `v.Respawn( n )` (n ≥ 1) sends him straight to room n's entry
hatch with no death scene. He dies by himself when he drowns (`Breath` reaches 1: limp, he floats) or falls 300 in into
a pit (room 7). If he's lost outside every room for 2 s, he is just put back.

**Read-only state on the visitor** (`foreach ( var v in Scene.All<Visitor>() )`):

| Field | |
|---|---|
| `Feet`, `Centre`, `Eye`, `Forward`, `Velocity`, `Grounded` | where he is and how he moves |
| `Alive`, `Slot` | whether he is in play, and his player slot. His input is `Players.Input( v.Slot )` |
| `InRoom`, `ArrivedAt` | the number of the room he is in, and when he came in |
| `Breath`, `WaterDepth`, `Swimming` | the water |
| `Dead`, `DiedAt`, `Living` | dead (the ragdoll is falling, until the respawn), when he died; `Living` = alive and not dead (kill only a Living visitor) |
| `RespawnedAt` | when he last came back |

### The shell's own settings (`Room`, set in make-scene)

* `Soft`: the membrane walls.
* `Pit`: no floor. Room 7. The walls stop at the floor's edge, the hatch tunnels keep their floors, and the column
  1500 in under the room still belongs to it (`Contains`), so a falling visitor stays in room 7 until he lands or dies.
* `Window`, `WindowView`: a wall that shows a view.
* `Dread`: Danger.
* Messages a show may send its `Room`:
  * `SetClock( scale )`: the soft bodies' clock.
  * `SetHatch( face, open )`: use `OpenHatch` instead.
  * `SetWallClock( minutes )`: the wall clock. Room 9 sends 281 (4:41) when it unfolds.

Every place the engine runs your code **regardless of the room's state** must check first:

```csharp
[Draw] bool Thing( in Ray ray, ref float hitT, ref Vector3 color ) { if ( !Awake ) return false; ... }
[Draw( After = Stage.Lighting )] Color Fx( in ScreenPixel px ) { if ( !Awake || Seen < 0.01f ) return px.Color; ... }
protected override Vector2 OnAudio( float t ) { if ( !Awake ) return Vector2.Zero; ... }
protected override void OnPhysicsStep() { if ( !Awake ) return; ... }
```

Other GameObjects that belong to a show (creatures, bricks, particles) take a `[Property] Room Room` and gate on
`Room.Awake` in the same way.

## What a room costs while it sleeps (read this before adding draws)

The engine runs some things once per component **type**, whether any instance is awake or not:

* **Every screen draw** (`[Draw( After = Stage.Lighting )]`) is one full-screen pass per type, every frame. Every
  **traced draw** (`[Draw] bool F( in Ray ... )`) is also a full-screen pass per type (and adds to the resolve). An
  early-out pass still costs about 0.2-0.3 ms at 1080p. **One screen draw and one traced draw per show, at most.**
  Combine effects into one method. Today the 8 teasers' passes cost about 1.9 ms with only room 1 awake. This
  overhead is the main thing an engine change could remove; see HANDOFF.md.
* **Mesh draw variants** (a `[Draw]` vertex or pixel method on a mesh) are capped at **8 per project**. The shell
  (`Room`) uses one and the visitor uses one, so **six are left for all of rooms 2-9**. Ask before taking one. A
  plain mesh with a scene material (bricks, balls) needs none.
* **Physics bodies** are simulated whether the room is awake or not. The project sleeps bodies (`"sleep": true`), so
  a settled pile costs almost nothing. A pile that never settles costs every frame: 130 awake bricks cost 2.7 ms.
  Settle or freeze your bodies in `OnSleep`. With thousands of bodies interacting, use the `"jacobi"` solver (the
  default `"graph"` solver is slow on dense crowds; a fix is in progress).
* `OnFixedUpdate`, `OnUpdate` and `OnPhysicsStep` cost one thread per instance, which is negligible.

## Budgets

Measure with `tools/record.mjs`. Its `gpu_ms` is the average GPU time per frame. Measure at 1920 x 1080 with your
room awake and the camera in it. Other agents share the GPU, so take the lowest of a few runs.

| Target | Whole frame | Your room, awake | Your room, asleep |
|---|---|---|---|
| RTX A4500, 1920 x 1080 | 16.6 ms (60 fps) | **≤ 8 ms** | ≤ 0.3 ms per draw pass (above) |

Hypercube is native only for now: the browser is out of scope, so there is no web tier to design for.

The rest of the frame belongs to the shell, the visitor, the neighbour room (awake while you stand in its hatch), and
the post effects. The shell plus room 1 measure 5.5-6.3 ms today.

* **Counts.** Keep each count in one constant per room, so it is easy to tune. Write loops with constant bounds and
  break out early: `for ( int i = 0; i < Max; i++ ) { if ( i >= n ) break; ... }`.
* **Per-pixel work.** Use a bounding sphere or box first (`Intersect.Sphere`). Keep ray marches at 90 steps or fewer.
* **Neighbours.** While `!Occupied` (someone is peeking in through the hatch), you may run at reduced quality.

## Shared resources (the registry)

Rooms share one project, so claim what you use here first, then use exactly that.

| Resource | Owner | Range |
|---|---|---|
| Physics body slots and scene instance slots for GPU-spawned bodies (packed just above the scene's own: 121 bodies, 233 instances) | Rewind (4) | 1024..1279 (256) |
| | Instrument (8) | 1280..1311 (32) |
| | Singularity (9) | 1312..2591 (1280; spawned once, parked on sleep, never destroyed) |
| | Shatter (5) | bodies 2592..6687 (a recycled pool of 4096); scene instances 8192..25087 (one per brick; standing bricks are instances only, maxInstances 32768) |
| | Swarm (3) | none (no bodies) |
| | free | 233..1023 and 6688..8191; ask before taking a range |
| `sg_state` (words; byte = word x 4; project.json `state.bytes` 9,900,000) | Flood (2) | words 0 .. 1,699,999 (its block at `FW_BASE` = 0, `Code/Rooms/flood_water.glsl`) |
| | Rewind (4) | words 1,700,000 .. 2,444,999 (745,000 words: the history tape, arm tape, track list, event rings) |
| | Shatter (5) | words 2,445,000 .. 2,461,383 (16,384 words) |
| | Swarm (3) | words 2,461,384 .. 6,458,823 (3,997,440 words; state.bytes 25,900,000); 11 compute passes |
| | free | from word 6,458,824 (grow `state.bytes` to fit, and claim it here) |
| Shared meshes | Rewind (4), Shatter (5) | 'brick' (a 12 x 24 x 12 in box) and its material stay in scene.json with no teaser bricks: they find the mesh by its size |
| Compute passes (`renderpass`) | Flood (2) | 16 passes, `Flood *`; they return at once while the room sleeps |
| | Swarm (3) | 11 passes, `Swarm *` (6 per tick: the hash grid sort, the boids, the wall light; 5 per frame: the splats and the bloom); they return at once while the room sleeps |
| Camera views (`Camera.View( k )`) | Infinite (6) | 0..4, all direct (`Render.ShowView`). 0 is the shell window (`Room.WindowView`, which now looks into room 1); 1-2 are the looping corridor's two ends; 3-4 are the floor door and its ceiling twin |
| | Instrument (8) | 5, a texture view (`"view:5"`, 1024 x 576, every frame; declared in `sgpu.views`) |
| | free | 6, 7 |
| Mesh draw variants (8 per project) | Room (shell), Visitor | 2 |
| | InfiniteBlock (6) | 1 |
| | free | 5. **Each room declares any variant it takes here, before using it** |
| `sgpu.events.sounds` | narrator first | its chime and 121 lines come first; the other rooms append after them. Sound ids in GPU# are 0-based |

**Never use auto-allocated spawns** (`Physics.SpawnBox` and friends without an explicit slot). The free list can hand
out a slot inside another room's range. Every room that spawns bodies takes an explicit range from this table.

The project's capacities (project.json, `sgpu`):

* `"maxInstances": 8192`: instance slots for spawned bodies.
* physics `"maxBodies": 8192` and `"maxCommands": 32768`. Ragdolls take their own pool above maxBodies (the engine's 32 x 24 parts).
* `"solver": "jacobi"` for now. The default graph solver is slow on dense crowds; a fix is in the engine queue, and we
  may switch back once it lands.
* `"sleep": true`.

## Looping over bodies in OnPhysicsStep (the single-thread hazard)

`OnPhysicsStep` runs on **one GPU thread per instance, every substep**. `for ( i < PhysicsStep.BodyCount )` walks every
slot up to the physics high-water mark, alive or not, at about 2.5 µs per iteration and more with real work (Contains,
Push, Well). One room spawning at high slots used to slow every other awake room: room 4 measured 95 ms per frame with
the Rewind's base at 4096, against 65 ms at 1200.

Never loop over all of `BodyCount` in every substep. Use one of these:

1. **Your own range.** Bodies you spawned sit in your registry range: loop only over that, e.g.
   `for ( int i = First; i < First + Count; i++ )`.
2. **A member list.** For bodies you didn't spawn (scene balls, crates, the visitor's ragdoll), keep a list of the slots
   in or near your room. Rebuild it with a scan spread over the substeps (a few hundred slots per substep, a cheap box
   test only), and in one go when the room wakes. Then do the expensive work for the members only. `Room.Scan()` in
   `Code/Room.gs` is the pattern: `Members` / `Found` arrays, `ScanAt`, `Rescan` on wake. A new body joins within a few
   ticks.
3. At the very least, **cull cheaply first.** Do the box test against your room before anything else in the loop body.
   This still pays the per-slot memory read.

The soft walls (`Room.OnPhysicsStep`) use 2. Flood, Fractal and Shatter still loop over all of `BodyCount` today:
please move them to 1 or 2. An engine fix is planned: a parallel per-body physics hook, and GPU# compute kernels.

## Physics in a room

* **Soft rooms** (`Soft` in `make-scene.mjs`; The Cell and The Rewind): the shell's `OnPhysicsStep` gives every
  **sphere** inside the room the room's gravity and pushes it off the membrane walls (`Room.Push`, `Room.Well`). Soft
  rooms' balls have `gravity_scale: 0`. The loop walks every body in the scene on one thread, so it suits tens of
  balls, not thousands. Write only bodies that the shell doesn't (boxes, or nothing at all in a soft room).
  `Room.SetClock( s )` sets the soft bodies' clock: 1 real time, 0.2 slow motion, -1 backwards.
* **Solid rooms** (`solid` in `make-scene.mjs`; The Shatter): static box colliders line the floor, the walls (with
  doorways in the tour hatches) and the ceiling, and the world's gravity (800 in/s² down) acts. Use this for many
  bodies: the solver does the walls in parallel.
* The visitor collides only with the shell's walls (`Room.Push`). The visitor is a kinematic capsule, so it shoves
  dynamic bodies out of the way.

## Adding or replacing a room

1. Write `Code/Rooms/<Name>.gs`: `public sealed class <Name> : RoomShow { ... }`, with `[Title]`, `[Category( "Hypercube" )]`
   and a doc comment that says what the room shows.
2. In `tools/make-scene.mjs`, `ROOMS[n - 1]`: set `show: '<Name>'`, the name to etch (16 characters at most: space,
   A-Z, 0-9, `-`, `>`, `<`), the `tint`, and `soft`, `solid`, `window`/`view`, `balls`... Add your extra entities in
   the "what is in the rooms" section. Then run `node examples/hypercube/tools/make-scene.mjs`.
3. Assets (textures, data) go in `textures/` or a folder of your own. Reference them from `[Property] Texture` fields.
4. Need a scene change (entities, bodies, a `Room` setting, a hook on `Visitor`)? The framework owner keeps
   `Room.gs`, `RoomShow.gs`, `Visitor.gs`, `Terry.gs` and `tools/make-scene.mjs`. Ask through main; don't edit them.
5. Test the room on its own (below). Check `gpu_ms` with the room awake and asleep, and walk in and out through both
   hatches: `OnWake` → `OnSleep` must leave nothing running.
6. Update the room's row in README.md and its section below. If you change the hooks or the shell, update this file.

## Testing a room on its own

* **In the game:** F1-F9 take you to room 1-9, standing in front of the hatch you would have come in by.
  T starts the autopilot tour from wherever you are. N walks you on to the next room's arrival spot. F switches to a free camera, and K kills you with a blast from where
  you look (to test the ragdoll).
* **Start in room N** (the player has no game arguments; this presses F<N> on the first frames):
  `node examples/hypercube/tools/record.mjs --room N --out room.png` saves a still after 4 s.
  Add `--look 30,10` (turn right 30°, down 10°), `--hold 82:2:5` (hold R from 2 s to 5 s),
  `--click 3` (left click at 3 s), and `--seconds S`.
  For the live window, run `build/sgpu-player.exe examples/hypercube --tools <abs path>\native\.toolchain`
  and press F<N>. Give `--tools` as an **absolute** path, or glslang can't start.
* **Videos:** with `--out x.mp4` the same command writes an MP4. `--tour --seconds 40` follows the autopilot
  through the rooms. Add `--audio` for sound. tools/video timelines can use the same input: F<N> is VK 111+N,
  T is 84, V is 86 (P and O are the player's own video recorder).
* **All rooms:** `record.mjs --rooms 1-9 --out <folder>` saves `room1.png` to `room9.png`.
* **The whole story:** `node tools/playthrough.mjs --project <snapshot> --out playthrough.mp4` plays rooms 1 → 9 from
  per-room scripts (`tools/playthrough-rooms.mjs`, written from each room's arrival pose). Between rooms it presses N,
  the visitor's guide, which walks to the next hatch and on to the next room's arrival spot. It also writes a beat log
  (`*_beats.txt`: which of June's lines played, and when). `--rooms A-B --no-video` checks a stretch in a few minutes.
  If you change a room's timing, update its script.
* **Others are editing too.** The player hot-reloads every save under `Code/`, including other agents' saves, so a long
  recording can catch someone's half-written file (the components drop out and the rooms render bare). For drafts,
  copy the project to a scratch folder and record that copy with `--project <dir>`.

## Events for the narrator

Every show counts its story moments in `EventCount[k]` (`[State]`, so every machine agrees) and stamps them in
`EventAt[k]` (`Time.Now`). The narrator (`Code/Narrator.gs`) reads them through `Scene.All<RoomShow>()` and
`show.Room.Number`, without editing room files. It reacts when a count changes. Raise one with `Raise( k )`.

| k | Name (`RoomShow.Ev...`) | Raised by | When |
|---|---|---|---|
| 0 | `EvWoke` | base | the room woke |
| 1 | `EvEntered` | base | a visitor came in (`OnEnter`) |
| 2 | `EvExited` | base | the last visitor left |
| 3 | `EvIdle` | base | the visitors inside have stood still for 15 s (repeats every 15 s) |
| 4-7 | `EvA`..`EvD` | the show | the room's own moments, below |

| Room | 4 (`EvA`) | 5 (`EvB`) | 6 (`EvC`) | 7 (`EvD`) |
|---|---|---|---|---|
| 1 The Cell | a hole punched | a bang on the wall | Danger past 0.5 | the floor ate a ball (one sank deep into a floor hole) |
| 2 The Flood | the first float (the water lifted a visitor) | | | |
| 3 The Swarm | the swarm parted round the visitor | the swarm settled round a visitor who stood still about 5 s (the name beat) | | |
| 4 The Rewind | R pressed (rewind started) | rewound for over 3 s | survived by rewinding | the tape ran out |
| 5 The Shatter | a shockwave (left click) | the wall collapsed (20 or more bricks moving) | more than half of the bricks are down | |
| 6 The Infinite | the visitor looked into the window | a portal trip | looked down the endless corridor | |
| 7 The Fractal | the visitor came within 100 in of the fractal | fell off the fractal | first stood on the fractal | |
| 8 The Instrument | a note played | eight notes played since entering | a steady rhythm (5 notes evenly spaced, 0.18-1.2 s apart; at most once per 6 s) | |
| 9 The Singularity | the visitor came within 100 in of the hole | a punch on the horizon while `Asked` | the third: the horizon opens (the unfold) | |

When you build a real show, keep the meanings of its existing events and add new ones in the free slots. Then update
this table and tell the narrator.

## Story hooks (the narrator)

* **Events.** `EventCount[k]` / `EventAt[k]`, in the table above.
* **Peril** (0..1, every room that can kill). The narrator's near-miss is Peril above 0.8, then below 0.3 within 4 s:
  * Flood: breath used under water.
  * Swarm: creature density on him.
  * Shatter: a falling brick's speed and proximity.
  * Fractal: fall height, or the void.
  * Singularity: the pull.
* **Deaths.** `Visitor.Respawn( 0 )`. The narrator sees `RespawnedAt` change.
* **The narrator pushes, the rooms read.** The narrator sends each `Room` two messages:
  * `SetMood( duck, warmth )`. The shell warms its glow up to 10% towards warm white with `Warmth`, and ducks its own
    audio by `1 - 0.5 * Duck`. Shows read `Duck` and `Warmth` (mirrored on `RoomShow`) and **multiply their loud
    audio by `(1 - 0.5f * Duck)`**.
  * `SetAsked( bool )`. Shows read `Asked`.

  Rooms never reference `Narrator`, so they compile and run without it.
* **Room 9's handshake.** While `Asked`, every punch on the horizon raises `EvB`. The third raises `EvC`, starts the
  unfold, and sends `Room.SetWallClock( 281 )`. Hold the bright after-image for at least 15 s.
* **The wall clock.** Over the hatch you came in by, in every room, the time is 4:40 (`Room.WallClock` = 280). Room 9
  flips its own clock to 4:41 after the unfold, with a flicker.

## Room notes

* **1 The Cell**: complete. The Cube's soft walls, holes and balls; Danger rises while you're inside (`Dread` 0.55).
* **2 The Flood**: teaser (traced water plane). The real show is a GPU fluid with buoyancy. Make the room `solid`
  if the fluid needs colliders. The visitor doesn't swim yet; ask for a hook on `Visitor` (e.g. a buoyancy force read
  from the show) rather than editing Visitor.gs on your own.
* **3 The Swarm**: 100,352 glowing moths (`SW_N` in `Code/Rooms/swarm_sim.glsl`), a real boids flock in the room's compute
  passes (`sw_*.glsl`: a hash grid sorted every tick, separation, alignment and cohesion over 27 cells, curl-noise wander,
  firefly phases coupled to their neighbours'), splatted every frame into a half-resolution buffer as motion streaks or
  flapping moths, bloomed, and depth tested against the scene in `Swarm.gs`'s screen pass. They part round a walking
  visitor (EvA), scatter from a punch or jump, and if he stands still, a third of them come in to three rings of light
  round him whose flashes pull into step (EvB at about 5 s, the name beat). Running, punching and jumping provoke them:
  up to 30% dive for his head, the smother is the Peril, and kept up for 1.6 s it kills him (`Kill`). Audio: the
  recorded wing bed (`Sfx.WingsSeg`) by the density round the listener, `Sfx.Scatter` flurries, and in `OnAudio` the
  close flutter, rain-like ticks under the rings and their shared flashes, all read from the same sg_state block. Cost:
  about 0.5 ms (rings formed) to 1.4 ms (under attack) at 1080p on the A4500; asleep, 11 dispatches that return at once.
* **4 The Rewind**: teaser (`Room.SetClock( -1 )` turns the soft balls round; tape screen effect). The real show is a
  history ring of bodies, effects and sound.
* **5 The Shatter**: teaser (130 bricks, solid room). The real show is tens of thousands of bricks: the `jacobi`
  solver, and settle them in `OnSleep`.
* **6 The Infinite**: teaser (`Room.Window` = face 0 shows view 0: the room seen from beyond the opposite wall). The
  real show is portals and rooms bigger inside than out. Views 1-7 are free.
* **7 The Fractal**: teaser (Mandelbulb, ray marched). The real show is a fractal you walk on, with balls rolling on
  its SDF.
* **8 The Instrument**: teaser (floor tiles ring pentatonic notes). The real show is reaction-diffusion walls, and
  collisions that play notes (`OnCollisionStart` + `OnAudio`).
* **9 The Singularity**: teaser (screen-space lens). The real show is the Pin Singularity from terryball-gpu.
