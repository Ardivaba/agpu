# Hypercube: handoff

**Playthrough:** tools/playthrough.mjs + playthrough-rooms.mjs: scripted rooms (from the arrival pose) joined by the
N guide (Visitor.GuideSteer). Video in chunks of 11000 frames (re-simulated, deterministic) to fit the disk. Room 4's R
timing is measured (the arm's hit at 23.9 s room time): if rooms 1-3 change their length, re-measure it.

**Note (deaths and body loops):** a ragdoll spawns in the engine pool above maxBodies and raises the physics high-water
mark (BodyCount) to ~8200 for the rest of the session. Any OnPhysicsStep loop over all of BodyCount gets 3x slower after
the first death: use the ROOMS.md patterns. Measured: a death costs about +0.7 ms (one 32 ms spawn frame).

**Sound (SOUND.md 5.1, 5.2 room 1):** recorded SFX wired: footsteps (2D, DuckLight), jump, land soft/hard, soft punch +
the Cell's hole punch, bang, hatch open/close (once per shared doorway), arrival, death sting / bodyfall (near a floor,
once) / respawn, the Cell's ball bounces (the 4 hardest impacts per tick, > 180 in/s) and floor gulp. Visitor.OnAudio
is gone; Room.OnAudio keeps the hum, the way-on chime and the Cell's beat (batch 2 replaces those). Verified by the event
log and the captured WAV (peaks under 1 after lowering the sting). A cold shader cache can fail its first load ('can't replace
.sgpu/cache/tmp/*.comp', a temp-file race in the parallel compile): just run again.

**Phase 1c (first person, deaths):** Visitor is first person only (FOV 60 vertical = ~92 horizontal; light head bob,
landing dip, footstep and landing sounds, the swell when afloat), no body while alive (Skin discards; the idle pose is
kept for the ragdoll). Deaths: Kill( impulse ) / Respawn( 0 ) carry the body for 5 ticks with the death velocity, then
Ragdoll; the camera lifts out of the head; desaturate + closing vignette to black; respawn opens from black at the
entry hatch (DeadTime 2.2 s). Self-deaths: drowning (Kill up 20), a 300 in fall into a pit. Rooms 3, 6, 8, 9 are now
solid (static colliders) so ragdolls land. Debug K = a blast from where you look. Third person (V, H) is gone.

**Phase 1b (hooks pass, done):** Peril, OpenHatch, Duck/Warmth/Asked (pushed by the narrator: Room.SetMood / SetAsked),
the pull hooks Pull/Warp/Solid on RoomShow, Visitor swimming/Breath/Respawn( room ) message, first-person self in views,
Room.Pit (room 7), the wall clock (SetWallClock), Cell EvD (Room.Gulped), room 2 solid plus the Flood's props, the Flood's
16 compute passes and state block in project.json, physics 32768/jacobi, maxInstances 32768, view 5 declared.
ROOMS.md holds the signatures and the resource registry. GPU time stayed 6.2 ms at 1080p (room 1).
Then: state.bytes 9,900,000 (Flood words 0..1,699,999, Rewind 1,700,000..2,444,999, Shatter 2,445,000..2,461,383); room 5 has no teaser
bricks (the brick mesh and material stay); GoTo/Respawn into the Pit room (7) stands him on the Fractal's entry pier, like any room.
Room agents now edit Code/Rooms live: record drafts from a snapshot (record.mjs --project <copy>).

State as of phase 1 (framework, room 1, teasers 2-9, tooling). Nothing is committed yet.

## Works

- **Grid and traversal.** A 3 x 3 snake: 1 2 3 / 6 5 4 / 7 8 9. Floor-level wall hatches (`HatchZ`). The doors slide
  open within `Room.Reach` + 30 in. `Push` lets the feet through the sill: the floor face holds the feet up in the
  tunnel.
- **Signage.** The number and name are etched on every side wall. A sign over each tour hatch; pulsing green lights on
  the next hatch; floor chevrons; a chime. The arrival scan and title card are drawn by `Room.Arrival`, for the camera's
  own room only.
- **Awake gating.** `Room.Awake`/`Wake` drive the `RoomShow` hooks. A soft room stills its bodies once when it falls
  asleep.
- **Room 1** (soft walls, holes, balls, Danger). **Teasers 2-9.**
- **Story events.** `RoomShow.EventCount[8]` / `EventAt[8]`; see ROOMS.md, "Events for the narrator". The Narrator
  (another agent) reads them.
- **Debug.** F1-F9 teleport, T autopilot (`Visitor.Steer`, `TourDwell` 7 s), `tools/record.mjs`.
- **Perf.** 1080p, room 1, RTX A4500: 6.3 ms GPU (the Cube: 5.6-6.3).

## Open items (2026-11-01, end of the puzzle session)

**Engine**
- **Device lost after a pit death at 1920x1080** (room 7; 960x540 is fine; deterministic at frame 528 of
  `--input "2:118:down;4:118:up;90:87:down;180:87:up"` after F7). Neither the runtime fixes nor the odd-size clamp
  (92cee901f) cure it. Leading hypothesis: traced draws (`Render.ContinueRay`) index their accumulation buffer from
  `sg_frame.viewport` in the bound frame constants, but views reuse `s->frame_ubo` (scene_render.c ~701/848), so a view
  (view 5 is 1024x576) can be indexed with the main 1920x1080 viewport and overrun. Next: confirm, pass the view's frame
  buffer to hooks during view renders (or clamp to the buffer), add a view-smaller-than-screen regression test under
  GPU-AV (`--validation` now finds `<tools>/vvl`).
- **Graph solver first-burst spike**: 3-4 frames of 30-90 ms GPU on the first big contact burst (the Shatter's first
  collapse); `jacobi` has none. Pre-size or warm its colour limit / pair buffers per project.
- **Physics test harness** doesn't link the new recorder (`sg_recorder_*`), so `tests/physics` fails to build.
- `tests/core` `ringgate` needs `C:\Users\Shadow\shaders\Assets\shadertoy\ringgate.json` (missing file).

**Rooms**
- **Port per-body loops to `OnPhysicsBody`** (kernels, 810c44338): the Fractal (23 -> 9.9 ms in a test port), the
  Singularity, the Flood's buoyancy, Room.gs soft walls. Add `ShouldDraw() => Awake` once in RoomShow (~1 ms;
  InfiniteBlock needs its own).
- **Flood 2.die**: he drowns reliably (~89-90 s) but the post-revive solve fails; re-time it (or drop the 1.5x
  refill on a retry). Re-check script `2` after the faster fill.
- **Instrument** round 3 should be the C-IDLE1 hum's pitches (now 3-5-7-8-7); burning coral should edge red-hot.
- **Infinite** I-SELF ("Two of you") fires on looking down the corridor but nothing shows a second you.
- **R-TAPEGONE** is deliberately unwired.

**Narration** (owner: the narrator; design in STORY.md "Dialogue pacing")
- The new pacing (priority queue, gaps, room-tagged lines, death silence, reading-time subtitles, ~30 cut lines) is
  being installed and verified; see the commit after 810c44338.

## Known issues and to-dos

- **The Cell (room 1).** Only its mouth eats (Room.Mouth/MouthSpot; floor holes just bounce balls). Each eaten ball
  comes back on the lane (halfway from the arrival spot to the next mouth), so the room 1 / 1.die scripts shoot five
  lane balls from the arrival spot, 4 s apart from 16 s (the demo flick is at 12 s). If MouthSpot, the lane, the launch
  (520 in/s along the look, +150 up) or the demo time change, re-aim tools/playthrough-rooms.mjs (cellFeed).
- **Playthrough logs.** June speaks on sound channel 1: a channel one-shot carries the channel in bits 20+ of the
  event's id (the tools mask it). RoomShow.Solve() logs user event 1086 (room), which --check counts as a solve.

- **Idle draw passes.** Every show type's screen or traced draw is a full-screen pass, even asleep: about 1.9 ms
  for the 8 teasers. The engine now has `ShouldDraw()` (810c44338); the shows don't override it yet.
- **Mesh draw variants.** 8 per project. The shell and the visitor use 2.
- **`sleep: true`** is on because 130 awake bricks cost 2.7 ms. The soft walls still kick resting balls (tested at
  9 s). If a ball ever stays frozen over a moving hole, call `body.Rigidbody.Wake()` in `Room.OnPhysicsStep`.
- Native only (user decision): no web tier. `RoomShow.Web` is gone from the rules; the teasers still read it (always false).
- The autopilot is plain: it loops round the middle of each room, then lines up with the next hatch. It doesn't avoid
  bricks (it walks through them and shoves them) and doesn't look at the show.
- The editor scene (`Assets/scenes/hypercube.scene`) is generated but untested in the editor.

## Drafts

`C:\Users\Shadow\Desktop\Hypercube_Drafts\`: `hypercube_tour_1-2-3_draft1.mp4` (autopilot, third person, 32 s, with
audio) and `stills_draft1/room1..9.png`.

## Commit-ready

Phase 1 was committed as 4cdd6d7ec. main is adding a .gitignore whitelist for `models/room.obj` and `Assets/models/`. Changes made since then are listed in the report to main.
`.sgpu/` is a cache: don't commit it. Nothing outside this folder was changed.
