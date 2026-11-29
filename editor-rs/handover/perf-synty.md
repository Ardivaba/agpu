# perf (Synty audio showcase): handover

Job: examples/audio-town at 60 fps on the M1 Pro at 1080p (player and editor) with acoustics on, and the engine fixes
it needs. Brief: synty-audio-brief.md. Newest first. Scratch: the session scratchpad (sc0 / sc3 / pg copies).

## Done (all built into build/; nothing committed)

Later the same night (newest first):
- Ball bounces "not playing" (developer): never dropped; too quiet. Ball.gs volume speed/450 (0.15..0.9) on samples
  9-13 dB under the clap: first bounce -42 dB in a -50 dB field. Both Ball.gs (showcase, town): clamp(0.45 + speed/400,
  0.45, 1): first bounce -26 dB. Engine: a fresh voice starting from the listener's room had no 1/d^2: far ones ~30 dB
  too loud (spatial.c voice_begin_at, room branch, now scaled). Components re-arm contact events when a physics world
  comes back at the same address (comp_module.c contact_events: checks sg_physics_contact_events_address).
- First IR at once (spatial.c, after the epoch block): a source with no IR takes its first one on the next block
  instead of waiting up to an epoch + fade (~130 ms): the tiled bathroom's "hole, then a loud tail".
- Listener echoes: gather makes specular taps for the listener's own slot too (and still deposits its energy), the
  module merges slot 64's taps and passes the 8 strongest to `sg_spatial_set_room(..., spec, n)`; a sound starting
  from the room gets them as discrete echoes (quarry cliff). Their energy is taken out of the room histogram bin.
- BLAS only for meshes some entity has in the acoustic scene (sync_geometry `wanted`, cached by an entity signature).
- Event queue overflow (game.c): a host that never polls (player, editor) filled the 64K queue and then memmoved all
  of it per event (~2.6 MB a sound event): now drops the oldest quarter at once.
- Editor (item 6): covered / background windows get no frames and the game only advanced in render(): a 4 ms ticker
  (shell.rs `unseen_step`, paced to 60 fps) steps the game through the offscreen sim view when no frame came for
  50 ms, plus an App Nap guard while playing. 1 fps -> 60 fps unseen (log line "no window frames: the game ran N").
- mac player: `--input` works in a window too; `--record-kbps N` / SGPU_RECORD_KBPS (play's 1440p take).
- Town numbers (quiet GPU, exclusive, 1080p street): 15.4 ms GPU / frame; profile: scene 10.5 (opaque 3.6, depth
  1.0, shadows 0.7, bloom 0.55, scene.frame self 3.4), physics 3.5 (dispatch count), acoustics 2.2 (static world 13k
  tris from 182 proxies). The 85 ms+ frames teammates see are three parallel town runs + swap.

5. Static colliders: static and sleeping bodies no longer walk the broadphase grid (shaders/physics/physics.hlsl
   `BroadPairs`): only kinematic / awake dynamic bodies walk it and take every pair with a non-walking body from their
   side (j < i accepted when j is inactive). A floor or wall spanning many cells walked them all every step for pairs
   ShouldCollide always rejects. Finding: on this Mac physics cost is mostly dispatch count (~55 kernels a frame at
   ~40 us each), not body count: the 273 statics themselves were ~0.3 ms (BroadPairs 0.20 -> ~0.06 ms with only 20).
   SGPU_GPU_PROFILE itself adds ~2.7 ms on the showcase (9.8 vs 12.5 ms): profile numbers per kernel are inflated.
   Showcase 1080p headless 9.81 -> 9.36 ms GPU / frame; walking on the floors checked by screenshot. Physics tests
   (tests/physics) are Windows-only; the 72 kernels compile.
4. Voice budget (src/audio/audio.c `shot_alloc`, `shot_loudness`): a free one-shot voice, else the quietest one
   (level x distance gain; fading ones x0.25, slot/channel voices x2, tails older than 0.5 s fall off) if quieter than
   the newcomer, else the newcomer is dropped (counts `shots_stolen` / `shots_dropped`). Before: always stole shot 0.
   Never-silent bus: a non-finite block from the renderer is zeroed and the FDN + delay lines cleared
   (spatial.c run_block, `stats.nan_resets`); the master hook zeroes non-finite samples before the limiter.
   Test: tests/audio-dsp integration `flood` (8 one-shots a frame for 8 s under a loop: loop stays, no NaN).
   The original 200-footstep silence did NOT reproduce on today's build (playground crowd of 200, key 3, footsteps
   gate widened, 10 s capture: no silent stretch), so the NaN guards are protection, not a proven cause.
3. New sounds start in the listener's room: acoustics posts slot 64 (the listener's own response) every update via
   new `sg_spatial_set_room` (spatial.h); `sg_spatial_voice_begin_at` uses it when no source within 4 m has results
   (forgotten on a listener jump > 2 m; zeros under A/B bypass). Checked: audio-showcase copy without the probe loop,
   clap in the stone hall: trace "starts from the listener's room". The showcase's ProbeSlot loop
   (Code/Showcase.gs lines 228-229) can be removed by its owner.
   Acoustic proxies (for level): entity "acoustic": "none" | false = drawn, not in the acoustic scene (AC_SKIP_BIT in
   the instance word, tlas skips it); "acousticProxy": true + static "body" box / compound of boxes = 12 triangles a
   box baked into the static world with the entity's "acoustic" material. Log line: "static world: N instances + M proxies".
1. Headless recordings carry the game's audio (mac/player/main.m `run_headless`): with `--record-start` and no
   `--audio-capture`, the player sets `SGPU_AUDIO_CAPTURE=/dev/null` so the mix is rendered on the game clock (a
   headless context has no device: nothing was mixed, the tap saw silence). Same as the Windows player. Check:
   audio-showcase 380 frames, mp4 mean -33.7 dB (= the WAV capture).

## Still to do, in order
1. Quarry cliff echo: NOT fixed yet. Check (t_quarry.wav, clap at 3.40 s at the square, listener (-24.9, 1.3, -55)):
   smooth decay, no bump at ~130 ms. Trace: the clap "borrows from 23" = sound's probe loop at the player's ears
   (slots 20-23), so it gets that probe's taps, and the probe has no cliff tap either. Next: (a) sound drops the probe
   loop (the engine's room start replaces it) so claps start from the listener's room, which now carries the
   listener's taps; (b) if there is still no echo, look at tap discovery for the 22 m proxy face: run with
   SGPU_AUDIO_REPORT and read source 64's / the probe's "taps" (are first-order cliff taps found and do they pass
   tapValid?); suspects: radTap / detection along the return leg, tapValid's 3 cm plane check against the box face, the
   gravel slab under the listener. The new listener-tap code is built but unverified by ear.
2. Bathroom: the clap's tail is continuous now (t_bath.wav: -13 dB clap, then steady into the -37 dB fan bed; the
   180 ms hole and the late loud tail are gone after "first IR at once").
3. Town headroom: 15.4 ms at 1080p street; scene.frame self 3.4 ms is unscoped (find it); assets' Look.gs adds a
   full-screen pass. Acoustics (2.2 ms) and physics (3.5, mostly dispatch count) are not the bottleneck.
4. Editor: the scripted Game-view input can't be tested from a covered background window (its script clock lives in
   welcome::Root's render and stalls without frames); the ticker keeps the game running but not the script.
5. Tests run: audio-dsp all green (incl. the new integration `flood`), acoustics lcorridor 9/9 (before the listener
   taps change: rerun `node tests/acoustics/run.mjs lcorridor` and the shoebox T60 test once the GPU is free).

## Measuring
SGPU_GPU_PROFILE=1 + scratchpad prof.py (last window's scopes by mean). One run each, GPU shared with teammates.
