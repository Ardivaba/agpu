# Hypercube

Nine cube rooms in a 3 x 3 grid, walked one after another through their hatches. Every room is its own GPU
showcase. Gameplay, physics, rendering and audio all run on the GPU and are written in GPU#. There is no C# game
code, no hand-written GLSL, and no per-frame work on the CPU. The look and the first room come from
[The Cube](../cube): dark panels, glowing seams, stencilled digits.

```
build/sgpu-player.exe examples/hypercube --tools <absolute path>\native\.toolchain
```

| Input | |
|---|---|
| Mouse, W A S D, Shift, Space | look, move, run, jump |
| Left / right mouse | punch a bouncy hole / bang on the wall (soft rooms); room 5: a shockwave |
| R (hold) | room 4: run the room backwards |
| K | die (debug: a blast from where you look; your body drops as a ragdoll) |
| F | free camera (debug) |
| F1-F9 | go to room 1-9 (debug) |
| 1-9 | skip to room 1-9: the rooms before it count as solved, their hatches open (debug) |
| T | the autopilot tour (debug, videos) |
| N | walk on to the next room (debug, scripted recordings) |

## The tour

```
   7  8  9        1 The Cell        the Cube's soft walls, holes and balls (complete)
   6  5  4        2 The Flood       teaser: dark water rising round you          (real: GPU fluid with buoyancy)
   1  2  3        3 The Swarm       100k glowing moths flock on the GPU: they part, scatter, smother you, or ring you in light
                  4 The Rewind      teaser: hold R, the balls fly back            (real: GPU history ring)
                  5 The Shatter     teaser: a brick wall to walk through          (real: tens of thousands of bricks)
                  6 The Infinite    teaser: a window showing you from behind      (real: portals, bigger inside)
                  7 The Fractal     teaser: a morphing Mandelbulb                 (real: walk on it, balls roll on it)
                  8 The Instrument  teaser: a floor that plays notes              (real: reaction-diffusion walls)
                  9 The Singularity teaser: a black hole lens                     (real: the Pin Singularity)
```

Only the hatches between consecutive rooms open. A hatch slides open as you come near it. The way on is marked by a
sign over the hatch (`> 04 THE REWIND`), green lights that pulse, chevrons flowing across the floor, and a chime
calling from the hatch. When you step into a room, a scan line sweeps the screen in the room's colour and its number
and name are typed in.

A room runs its show only while someone is inside it or standing at one of its hatches. On the tour, at most two rooms
are awake at once. How rooms are built, what they may cost, and how to test one on its own:
**[ROOMS.md](ROOMS.md)**.

## Files

| File | |
|---|---|
| `Code/Room.gs` | the shell every room shares: walls (the Cube's `Well()` membrane), hatches, signs, the arrival effect, light, hum, awake gating, `SetClock` |
| `Code/RoomShow.gs` | the base class of the shows: awake mirroring, hooks (`OnWake`/`OnSleep`/`OnEnter`/`OnExit`/`OnShowTick`/`OnShowFrame`), story events |
| `Code/Rooms/*.gs` | the nine shows, one per room |
| `Code/Visitor.gs` | the player (the Cube's prisoner, Terry): walking, the soft-wall collision, F1-F9, the autopilot |
| `Code/Terry.gs` | Terry's clothes and skin (from the Cube) |
| `tools/make-scene.mjs` | writes `scene.json`, `Assets/scenes/hypercube.scene`, `models/room.obj` (floor-level wall hatches) and `textures/` (`glyphs.png`: the stencil font for names) |
| `tools/playthrough.mjs`, `tools/playthrough-rooms.mjs` | the scripted full playthrough, rooms 1 → 9 with June (one take, plus a beat log) |
| `tools/record.mjs` | headless stills and MP4s: `--room N`, `--rooms 1-9`, `--tour`, `--hold`, `--click`, `--audio` |
| `ROOMS.md` | the room interface, budgets, testing |
| `HANDOFF.md` | where things stand |
