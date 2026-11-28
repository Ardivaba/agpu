# anim-core handover (animation as code: engine, compiler, library)

## anim-core2 (took over 28 Nov evening; this section is current, the anim-core sections below are history)

### WRAP-UP 28 Nov 23:30 (read first)
State: tree builds (libsgpu.dylib 23:30 is newer than my last edit, comp_module.c 23:09). Nothing of mine running.
Nothing half-done. Nothing committed.
Done, verified by: tests/animation/run.mjs (compare, example, clones, ragdoll: last full run all green; perf with the
soldiers green), tests/animation/web.mjs (Chrome = native to 0.000011 in). Details in the sections below.
Still to do, in order:
1. Per-type Animate ms readable from game code (playground2's last ask: Stats.AnimateMs or in SGPU_RESULT).
2. Motion matching: precomputed feature database per rig (scene_anim at clip load), velocity + facing features,
   weights; search every N frames staggered (today brute force: GPU 1000 x 16 clips 3.1 ms, CPU 100 9.7 ms).
3. engine2's cpu_prepare fix for static readonly arrays in CpuComponents: when verified, drop the workaround note in
   docs/animation.md (engine2 said they would) and MatchCrowd.gs can go back to a table.
4. Web dev-mode (in-page translation) check needs web/build/glslang (node tools/web/build-glslang.mjs).
5. Ideas: clip lookup index, clip compression, call-site ids for the debugger.

State: tree BUILDS (node build.mjs --jobs 4; gsc builds). Nothing committed.

### Commands (one heavy job of mine at a time, through the slots: `editor-rs/tools/slot perl -e 'alarm 600; exec @ARGV' <cmd>`;
### builds that rewrite build/ through `editor-rs/tools/slot --exclusive ...`)
    node tests/animation/run.mjs                 # builds first (--no-build skips); compare + example + clones + ragdoll; exit 1 on failure
    node tests/animation/run.mjs perf --no-build # soldiers (licensed, present here): crowd, bones for everyone, motion matching
    node tools/web/build.mjs --out tests/animation/out/web-runtime --jobs 4   # private web runtime (2.5 min), then:
    node tests/animation/web.mjs                 # CPU animation in headless Chrome vs native (see "Web" below)
    ~/.dotnet/dotnet build tools/gsharp/gsc -c Release -nologo -v q -m:4      # after any tools/gsharp change

### Verified (all green at the last run)
- compare (16 probes + root probes), GPU = CPU on the last frame (0.00004 in) and over all 60 frames; inertial no-pop
  (0.63 vs 5.6 in) and convergence; two-bone IK out of reach (straight, aimed: cos 1.00000); ragdoll blend without a
  ragdoll = unchanged; in place by default (0.0000 in) vs RootMotion = true (11.81 in); Clips.Length outside Animate;
  poseOverflow reported on both back ends; motion matching finds Walk at 0.7000 s for 0.7000 on both, same frame.
- example: as before + debug request/poll = blocking read (byte-identical JSON, bones 1e-5; request 0.1 ms).
- clones: 1 + 99 foxes (engine2's GameObject.Clone), each own Animate and bones (found engine2's placement bug, fixed).
- ragdoll (seam D, with ragdoll2's export): humanoid fixture, left arm masked: limp hand falls ~21 in, head/pelvis
  0.000 in off the animation, weight 0 -> hand back to rest 0.000 in; drive 1 holds the arm (5.5 in vs limp).
- perf (M1 Pro, 88 joints): GPU 1000 Animate 1.6 ms; CPU 100 1.6 ms; bones GPU 8000 reads 0.09 ms, CPU 0.12-0.24 us a
  read; motion matching every frame over 16 clips: GPU 1000 soldiers 3.1 ms, CPU 100 soldiers 9.7 ms.
- Other suites after my edits (earlier today): scene, cpu, libraries, components (2 FAILs were the test's backslash
  paths, engine2 fixed) green; gsharp failures were mac player gaps / missing citizen.glb / a gsc cache bug: engine2 fixed.

### Built this session (mine)
- sgpu.h (additive): sg_game_anim_debug_request / _poll (comp_module.c end; comp_state adbg_*; player --anim-debug
  writes "async"). scene.h: sg_scene_anim_palette. Debug JSON "poseOverflow".
- Library: saSetup(rootMotion, poses, joints) called by the generated OnAnimate (comp_parse.c; `//@ anim ... rootmotion=1`);
  clips in place by default (_saPlaceRoot); FootPlant lift from the rest ankle height; saClipLengthOf (GPU in
  sgpu_gsharp.glsl, CPU + JS back ends); motion matching (saMotionQuery / saMotionSearch, shared code); a THIRD back
  end `SGPU_CPU_JS` (web). GPU#: AnimationAttribute.RootMotion, Clips.Length/Duration, MotionMatch, Clip.Index,
  Skeleton.ClipAt.
- Web: comp_cpu.c no longer refuses animating CPU components on the web; sgweb_anim_* exports over the anim host;
  translate.js parseGenerated keeps the library preamble and prepends it (SGPU_CPU_JS) to types that use it; sga*
  built-in signatures; lib.js sga* host (createLib({ module })), runtime.js / tools.js pass the module.
- Tests: compare probes 13-15 + RootProbe/InPlaceProbe (generated travel.gltf), clones/, ragdoll/, web.mjs,
  perf BoneReader + MatchCrowd.

### Open
- Web: WORKS. tests/animation/web.mjs (needs a private web runtime: tools/web/build.mjs --out
  tests/animation/out/web-runtime; web and native must be built from the same tree or the SPIR-V hashes differ):
  16 probes + root probes + Clips.Length in Chrome = native to 0.000011 in. Not run: the page's own translation
  (dev mode, --tools) needs web/build/glslang (node tools/web/build-glslang.mjs); same translate.js, so expected to work.
- --dump-components leaves out sgAnimScratch / sgAnimKeep / sgAnimDbg (playground2: 116 MB dumps), comp_module.c dump_json.
- Team rule since 23:00: light checks only (one build + one short run per change), suites only before a big "done".
- GPU# static readonly arrays in a CpuComponent: gsc emits `uint[16](...)` which C++ rejects (pre-existing; tables
  work on the GPU). Owner: gsc / comp_cpu.c cpu_prepare (engine2?). Documented with the function workaround.
- playground2 asks still open: game-readable per-type Animate ms (Stats.AnimateMs).
- Motion matching next steps: precomputed feature database per rig (scene_anim at clip load), velocities and
  facing in the features, weights; search every N frames staggered.
- Ideas: clip lookup index, clip compression, call-site ids for the debugger.

## anim-core (history, as anim-core left it)

State of the tree when this was written: BUILDS (node build.mjs --jobs 4; gsc builds). Nothing committed by me.
One edit is mid-flight, see "Half-done" (the ragdoll seam: built, compiles, not yet verified against a ragdoll).

## The task
"Animation as code": a component overrides `Pose Animate(Skeleton sk, float dt)`; poses are values; sample / blend /
layer / IK / inertial are function calls; the same source runs as GpuComponent, CpuComponent, MixedComponent. Pieces
1..7 are listed in the lead's brief (foundations, transitions, IK, physics as a pose source, bones for everyone +
particles, debug data, motion matching as stretch), plus docs/animation.md, examples/animation-basics,
tests/animation/run.mjs, performance numbers, web for the CPU back end.

## Commands (always under the team lock, with an alarm; one heavy process at a time)
    L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock perl -e 'alarm 600; exec @ARGV'"
    $L node build.mjs --jobs 4                                     # runtime (build.mjs got --jobs from me)
    $L ~/.dotnet/dotnet build tools/gsharp/gsc -c Release -nologo -v q -m:4      # GPU# compiler, after any tools/gsharp change
    $L node tests/animation/run.mjs                                # compare + example: 44 checks, "all passed"
    $L node tests/animation/run.mjs perf                           # needs examples/animation-playground/models (anim-game's, git-ignored)
    $L node tests/scene/run.mjs [--no-build]                       # 147 ok before my animation edits; NOT rerun since
    $L node tests/components/run.mjs                               # before: 163 ok, 2 FAIL, 111 validation errors (pre-existing); NOT rerun since
    $L node tests/cpu/run.mjs ; node tests/gsharp/run.mjs ; node tests/libraries/run.mjs     # NOT rerun since my edits
Dev helpers (tests/animation/dev/): run.sh <project> <name> [frames] [player args] (build + one headless run with
screenshot and component dump into tests/animation/out), prof.sh <project> <frames> (GPU profile scopes over 0.3 ms +
animation ones; SGPU_CPU_PROFILE=1 adds the CPU components' frame cost), show.js (prints PoseProbe dumps),
sample-debug.json (a real sg_game_anim_debug_* sample for the editor panel).

## Done and verified
- Library: shaders/components/sgpu_anim.glsl. ONE source: a GPU back end (GLSL, buffer references), a CPU back end (C++,
  under #ifdef SGPU_CPU, talks to a host table), then the shared library written in GLSL that is also C++ (no
  matrices, no swizzle arithmetic). comp_cpu.c appends it (through cpu_prepare) to game.cpp when a CPU component
  animates or reads bones / entity transforms.
- Event: a file with `SgPoseRef Animate(uint sk, float dt)` (comp_parse.c text_has_animate) gets `#define
  SG_ANIM_JOINTS/POSES`, `#include "sgpu_anim.glsl"`, `#line 1` in front, and at its end three [Buffer] fields
  (sgAnimScratch, sgAnimKeep, sgAnimDbg) plus `void OnAnimate()`. COMP_EV_ANIMATE (comp.h) is dispatched for every type
  before the OnUpdates (comp_module.c comp_pre_frame); CPU components: cpu_run calls it per instance before OnUpdate.
  `//@ anim joints=N poses=M` sizes the scratch (GPU# `[Animation(Joints=, Poses=)]`).
- Scene: scene_skin.c / scene_internal.h / sgpu_scene.glsl: SgJointInfo pad words are now nameHash, span (tin | tout
  << 16: subtree test), mirror (left/right joint by name, scene_live.c mirror_name); SgSkeleton.rig (first skeleton with
  the same joints: clips are shared between identical rigs); SgClip.nameHash, flag 4 = open loop (clip_mark_open);
  motion_gpu (SgBoneMotion per palette entry: world position, velocity); scene_anim.c = the CPU host (sg_scene_anim_*
  in scene.h). scene_mesh.c: `"clips": ["file.glb", ...]` on a mesh = animations of other files bound by joint NAME.
- GPU#: tools/gsharp/GSharp.Api/Animation.cs (Pose, Skeleton, Bone, Clip, BoneMask, RootMotion, BoneTransform, IK,
  Bones), Component.cs (virtual Animate), Attributes.cs (AnimationAttribute), Services.cs (Anim.Fade), Unit.cs
  (Animate is a root by name; emits //@ anim). shaders/components/sgpu_gsharp.glsl: saBoneWorld / saBoneVelocity /
  saBoneExists for every GPU program.
- Verified by `node tests/animation/run.mjs` (44 checks): 13 operations (sample, blend, masked layer, additive, mirror,
  inertial, two-bone, look-at, chain, springs, lock root, two-bone + pole, foot plant) agree between GPU and CPU to
  0.000018 inches; each operation does what it must (foot on target to 0.05 in ...); examples/animation-basics: paw on
  the step a physics ray found, another component reads the same frame's tail bone (identical values), contact
  sparks, the debug tree, world bones.
- Debug data (sgpu.h, agreed with polish a6e279733fca11fe0): sg_game_anim_debug_watch / _json / _skeleton_json /
  _bones, implemented at the end of comp_module.c; mac player option `--anim-debug ENTITY:FILE`. Measured: json 0.4 to
  1.0 ms, bones 0.9 ms (blocking readbacks).
- Performance (Apple M1 Pro, 88-joint soldiers, blend + layer + 2 two-bone + look-at over 2 bones):
  GPU 1000 characters: event:Crowd.OnAnimate 1.43 ms per frame. CPU 100 characters: 1.26 ms per frame, one thread.
  Whole frame for 1000 at 960x540 was 33.9 ms, of which rendering the skinned meshes three times (shadows 6.8, depth
  prepass 7.8, opaque 10.4) and module:physics.tick 7.2 ms with no bodies in the scene (told to engine? NOT yet).
  Clip files: 286 clips of anim-game's three files load in 112 ms. Memory per character on the GPU: Joints x (Poses x 48
  + 160) + 2 KB (96 joints, 8 poses: 54 KB) plus 272 B per joint of skinning buffers.
- Also done: the libraries change request in comp_gsharp.c (library code roots in the GPU# fingerprint and stamp;
  tests/libraries NOT run yet); macOS branches for tests/scene, tests/components (+ tests/components/mac_shim.h),
  tests/gsharp runner paths.

## Half-done
- Ragdoll seam (agreed with ragdoll a7c1d8dfb6d5323ae, their message has the contract): my side is IN and compiles:
  SG_SKIN_CODE = 16 flag set by the commit; sg_skin_ragdollPose (SgRagdollBone per palette entry, THEY write per tick,
  position.w = 1 for a simulated part) and sg_skin_animTarget (mat4, I write: joints of animation alone); skin table is
  160 bytes; saRagdoll(mask, w) reads ragdollPose, writes each joint's weight to SgBoneMotion.velocity.w; a ragdoll that
  Animate does not blend takes the whole body (saEnd). STILL TO DO for them: (a) add `motion`, `ragdoll_pose`,
  `anim_target` sg_buffer* to sg_scene_skin_gpu (scene.h) and fill them in sg_scene_get_skin_gpu (scene_skin.c);
  (b) `pose.Ragdoll(mask, weight, drive)`: a third argument written to SgBoneMotion.position.w (0 = limp, 0..1 = drive
  strength; 0 when Animate never calls it): saRagdoll + _saRagdollWeight + the commit (it writes position.w = 1.0
  today) + Animation.cs; (c) tell ragdoll the names are in. Nothing of this is verified with a real ragdoll: their
  export does not write the buffer yet, and the soldiers' ragdoll has no arm parts until their generator fix.
- tests/animation/run.mjs was running (build + tests) when this was written, after the ragdoll seam edit: check it
  still says "all passed".

## Next, in order
1. Finish the ragdoll seam items (a) (b) (c) above; rerun tests/animation, then tests/scene, tests/cpu, tests/gsharp,
   tests/components, tests/libraries and compare with the "before" numbers above.
2. docs/animation.md (not started): the model, the in-place rule and `Copy()`, the API with small examples, CPU vs GPU
   differences (CPU: no physics, no ragdoll, entity transforms from the scene's CPU copy, bones of CPU-animated
   entities only; GPU readers of a CPU-animated entity see it a frame late), limits (Joints, Poses, 63 debug calls),
   bones for everyone and the order of passes, debug data, performance numbers. Add a README to
   examples/animation-basics and a pointer in docs/gsharp.md and src/components/README.md.
3. Status line in editor-rs/CONTRACT.md (none written yet).
4. Web: the library's CPU back end is C++; the web path translates game.cpp to JS (web/playground/cpu/translate.js +
   lib.js) and will not understand it. Needed: a JS back end in lib.js and a guard so the translator skips the C++
   section. GPU components that animate should work on the web if spvweb handles the shader (untested).
5. A CPU path for bones of GPU-animated entities (async readback) if wanted; today documented as not available.
6. Stretch: motion matching (GPU brute force over a feature buffer built at load).
7. Ideas not done: clip lookup index (saClip scans the clip table per call: 322 clips cost nothing measurable at 1000
   characters, 1.43 ms total), clip compression, call-site ids for the debugger, named custom masks from data.

## Decisions and why
- Pose operations write into their first operand (bump-allocated scratch poses, no liveness analysis in gsc); Sample /
  Rest / Current / Copy take a new one. Approved by the lead; must be explained in the docs.
- Clip and bone names are FNV-1a hashes resolved at run time against GPU tables (the SG_CLIP_ defines do not cover
  separate clip files).
- Debug recording is always on (8 words per call into the instance's record), no flag.
- The CPU host lives in the scene module (scene_anim.c); the dylib gets it through `sgcpu_set_anim_host` (dlsym), so
  the CPU frame struct (136 bytes, shared with the web) did not change.
- Component positions are world inches (s&box axes) at the API; the library works in model metres inside.

## Traps
- /usr/bin/perl and lockf strip DYLD_* variables: the C test runners set DYLD_FALLBACK_LIBRARY_PATH inside node.
- `external` is a reserved word in GLSL; C++ struct construction `T(a, b)` needs constructors (Apple clang 15): the
  library defines its structs twice (#ifndef SGPU_CPU / #else).
- Internal joint order is by depth (parents first), not the glTF order: find joints by name.
- IK.Chain's `length` counts the bones above the tip that turn (3 from a tail tip reaches the hips).
- The headless player needs `--dt 0.016666` for deterministic frame deltas (Animate runs per frame).
- Long commands get moved to the background by the harness; wait for them before starting another heavy one.

## Who
lead = main; anim-game adcfdf8a99f0945e2 (first user: examples/animation-playground, sent them the API list);
polish a6e279733fca11fe0 (debug panel: shape agreed, symbols delivered); ragdoll a7c1d8dfb6d5323ae (seam above);
engine a113902917ac52e0e (other person in src/: file ownership sent; they want to talk about cloning skinned
entities from GPU# and comp_cpu.c transform write-back); importers a078e914d4755e24a (not contacted: the .glb needs
are in my message to anim-game: 4 influences, joints <= Joints attribute, clips as named glTF animations at 30 fps,
separate clip files with the same joint names, metres +Y up, root motion left in the root joint).
