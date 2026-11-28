# Handover: ragdoll-feel (agent a547e65820c162e29)

Job: what a good ragdoll is, the measuring, the authored Sidekick ragdoll, tuning, and the feel work in
examples/animation-playground. The developer's complaint: soldiers knocked down by crates "fold inside each other /
have no constraints". Lead = main. Pair: **ragdoll** (a7c1d8dfb6d5323ae) fixes the engine (joint solver, description
format, drives, self-collision). **anim-game** (adcfdf8a99f0945e2) owns the playground; **anim-core**
(a6313bc72ea5ecb3a) the animation runtime. Nothing of mine leaves the build broken: I do not edit src/, shaders/, include/.

## Done (28 Nov)

- `docs/ragdolls.md`: the guide (parts, Dempster masses, joint reference table in the engine's terms, tuning values,
  switch / hit tiers / get-up, failure modes, the acceptance list, sources). Section 5's tiers and get-up are a design,
  not yet built.
- `tools/ragdoll/humanoid-ragdoll.mjs`: writes a ragdoll description for a humanoid .glb (16 parts, capsules fitted
  to the skinned mesh, masses, hinge knees / elbows / ankles, tilted elliptical cones). Verify:
  `M=examples/animation-playground/models/soldiers; node tools/ragdoll/humanoid-ragdoll.mjs $M/ScifiSoldier_0[1-6].glb $M/HumanSpecies_0[1-4].glb --print`
  (16 parts, 15 joints, 80 kg). `--legacy` writes today's parser's format (ball + swing, hinge + twistMin / twistMax);
  without it the new format ragdoll is adding ("cone" swingY / swingZ, "hinge" min / max, "friction" N m).
  It is also a module (build, readCharacter, JOINTS, PARTS) used by the scoring.
- `tests/ragdoll/scenarios.mjs` (the scenario set: drops, pushes x3 directions x3 strengths, crate at head / chest /
  leg, stairs, hang, pile of ten), `tests/ragdoll/score.mjs` (runs them through ragdoll's `lib.mjs` / `ragdoll_probe.c`,
  measures the RENDERED skeleton's joint angles against the reference table, writes
  `tests/ragdoll/out/<label>/scores.md|json`, a contact sheet `<scenario>.png` and CSVs per scenario),
  `tests/ragdoll/sheet.mjs` (PNG contact sheets, pure Node). lib.mjs, ragdoll_probe.c, baseline.mjs, fixture/ are ragdoll's.
  Run (always under the lock, at most ~12 scenarios per 420 s):
  `lockf -k editor-rs/.build.lock perl -e 'alarm 420; exec @ARGV' node tests/ragdoll/score.mjs --generated drop-tpose drop-run`
  then `node tests/ragdoll/score.mjs --generated --no-run` prints the whole table again without running.
  `RAG_DEBUG_TICK=10 node tests/ragdoll/score.mjs --generated --no-run drop-run` prints the reference angles at a tick
  (used to validate the math: T-pose gives knees 6, elbows 4; the run clip gives elbows 93 / 117, knees 30 / 40, all positive = flexion).
- Baseline of today's engine (generated ragdoll, label "generated"): first two rows: drop-tpose hyperextension 35 deg,
  cone 104 deg over, self-penetration 20 cm, 11 parts (no arms); drop-run 70 deg. The rest of the table is being
  produced (see tests/ragdoll/out/generated/scores.md); contact sheets tests/ragdoll/out/generated/*.png.

## Findings so far

- The generator gives the Sidekick rig 11 parts and NO arms (it skips everything under clavicle_*): arms keep the
  animation while the body falls. Pelvis is a 3 kg sphere that takes the whole crate impulse (137 N s -> 44 m/s).
  Ball joints with symmetric cones from the T-pose, limits are weak penalties, no self-collision, 2 substeps.
- No lying-to-standing clip exists in the three packs (models/clips.json). Candidates for a get-up:
  EMOT_Sad_MelodramaticFaint (falls and stands up inside one 5 s clip: use its second half), IDL_Pray_Kneeling_Exit,
  BL_Crouch_ToStand, BL_Land_IdleHard.
- joints.csv of the harness was empty in my runs (gap column 0): told ragdoll (probably the event budget with bones on).

## Agreed with teammates

- ragdoll: format = "hinge" min / max about frame Z; "cone" swingY / swingZ + twistMin / twistMax about frame X;
  angles = frame2 relative to frame1 (zero where they coincide, so no reference field); "friction" = max torque N m;
  drive = driveFrequency (Hz) / driveDamping (ratio) / driveMaxTorque + GLSL sgRagdollDrive(slot, strength [, part]);
  per-part kinematic follow for partial ragdolls; accumulated warm-started limits; self-collision with automatic
  bind-overlap exclusion + "noCollide"; impulse at point with torque; angular start velocities; part body getters.
  Acceptance bound I hold: limit violation under 5 deg in motion, 2 at rest.
- anim-game: make-scene.mjs already reads `examples/animation-playground/ragdoll/sidekick.json` when it exists (top
  level "ragdolls": {"sidekick"} + "ragdoll": "sidekick" on every soldier); project.json sgpu.physics is mine to
  change (substeps 4); the ragdoll parts of Code/Soldier.gs are mine (OnCollisionStart from `hard < 160` down, the
  `Mode == Down` block) AFTER their "quiet" message; the developer has the shipped project open and every write
  hot-reloads his game, so write there only finished things. Lab = my own lab.json + Code/RagdollLab.gs + own
  generator, add "lab": "lab.json" to sgpu.scenes keeping "scene.json" first. Pose API: sk.Current(),
  pose.Ragdoll(mask, w) (unverified), pose.Layer(over, sk.Mask("spine_01"), w), pose.Inertial(key, halfLife).

## Next, in order

1. Finish the baseline table + look at every contact sheet; send numbers and pictures to lead and ragdoll.
2. When ragdoll's new parser lands: write `examples/animation-playground/ragdoll/sidekick.json` (tool above, the six
   ScifiSoldier + four HumanSpecies glbs), run `score.mjs --authored <file> --label authored`, tune (friction torques,
   damping, limits), run make-scene.mjs, set substeps 4.
3. Soldier.gs: Knock (impulse tiers, hit at the contact point), Settle (speed-based), GetUp (front / back, inertial blend).
4. Ragdoll lab scene + component; 20 to 30 s capture.
5. Final before / after table, sheets, list of what still looks wrong.

## Traps

- Heavy runs only through `lockf -k editor-rs/.build.lock perl -e 'alarm 420; exec @ARGV' ...`; a scenario takes ~27 s.
- Model files are licensed and git-ignored; the harness symlinks them, never copies. tests/ragdoll/out/ holds
  screenshots of licensed characters: it must stay untracked.
- Scratch files worth nothing: scratchpad skel.mjs / measure.mjs (superseded by the tool).
