# Ship autopilot regression

Runs the complete G# solar project through normal **Y** input, using the existing
gallery's physical camera poses. It does not set an autopilot target, teleport a
flight in progress, force a landing, or replace geography. `WorldZShipAutopilot`
must be attached to the `IslandShip` entity in the selected project.

```powershell
# Prepare arguments and source hashes only. No compilation or GPU process.
node tests/shipautopilot/run.mjs --project examples/island-gs --prepare-only

# Run after closing the standalone game. The cases execute sequentially.
node tests/shipautopilot/run.mjs --project examples/island-gs

# Select one case and allow more simulation time.
node tests/shipautopilot/run.mjs --project PATH --case moon-transfer --frames 9000 --out tests/out/autopilot-transfer
```

Options: `--project`, `--player`, `--cache`, `--out`, comma-separated `--case`,
`--frames` (overrides each selected case), and `--prepare-only`. The player defaults
to the installed `build/sgpu-player.exe`; the cache defaults to
`tests/out/solar-system-work/cache`. Cold driver compilation has no timeout.
Asset/model links in an isolated project must remain intact.

| Case | Default frames | Checks |
|---|---:|---|
| `moon-landing` | 3600 | Y acquires Moon; controller lands and hands off to a grounded walker. |
| `moon-transfer` | 7200 | Earth-to-Moon flight with live orbits; destination moves, active body changes, landing completes. |
| `earth-landing` | 4800 | Find dry land from an orbital view across Earth's ocean and complete the landing. |
| `mars-landing` | 4800 | Find a safe footprint on Mars's rougher terrain and complete the landing. |
| `manual-cancel` | 300 | W cancels a Y-engaged flight. |
| `toggle-cancel` | 300 | A second Y cancels flight. |
| `held-thrust` | 300 | Y takes over an already held W key; releasing it leaves autopilot engaged. |
| `gas-hover` | 3600 | Jupiter approach ends in an engaged hover above its cloud-top radius, without landing. |
| `mouse-cancel` | 300 | Raw mouse motion cancels a Y-engaged flight after its acquisition grace period. |
| `no-target-control` / `no-target` | 300 each | W+B flight aimed into empty sky; rejected Y must preserve the exact physics state of the no-Y control. |
| `sun-control` / `sun-rejected` | 300 each | W+B flight aimed at the real Sun; rejected Y must preserve the exact physics state of the no-Y control. |

Selecting either rejection case automatically runs its paired control first. Each
pair has identical startup physics, frame count and W/B replay; only the rejected
run presses Y while thrust and boost are held. These cases keep the existing
Earth orbital camera location and reorient it toward the Sun centre or a clear
sky direction verified against every catalogue body's angular disc. The final
HUD state must confirm the intended view. No target/HUD state is injected.

The paired comparison checks every declared `[State]` field on `IslandShip`,
`IslandPlayer`, `IslandPlanet` and `SolarSystem` with exact equality. It excludes
navigation state, UI and screenshots: the rejection notice should differ from
the control. Both runs must remain in manual flight with no cancellation handoff
or landing; the rejected run must report phase 8.

All cases use 640 × 360, validation, a fixed 60 Hz simulation, and 120 warmup frames.
The gallery only prepares poses: its ordinary end checks intentionally reject
landing/body changes, so this harness runs the player directly. It verifies source,
scene, compiler and runtime hashes before/after each run, preserves failure states,
and refuses to start while any standalone player occupies the GPU lane.

Each case writes its final PNG, state dump, timings, log and metadata; aggregate
results go to `results.json`. Phase 5 means landed/inactive. Phase 6 means an engaged
hover above gas clouds, a body too small to land on, or a body with no safe landing
site. Phase 7 means cancelled/inactive. Target identity must survive
completion/cancellation, so a missed Y selection cannot silently pass. A rejected
Sun request keeps its identity for the star-specific error; empty sky has no
destination.

For an idle-controller GPU profile, run
`node tests/solarorbits/gallery.mjs --profile --project examples/island-gs --case moonsurface`.
The controller scope is `event:WorldZShipAutopilot.OnFixedUpdate`. The regression
harness clears `SGPU_GPU_PROFILE` so its correctness runs remain uninstrumented;
an idle profile does not measure engaged navigation or landing surveys.

These final-state tests establish input, arrival and handoff behavior. They do not
prove every intermediate frame was collision-free, and their recorded timings are
not a sustained whole-game FPS guarantee. Inspect the screenshots separately.
