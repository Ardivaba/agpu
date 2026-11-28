# Handover: ragdoll (engine ragdoll physics)

Agent **ragdoll** = a7c1d8dfb6d5323ae. Pair: **ragdoll-feel** = a547e65820c162e29 (scenarios, limit table, authored
Sidekick description `tools/ragdoll/humanoid-ragdoll.mjs`, score / contact sheets). Others: **anim-core** =
a6313bc72ea5ecb3a (partial ragdoll contract, below), **engine** = a113902917ac52e0e (build, physics.c destroy path),
**anim-game** = adcfdf8a99f0945e2 (owner of examples/animation-playground), lead = "main".

## LEAD NOTE, 28 Nov late evening (read before the block below)

The ragdoll agent stopped at a usage limit mid step A and cannot be resumed. State found by the lead: the tree BUILT
and ran, but (1) tests/demolition failed: the bridge collapsed by itself (welds holding 64 of 112, a piece 7 m away)
and the tower drifted (welds 142 of 384): the new joint solver breaks or weakens ordinary welded joints; (2) the
ragdoll was not better: base-drop-2sub gave max violation 60.9 deg and 60.5 deg AT REST (joint 0->1, pelvis), gap
7.2 cm, never at rest; picture tests/ragdoll/out/base-drop-2sub/shot-07-0300.png shows a folded heap.

So the lead BACKED OUT step A: shaders/physics/*, src/physics/physics_ragdoll.c and the four ragdoll hunks of
src/physics/physics.c are back at HEAD (2ce1979); the engine teammate's hunks in physics.c (kernels_cancel, dladdr
module_dir) are kept; include/sgpu.h keeps the appended sg_ragdoll_* fields (unused for now, harmless). After the
back-out: demolition all 9 ok; the build is consistent.

Everything of step A is preserved in handover/ragdoll-step-a/: physics-and-ragdoll.patch (shaders/physics +
physics_ragdoll.c, against HEAD), physics.c.ragdoll-hunks.patch, physics.c.full.patch, sgpu.h.full.patch, and full
copies of every touched file under files/. To resume: `git apply editor-rs/handover/ragdoll-step-a/physics-and-ragdoll.patch
editor-rs/handover/ragdoll-step-a/physics.c.ragdoll-hunks.patch`, then fix the weld regression (run tests/demolition
after every solver change: "stands bridge" / "stands tower" must hold all welds) and the pelvis-joint violation
before anything else. tests/ragdoll/ (harness) is untouched and works with either layout.

## STATE OF THE TREE (as the ragdoll agent left it; superseded by the lead note above) (update this block first)

**MID-EDIT, 28 Nov: the physics kernels and physics_ragdoll.c are inconsistent until step "A" below is finished.**
Done so far in step A (uncommitted):
- `shaders/physics/physics_layout.h`: JOINT_FLOATS 32 -> 64, new JO_FLAGS .. JO_ACC_DRIVE, SGP_JOINT_HINGE,
  SGP_CMD_JOINT_PARAMS = 18 (+ SGP_JOINT_SET_* bits), BO_RAGMASK (= the kinematic-target rotation words, reused by
  ragdoll parts), RGT_WORDS4 2 -> 4, RGP_WORDS4 5 -> 6, RGJ_WORDS4 5 -> 8, RG_LOCAL_KICK.
- `shaders/physics/physics_solver.hlsli`: SolveJointBiased(j, biased, warm) rewritten (accumulated impulses, warm
  start, speculative limit rows JointLimitRow, hinge = two locked swing rows, elliptical cone, twist limits, friction
  torque, drive). SolveJoint reads warm from Push.u.z.
- `shaders/physics/physics.hlsl`: FusedJoints(t, biased, warm); joints are solved inside every iteration before the
  contacts (GsFusedBias / GsFusedRelax); ragdoll pair filter uses BO_RAGMASK instead of parent / sibling.
- `shaders/physics/physics_cmd.hlsli`: InitJoint defaults (drive scale 1, target identity), SGP_CMD_JOINT_PARAMS
  (phase ADD, placed before the body checks), SET_FILTER with a.w > 0.5 also writes BO_RAGMASK.
- `src/physics/physics.c`: record_joints(p, cmd, use_bias, warm) called per iteration in the Jacobi and graph-colour
  paths; host joint upload sets JO_DRIVE_SCALE / JO_TARGET.w.
STILL TO DO before the build is consistent (step A):
- `shaders/physics/physics_ragdoll.hlsli`: RgSpawn must read the 8-word joint record and the 6-word part record, emit
  one SGP_CMD_JOINT_PARAMS per joint (reserve np*3 + nj*2 + ...), pass the mask in SET_FILTER (a.y, a.z, a.w = 1),
  spread a pointless impulse over all parts by mass (RG_LOCAL_KICK), tracking records are 4 words (rotation + angular
  velocity; RagdollTrack must write them, RgSpawn use them).
- `src/physics/physics_ragdoll.c`: rg_joint_src gets swing_z, friction, drive_hz, drive_zeta, drive_max; JSON keys
  "cone" (swingY, swingZ), "hinge" ("min", "max" as well as twistMin / twistMax), "friction", "driveFrequency",
  "driveDamping", "driveMaxTorque", desc "noCollide": [[a, b], ...]; rg_compile writes the 8-word joint record
  (hinge: flags = SGP_JOINT_HINGE, swing 0, twist range = hinge range; fixed: hinge + min = max = 0) and the 6-word
  part record with the no-collide mask (jointed pairs + pairs overlapping in the bind pose + listed pairs);
  src_hash must cover the new fields; slot_stride4 follows RGT_WORDS4 by itself.
- `shaders/physics/sgpu_physics.glsl`: SG_JOINT_FLOATS 64 (tests/physics/run.mjs cross-checks it), SG_PHYS_CMD_JOINT_PARAMS,
  helpers. `include/sgpu.h`: APPEND to sg_ragdoll_joint: `float swing_z; float friction_torque; float drive_frequency,
  drive_damping, drive_max_torque;` and to sg_ragdoll_desc: `const uint32_t* no_collide; uint32_t no_collide_count;`
  (pairs of part indices). Nothing else in sgpu.h changes; structs are size-prefixed (sg_abi_widen), old callers work.
- tests/ragdoll/lib.mjs probe reads joint words by offset (16..19 limits, 25 user): add 27 flags / 28 swingZ so the
  violation of hinges and ellipses is exact.
Then: `lockf -k editor-rs/.build.lock perl -e 'alarm 600; exec @ARGV' node build.mjs --jobs 4`, then the baseline.
If you must back out instead: `git diff -- shaders/physics src/physics` is all of it (plus tests/ragdoll, new).

## Diagnosis (measured; the developer: "bones fold inside each other, feels like no constraints")

Generator dump of the Sidekick rig (SGPU_RAGDOLL_DEBUG=1 on examples/animation-playground): 88 joints -> 11 parts,
NO ARMS: SKIP_KEYS has "clav" and everything below a skipped joint is skipped, so the arms keep playing the animation
through everything. Every joint is a ball with a symmetric cone about the bind direction (knee 75 deg any direction).
Self-collision off. Pelvis = 3.1 kg sphere and takes the whole hit (showcase: up to 5400 inch units = 137 N s -> 44 m/s).
Skeleton "height" is the T-pose arm span. Solver: one biased + one relax joint pass per substep, no accumulated
impulse, no warm start; the showcase sets "substeps": 2.
Baseline numbers (`node tests/ragdoll/baseline.mjs`, before any change): max limit violation / at rest, max anchor
gap / at rest, max self depth, rest time:
- base-hit-2sub: 119.8 deg / 2.1, 12.5 cm / 2.0 cm, 22 cm, 1.5 s
- base-hit-4sub: 44.5 / 1.5, 5.5 / 0.8 cm, 19 cm, 2.4 s
- base-drop-2sub: 140.2 / 7.3, 19.4 / 1.6 cm, 19.5 cm, 3.1 s
- base-stop (capsule body, stop with 0.7 s fade): 70 / 10.2, 11.7 / 2.6 cm, 20.7 cm. No double centre offset: the
  instance stays on the ragdoll through the fade and goes to the capsule at the fade's last tick.
No NaN, no energy gain. GPU frame 3.6 ms.

## Plan

A. Joint solver + record layout (in progress, above). Acceptance (ragdoll-feel's bound): limit violation < 5 deg in
   motion, < 2 at rest; gap < 1 cm.
B. Ragdoll: self-collision on for generated ragdolls with the mask; impulse spreading; angular start velocities.
C. Generator by structure (prototype offline in Python first: tests/ragdoll/glbskel.py dumps a .glb skeleton):
   find pelvis / spine chain / head / two arm chains / two leg chains by topology + names, 15-17 parts, capsules /
   boxes fitted to skinned vertices, human mass fractions, hinge knees / elbows (axis from the limb plane, mirrored),
   cones for hip / shoulder / spine / neck from ragdoll-feel's table (tools/ragdoll/humanoid-ragdoll.mjs TABLE).
D. Partial ragdoll with anim-core (contract agreed): skin flag SG_SKIN_CODE = 16 (Animate owns the palette: my
   RagdollExport must not write sg_skin_joints / pose for those), I write `sg_skin_ragdollPose` (SgRagdollBone
   { vec4 position (w = 1: simulated / driven), vec4 rotation }, model space, per palette entry) each tick; I read
   `sg_skin_animTarget` (mat4 per palette entry: the pose animation alone gives) for drive targets and kinematic
   parts, and SgBoneMotion.velocity.w = per-joint ragdoll weight (0 = kinematic part), position.w = drive strength.
   anim-core adds the buffers to sg_scene_skin_gpu and tells me. Kinematic parts: drive by velocity (BO_RAGMASK
   reuses the kinematic-target words, so no SET_KINEMATIC on parts).
E. Pool limits as project settings with clear errors, 100-soldier timing, CCD / max depenetration for parts.
F. tests/ragdoll/run.mjs regression (fixture humanoid .glb generated by a script into tests/ragdoll/fixture/, skips
   the soldier when the models are absent), README "Ragdolls" section, CONTRACT.md Status.

## Harness (works)

tests/ragdoll/lib.mjs (scenario -> project in tests/ragdoll/out/<name>, probe pass, CSVs; documented at its top),
ragdoll_probe.c (driver against build/libsgpu.dylib, built by lib.mjs on demand with cc), baseline.mjs.
Run: `lockf -k editor-rs/.build.lock perl -e 'alarm 420; exec @ARGV' node tests/ragdoll/baseline.mjs [name]`.
ragdoll-feel adds scenarios.mjs / score.mjs / sheet.mjs next to it and does not edit lib.mjs / ragdoll_probe.c.

## Traps

- The machine's lock is busy: a run can wait minutes. lockf / perl strip DYLD_ variables (lib.mjs sets
  DYLD_FALLBACK_LIBRARY_PATH itself for the driver).
- Kernels compile from shaders/physics/physics.hlsl through dxc at the first run after an edit (about 25 s to minutes),
  cached by source hash; C and sgpu_physics.glsl changes need `node build.mjs --jobs 4`.
- The soldier .glb files no longer carry clips: scenario `clips: ["locomotion"]` links models/clips.
- CMD phases: a new command op >= SGP_CMD_RAGDOLL is ignored by CmdPhase unless listed (JOINT_PARAMS is).
