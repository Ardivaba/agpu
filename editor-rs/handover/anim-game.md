# anim-game handover (examples/animation-playground)

## playground2 (took over from anim-game, 28 Nov 20:00; wrap-up 28 Nov 23:50)

Working copies: `<scratch>/dev` = the shipped project as of the last sync (Code, scene.json, lab.json, project.json,
tools/make-lab.mjs, ragdoll/), `<scratch>/probe` = dev + treadmill scenes (walkfront / walkside / lookside via
`<scratch>/p2/mkprobe.mjs`, `mklook.mjs`). Helpers in `<scratch>/p2/`: `shot.sh <project> <scene> <frames> "<input>" <name>`
(one locked headless run, dump + screenshot), `strip.sh <project> <name>` (the player in W A S D and diagonals, one run
each, montage), `phase.mjs <clips.glb> <prefix>` (foot-contact phase per clip by FK). The test takes `--project DIR`.
The mac player has no `--screenshots` (one picture per run).

Done and shipped (the shipped project == `<scratch>/dev`; full test: see the sync log):
- Bounce: clips sampled with their root motion carried meshes 70 in off their capsules; root locked everywhere (and
  anim-core2 made in-place the runtime default). Test: Drift < 20 in, reversals < 0.5 / s, idle player put.
- Lean / "looks down": the player's look-at chased the camera's aim behind / beside him over 4 bones. Now head + neck,
  60 deg, weight 1 within 55 deg of the facing, 0 past 100, pitch clamped; lean <= 8 deg over two bones; foot rays
  count only static bodies. Test stop "dirs" (8 directions): side / back < 10, forward < 22, turn < 24, look < 65.
- Pose API everywhere, heading-keyed inertial, ClipName[] clip tables, sprint-past look-after, drill yard (ramp turned
  the right way), two squads (V; panel shows "V: try the CPU" until measured; wall-clock frame time is vsync-capped).
- Cloning: scene.json has the ten; Playground.Spawn clones up to MaxCrowd 1000 from them (tag = batch * 16 + source;
  Soldier.OnStart works out Index and Spot). crowd.json removed (make-scene --crowd-scene still writes it): 1000 cloned
  24.9 ms vs 25.7 ms from the file.
- ragdoll2's lab merged as scene "lab" (M; M there comes back), substeps 4, Model.Ragdoll(impulse, point),
  ragdoll/sidekick.json wired by make-scene.

- Knock / Settle / GetUp in Soldier (momentum tiers, ragdoll at the contact point, down until at rest, up front /
  back); emote lengths from Clips.Duration; BoneTrail.gs (another component reading the player's bones). Each checked
  with one headless run (3 down and back up out of 4 crates; trail picture p2/trail150.png).
- Sound (ElevenLabs): prompts in tools/sounds.json; `node tools/make-sounds.mjs` generates sounds/ (git-ignored:
  ElevenLabs' terms), writes project.json's sound list and Code/Sfx.gs (tracked). Played: footsteps from the IK
  plants by surface (player, and crowd soldiers Index < 60 within 400 in of the camera), throw whoosh, crate on the
  ground / on bodies, body thuds, a crowd reaction per emote kind, ambience loop (ogg), BoneTrail sparks. Capture to
  listen to: <scratch>/p2/playground-sound.wav (8 s: 200 soldiers, cheer, 3 crates, taunt, sprint over the yard).

STILL TO DO (in order):
1. Check the project without sounds/ (a fresh clone): expected silent with one "[sgpu audio] ... wasn't found" line
   per file, not one line in all; maybe make-sounds should leave the list out when the files are absent.
2. Footsteps for more of the crowd without flooding: footsteps of ~200 soldiers within 900 in silenced the WHOLE mix
   after 3.5 s (ambience too) in a headless capture; a per-frame budget in Playground, nearest first; tell the audio
   owner (repro: Soldier.Step gate at 900 in, 200 soldiers, 480 frames with --audio-capture).
3. Tour stops for the lab and the sprint trails; bone overlay (B) for clones; drop the no-op .LockRoot() calls.
4. Per-squad Animate cost on screen when anim-core2 adds Stats.AnimateMs; 16 deg side tilt on the stairs (by eye).
5. README: a sound section (make-sounds) and fresh numbers; full test once more.

Owner of: `examples/animation-playground/` (project, tools, README), `tests/animation-playground/run.mjs`.
Task: turn the four Synty packs in ~/Downloads into engine content and build a fun animation showcase on anim-core's
pose API ("animation as code"). Lead = "main". Read first: `examples/animation-playground/README.md`, then this file.

## State at the time of writing (28 Nov, evening)

WORKING COPY WARNING. The developer has the shipped project open in his editor; every write to
`examples/animation-playground/Code/*.gs` or the scene files hot-reloads his game. I therefore develop in a scratch
copy and copy files into the shipped project only when a change runs clean headless:
`<scratch>/dev` = /private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/dev
(project.json, Code/, scene.json, crowd.json, `models` symlinked to the shipped project's models). If the scratchpad is
gone: `mkdir dev && cp -R project.json Code scene.json crowd.json dev/ && ln -s <shipped>/models dev/models`, and
`node tools/make-scene.mjs --out dev` writes scenes (and Code/MarcherCpu.gs) there.
The "Sync log" at the end says what has been copied into the shipped project; anything not listed there is older in
the shipped copy.

### Done and verified

- Content (`tools/build-assets.mjs`): 20 characters (6 ready ScifiSoldier, 4 bare HumanSpecies, 10 mixes assembled
  from the package's modular part FBXs through importers' `models.convert` with `parts`), one 88-joint Sidekick rig
  identical in all; 322 clips (locomotion 91, idles 165, emotes 66) as `models/clips/{locomotion,idles,emotes}.glb`
  with root motion on "root"; `models/clips.json` catalogue; `Code/ClipCatalog.gs` (ignored). All of `models/` is
  git-ignored (.gitignore lines added). Verify: `node examples/animation-playground/tools/build-assets.mjs --check`
  (exit 0 = every FBX converted) and a full run (about 40 s with the Blender cache present; under the build lock).
  Needs Blender 4 (FBX clips; cache in models/.cache/clips) and
  libraries/agpu-importers-common/Editor/python/.venv (mixes; `--no-mixes` skips them).
- Project: `Code/Soldier.gs` (player + crowd, pose API: Legs / Gait blend with a shared stride, layered acts,
  inertial, lean, flinch, look-at, ragdoll knock-down, bone particles), `Playground.gs` (director, HUD, emotes, tour,
  crate throwing), `OrbitCamera.gs`, `Crate.gs`. Two scenes: `scene.json` (10 soldiers, default) and `crowd.json`
  (1000), both written by `tools/make-scene.mjs`.
- Test: `lockf -k editor-rs/.build.lock perl -e 'alarm 580; exec @ARGV' node tests/animation-playground/run.mjs`
  (5 stops; feet-on-ground and crate checks from `--dump-components`). Its last full pass was BEFORE the pose-API
  port; rerun after syncing.

### Half-done (in the scratch copy, not all in the shipped project)

- Foot IK + ground following (`Soldier.Tread`, `Soldier.Plant`, rays, `LockRoot` on gait and act poses), the tour
  routed over the drill yard (Soldier.Steer's tour block, OrbitCamera's tour block): in `<scratch>/dev/Code`, runs
  clean headless; shots `<scratch>/stairs300.png`, `tour250.png`. Until the sync log says otherwise the shipped
  Soldier.gs lacks `.LockRoot()` on the gait pose: walking soldiers lurch forward by the clip's root motion. Fix =
  copy dev/Code/Soldier.gs and OrbitCamera.gs over.
- Drill yard (steps, deck, ramp, slabs) and drill squads (CPU vs GPU): `tools/make-scene.mjs` in the shipped project
  already generates them and REQUIRES `Code/MarcherGpu.gs` (it writes `Code/MarcherCpu.gs` from it). MarcherGpu.gs is
  drafted (copy next to this file: `anim-game.MarcherGpu.gs.draft`), not compiled yet, not in the shipped Code/.
  Until it is there, `node tools/make-scene.mjs` throws. Remaining: copy it into dev/Code, `make-scene --out dev`,
  run, fix compile errors (unknown: whether a CpuComponent may call `Players.Input( Players.Local ).KeyPressed`;
  fallback `Input.Pressed( "..." )`), then add to Playground.gs: `[Property] int Squad`, `[State] int SquadOn`
  toggled by V and a HUD line "Drill squad: GPU / CPU (V)".
- "Show bones" toggle does nothing yet: plan = dots along bone segments in Playground.OnUpdate with
  `Bones.World( soldier.GameObject, "name" )` + `Ui.WorldToScreen` + `Ui.Fill` for the player and the nearest soldiers.
- README: the feature table already describes foot IK, squads and the yard; the "Numbers" section is from before the
  pose API (re-measure 10 / 200 / 1000: last seen 9.8 ms for 11 soldiers at 1600x800, 13.7 ms for 201 at 1280x720).

### Next, in order

1. Finish Marcher (above) and the bone overlay, copy dev -> shipped (Code/*.gs, project.json, then
   `node tools/make-scene.mjs` in the shipped project), run the test, look at the tour screenshots for feet on the
   ground and contact shadows, update README numbers, Status line in CONTRACT.md, message the lead with a picture.
2. Tell ragdoll-feel (a547e65820c162e29) "Soldier.gs is quiet": they take over the ragdoll parts of Soldier.gs
   (OnCollisionStart from the `hard < 160` line, the `Mode == Down` block) and will add `ragdoll/sidekick.json`
   (make-scene already wires it when the file exists), a `lab` scene and `Code/RagdollLab.gs`. Take their edits into
   the scratch copy before any further sync.
3. Feedback for anim-core (a6313bc72ea5ecb3a), collected, not all sent yet: clips' root motion plays unless
   `LockRoot()` is called (a trap: my soldiers lurched); `IK.FootPlant` leaves the ankle exactly at the hit height
   (dump: FootAbove 0.0 against 3 in at rest), so the sole may sink; gameplay code cannot ask a clip's length (no
   Skeleton outside Animate): act durations are hard-coded; `sk.Clip("literal")` cannot take a computed name, so
   clip tables are if-chains; the Poses budget (12 here) is easy to exceed without a message; cost: 201 soldiers went
   from 9 ms to about 14 ms GPU with Animate (not profiled).
4. Asset-source integration (`assets.lock`; teammates sources a189ec93d2c89528a / importers a078e914d4755e24a): not
   started. Switching the clip conversion from Blender to importers' ufbx route (`.clips.glb`, `clipRename`) would
   remove the Blender dependency; my bake step reads world rotations by bone name, so it should take their files.
5. From the brief, not started: near-miss flinch, partial ragdoll (`pose.Ragdoll(mask, w)`, with ragdoll-feel),
   Synty props for the arena (owned Frontier models are under examples/frontier/models), feminine takes
   (`--feminine`), LOD for thousands.

## Decisions and why

- One skeleton = the ready characters' 88 joints (armature minus ik_*, *Proc_*, *_proportion_*, _dyn_ folded): every
  clip plays on every character by joint name; mixes are re-bound to it by name in build-assets.mjs.
- Clips are baked as world rotations against ONE bind (the pack's A_MOD_BL_TPose_Neut): many pack FBXs have no bind
  pose and Blender uses a clip frame for it.
- Root motion is kept on "root" (one clip per in-place / _RM pair); soldiers move by velocity and lock the root.
- 10 soldiers by default (the developer's request), 1000 in crowd.json: no runtime spawning of skinned entities today.
- project.json's first scene key is literally "scene.json": SG_CLIP_ / SG_JOINT_ defines are only generated when
  sgpu.scene is a file path (engine a113902917ac52e0e knows).
- Soldiers are moved with `Rigidbody.SetKinematicTarget( Feet, rot )`, not `Model.Move` (it doubles a body's
  "center": soldiers floated 0.9 m; engine knows). The ground is a slab mesh with a matching box body (a body
  "center" moves the visual).
- The models face glTF +Z = GPU# -X: `ModelYaw = 180` in Soldier / Marcher.

## Traps

- The built player's `--help` is stale: `--dump-components FILE` works; `--screenshots DIR` did not in the old build.
- Heavy runs only through `lockf -k editor-rs/.build.lock perl -e 'alarm N; exec @ARGV' ...`; long ones get moved to
  the background by the harness: wait for them, never start a second player.
- Do not open editor windows next to the developer's (shoot.py reported agpu-editor frontmost once).
- GPU# strings hold 128 characters; a clip / bone name must be a literal at the call.
- A shell command whose text trips the developer's global guard hook is refused whole (a long heredoc did): write
  files with the editor tool instead.

## Where things are

- Screenshots: `examples/animation-playground/out/` (git-ignored): sheet.png (10 characters), n1000.png, ten.png,
  ground.png (feet contact), pose1.png; the tests' in `tests/animation-playground/out/`.
- Scratch: `<scratch>/dev` (working copy), `<scratch>/stage/MarcherGpu.gs`, `<scratch>/probe.mjs`, `ibm.mjs`,
  `diff.mjs` (glb inspection helpers); the packs' file listings there are not for the repository.

## Who

lead = main; anim-core a6313bc72ea5ecb3a (pose API); importers a078e914d4755e24a (FBX parts / clips);
sources a189ec93d2c89528a (asset sources, not yet contacted); engine a113902917ac52e0e (runtime fixes);
scene a7c7f6d498ed78781 (editor Scene view perf on this project); polish a6e279733fca11fe0 (editor animation
debugger, will test here); ragdoll-feel a547e65820c162e29 (ragdoll parts of Soldier.gs, lab scene).

## Sync log (scratch -> shipped)

- 19:40 the first pose-API Soldier.gs (without LockRoot, without foot IK) is in the shipped Code/.
- 20:17 playground2: Code/Soldier.gs (dev = root locked on every clip, foot IK, Watch) copied to the shipped project.
- 20:38 playground2: dev -> shipped: Code/{Soldier,Playground,OrbitCamera,MarcherGpu}.gs, component-ids.json (MarcherCpu 4, MarcherGpu 5), then make-scene in the shipped project (drill yard with the ramp now turned the right way, two squads, MarcherCpu.gs). Shipped == dev.
- 20:48 playground2: Soldier.gs (ClipName tables, sprint-past look-after) and Playground.gs (squad line) to shipped.
- 22:06 playground2: look-at / lean fix + probes + Ragdoll(impulse, point) + static-only foot rays: Code/{Soldier,Playground,OrbitCamera}.gs and substeps 4 to shipped (scenes unchanged).
- 22:47 playground2: one scene (clones up to 1000), crowd.json removed, ragdoll lab merged (lab.json, RagdollLab / LabSoldier / LabCrate by ragdoll2, tools/make-lab.mjs), sidekick ragdoll wired, M = lab. <scratch>/dev is now this (old dev in dev.old).
- 23:20 playground2: panels fit (lab labels shortened, playground panel 1044 tall), scenes regenerated with ragdoll2's new sidekick.json.
- 23:23 playground2: Soldier.gs with ragdoll2's Knock / Settle / GetUp (momentum tiers, down until at rest, up front / back with the faint clip's end) and act lengths from Clips.Duration.
- 23:24 playground2: BoneTrail.gs (another component reading the player's bones: hand ribbons, sprint sparks), scene regenerated.
