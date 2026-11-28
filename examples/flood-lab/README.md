# Flood lab (Hypercube room 2, The Flood)

A test bench for The Flood, room 2 of the Hypercube showcase: one Cube room (the green Room 111 of `examples/cube`)
fills with water. The ceiling hatch opens on a torrent that fills the room to chest height (50 in) in about 10 s. Balls
and crates float, bob or sink, and splash when they drop in. Later the floor hatch opens and the water drains away.

```
build/sgpu-player.exe examples/flood-lab --tools .toolchain
node examples/flood-lab/tools/make-scene.mjs          # rebuild scene.json (LABCAM=0: the prisoner's own view)
```

## How it works

Everything is on the GPU, and it all lives in one block of `sg_state` words (`Code/Rooms/flood_water.glsl` documents the
layout). The simulation, the physics, the renderer and the audio all read the same words in place, each frame. Nothing
is copied between them, and nothing goes back to the CPU.

| Part | Where | What |
|---|---|---|
| Controls | `Flood.gs` `OnFixedUpdate` | the pour schedule: hatch, inflow (cubic inches per second), drain; written into the block's header |
| Shallow water | `fw_flux1-4` / `fw_depth1-4` (tick passes) | 128 x 128 columns, 3 in each, 4 substeps a tick. Virtual pipes with a pipe area of cell × depth, so waves run at √(g·depth). Closed walls. A little diffusion (not momentum) removes the grid-scale chop. The torrent pours in where it lands, and an open floor hatch drains like an orifice. |
| Bodies → water | `fw_bodies` + `fw_occ` | lists the bodies in the room straight from the physics body buffer. Each column adds the part of a body under the water line around it, so bodies push water aside, heave a ring when they drop in, and leave wakes. A body that plunges in throws a crown of spray and writes a splash event. |
| Water → bodies | `Flood.gs` `OnPhysicsStep` | inside the GPU solver, every substep: buoyancy from the submerged volume (a sphere's cap exactly, a box by height), drag towards the water's own flow, heave damping, and the torrent's weight on whatever is under the hatch |
| Post | `fw_post` | velocity, foam (advected, made by the torrent and by fast or steep water), the renderer's view per column (surface, slope, foam), caustic focusing from the surface curvature, and the totals (volume, kinetic energy, foam, max height) |
| Spray | `fw_spray` (32768 drops) + `fw_splat_clear`/`fw_splat` (frame) | ballistic drops from the torrent's foot, peeling off the column, and from splashes. Every frame each drop is projected with the GPU camera into a screen-space buffer as a motion-blurred streak (atomicMin distance, atomicAdd count). |
| Rendering | `Flood.gs` `[Draw( After = Stage.Lighting )]` | one screen pass. It ray marches the height field (bounded by its slope, then bisection), refracts the room behind it (screen-space, through the real refracted path), and adds Fresnel reflection of the room, depth absorption (deeper water is darker teal), scattering, specular, foam, caustics on what lies under the water (the sim's focusing shapes a procedural caustic net), the torrent (a necking column, `Q / v(z)`), the spray, and the view from under water. |
| Audio | `Flood.gs` `OnAudio` | splashes by impact energy (a slap, a whoosh and a bloop), a churn that follows the water's kinetic energy, bubbling that follows the foam, and the torrent's roar. Smooth noise is value noise over the sample index, with no state. |

The lab-only files are `Code/Cube.gs` (the Cube's room; its hatches follow the Flood's `CeilingHatch`/`FloorHatch` and it
never slides), `Code/Prisoner.gs`, `Terry.gs` and `Gib.gs` (copied from the Cube), and `Code/LabCam.gs` (a scripted orbit
camera for headless drafts). `tools/make-scene.mjs` builds the scene from the Cube's scene.json.

## HANDOFF


State at the last update, newest first:

* **In Hypercube** (room 2): `examples/hypercube/Code/Rooms/Flood.gs` is the real show (a `RoomShow`), staged from
  `flood-lab/hypercube/Code/Rooms/Flood.gs`. The GLSL passes and `flood_water.glsl` are copied from `flood-lab/Code/Rooms`,
  which is the source of truth (the lab's own Flood.gs is the older non-RoomShow bench version). The 16 `Flood *` passes
  are in hypercube's project.json ("Flood Bodies" needs threads >= physics.maxBodies + 256; FW_BODY_THREADS = maxBodies). sg_state words 0..1,699,999 belong to the Flood (6.60 MB used). OnPhysicsStep walks only the member list fw_bodies builds each tick (FW_A_LIST), never all of BodyCount. The show uses
  `OpenHatch( 5 / 4 )`, sets `Peril` to the visitors' Breath, raises EvA on the first float, and drains when the visitor
  nears the exit. The Visitor reads `BuoyancyFor` and `FlowAt`. Install rule: test in a private copy first (scratchpad
  `flood/hcsync.mjs`), then copy. The player hot-reloads the live folder.
* **Drafts** (C:\Users\Shadow\Desktop\Hypercube_Drafts): flood_draft1.mp4 (lab, 720p) and flood_draft2.mp4 (the real
  room, third person, 720p).
* **Cost at 1080p on the A4500** (whole lab frame, last-frame gpu_ms, GPU shared with other agents): 3.3 ms dry, about
  4.0 ms with calm water, about 5.0 ms while pouring. So the Flood costs about 0.7 ms calm and 1.7 ms at peak. Counts:
  16,384 columns (128², 3 in each), 4 substeps a tick, 32,768 spray drops, splats at half resolution (960 x 544).
* **Web tier** (`#define FW_WEB` in flood_water.glsl): 64² columns (6 in each), 8,192 drops, 2 substeps. Also worth
  doing there: march steps 72 → 40, no caustic net, splats at quarter resolution.
* **Known issues**: the shore at a dry/wet edge is jagged (a column is either dry or wet). The foam is still heavy
  mid-pour. The torrent is a smooth column (no breakup into sheets). The water held in an open doorway stands as a flat
  wall.
* **Engine notes for the lead**: (1) two passes in one project that compile to the same source race in the SPIR-V cache
  ("can't replace .sgpu/cache/tmp/..."), so each substep has its own file (`fw_flux1-4.glsl`). (2) GPU# has no
  many-thread kernels, so the fluid's grid and particle work is GLSL compute passes. A `[Kernel( threads )]` static
  method in GPU#, compiled as a project compute pass, would let all of this be GPU#.
* Renders: record from a frozen copy (`hypercube/tools/record.mjs --project <copy>`). Both the lab and hypercube
  hot-reload edits while a player runs.
