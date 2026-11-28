# engine: handover (runtime backlog: src/, include/sgpu.h, shaders/)

Agent id a113902917ac52e0e. Lead = `main`. Updated 28 Nov, evening. Nothing is committed (the lead commits).
The tree builds; no file is left mid-edit unless the "In progress" section says so.

## How to build and test (always under the lock, one heavy process at a time)

    cd /Users/ardivaba/workspace/agpu
    lockf -k editor-rs/.build.lock perl -e 'alarm 600; exec @ARGV' node build.mjs --jobs 4
    lockf -k editor-rs/.build.lock perl -e 'alarm 560; exec @ARGV' node tests/scene/run.mjs        # 150 ok, 0 FAIL, 0 validation errors
    lockf -k editor-rs/.build.lock perl -e 'alarm 560; exec @ARGV' node tests/components/run.mjs   # 163 ok, 2 known FAIL (backslash paths), 0 validation errors
    lockf -k editor-rs/.build.lock perl -e 'alarm 500; exec @ARGV' node tests/gsharp/run.mjs player # 7/7
    lockf -k editor-rs/.build.lock /bin/sh -c "DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib perl -e 'alarm 120; exec @ARGV' build/sgpu-player examples/particles --headless --validation --frames 12 --screenshot /tmp/p.png"   # SGPU_RESULT ... "validation_errors":0

Traps: lockf and /usr/bin/perl strip DYLD_ variables, so set DYLD_FALLBACK_LIBRARY_PATH inside the locked command (the
validation layer is Homebrew's). GLSL under shaders/ is EMBEDDED in libsgpu (build/gen/sg_engine_shaders.h): a shader
edit needs `node build.mjs`. Physics kernels (shaders/physics/*.hlsl*) are compiled by dxc at first run and cached by a
hash of the include closure: no rebuild needed for those. Other teammates rebuild build/ too ("built 0 units" is normal).
Other people in src/: anim-core a6313bc72ea5ecb3a (comp_parse/comp_cpu/comp_module/comp_gsharp, scene_skin/mesh/live/
anim, scene_internal.h, scene.h, sgpu_scene.glsl, sgpu_anim.glsl, sgpu_gsharp.glsl bone readers, tools/gsharp, the
tests' run.mjs), ragdoll a7c1d8dfb6d5323ae (physics_ragdoll.c, parts of physics.c: record_joints, substep joint calls,
params_for; physics_module.c project keys; the physics hlsli; sgpu_physics.glsl; sg_ragdoll_* in sgpu.h). Ask before
touching their files; re-read before each edit.

## Done and verified

1. Particle "VkBuffer destroyed, used by a descriptor set" (backlog 1). src/particles/particles.c: buffers replaced
   while a frame is recorded (queue growing on activation, pool, depth-collision copy) are retired (`retire_buf`) and
   destroyed at the next frame's `pt_begin_frame` or at module destroy. It was one invalidated command buffer per
   regrow, not every frame. examples/particles 116 -> 0 errors; tests/components 111 -> 0; animation-playground
   `--scene crowd --frames 330 --input '5:84:1;8:84:0'` 0. anim-game removed the test's exemption.
2. Async entity poses (scene's top request). include/sgpu.h: `sg_game_request_entity_poses(game, ids, count)` (SG_OK, or
   1 while an earlier request is on the GPU) and `sg_game_poll_entity_poses(game, poses, max, &count)` (1 until ready,
   then SG_OK once). src/scene/scene_module.c (own command buffer, submitted without waiting). 3 checks in
   tests/scene/live_test.c. Lead and scene (a7c7f6d498ed78781) were told; agpu-sys needs the two declarations.
3. sgMoveEntitySbox double centre offset (lead's extra item). shaders/components/sgpu_gsharp.glsl: passes the
   GameObject transform straight to sgSetKinematicTargetSbox (the command's EntityToBody adds the body offset).
   Check added to tests/gsharp/run.mjs `player`; it fails on a build with the old shader (62.36 in), passes now.

## In progress

4. sg_game_destroy vs background kernel compiles (backlog 2). Written, being measured:
   src/core/compile.c + core.h (`sg_compile_thread_child(slot)`: a thread's dxc child handle is published),
   src/physics/physics.c (`k_cancel`, `k_child[4]`, `kernels_cancel` called by sg_physics_destroy: loaders take no
   further kernel and their dxc children are killed every 5 ms until the threads end). Measure with
   `scratch destroy.sh` = cold cache (`SGPU_SHARED_CACHE=0 --cache <fresh dir>`), examples/demolition `--frames 5`,
   wall time; then a full run on the same cache must work (no half-written entry: outputs are temp files renamed).
   Not verified on Windows (TerminateProcess on the published handle, same pattern as compile.c's -O abandon).

## Next, in order

- scene's stall: sg_game_render_view redoes animation sampling + skinning (scene_render.c "-1. animation") and the whole
  render per view; consider skipping the skin pass when it already ran this game frame (anim-core's area) and a
  tick-only sg_game_render for a hidden Game panel (particles and component draws hang off the scene render hooks).
- scene's other requests: entity bounds (`sg_game_get_entity_bounds`), `sg_game_set_selected` + outline for project
  games, pick depth.
- backlog 3: CPU + GPU component on one entity (comp_cpu.c writes the whole transform back; per-field write-back).
  comp_cpu.c is anim-core's file: coordinate.
- backlog 4: cloning entities from GPU# (design with anim-core and anim-game adcfdf8a99f0945e2).
- backlog 5: sg_scene_clip_defines with `sgpu.scenes` + a named first scene (anim-core does not use the defines any
  more; low priority, still a compile failure for GPU# naming clips).
- backlog 6 rest: scene query without JSON readback, sg_game_set_entity_components on project games, structural edit
  snapping physics-moved entities back, schema "runs" + enum options, entity enabled, IOSurface view image, verify
  the library-roots fingerprint with tests/libraries and close it.
- backlog 7: stb_vorbis for OGG (tell importers a078e914d4755e24a when it decodes); `--realtime` for the macOS player.
- backlog 8: review the streamed-assets native side (sg_game_component_json, sg_game_file_changed) with a small test
  (export a2aaf252fa8fbdeeb is finishing the web side).
- Sort every entry of CONTRACT.md "Change requests" into done / will do / will not do, and append Status lines.

## Scratch

Logs and scripts are in the session scratchpad (may be wiped; nothing there is needed to continue): provemove.sh
(rebuilds with the old shader to prove the Move test), destroy.sh (the destroy timing described above).
