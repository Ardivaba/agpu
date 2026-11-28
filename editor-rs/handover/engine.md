# engine: handover (runtime backlog: src/, include/sgpu.h, shaders/)

## engine2 (agent id ac880defd270dfab4, replaced engine on 28 Nov evening; lead = `main`)

**Wrap-up, 28 Nov night.** Tree builds (build/libsgpu.dylib newer than every source I touched), nothing of mine runs.
STILL TO DO, in order: (1) the LOD number on the real 1000-soldier crowd (playground, M key): only the LOD-off run
exists (SGPU_GPU_FRAMES mean 14.96 ms GPU, 137 frames; the LOD-on run was not taken); (2) Windows half of
sg_view_create_shared (DXGI handle; unbuilt, SG_ERROR today); (3) streamed-assets native test (parked; export2's
handover lists the 5 cases); (4) the "Blending is enabled for attachment R32G32_UINT" validation warning in
tests/components (cause not found); (5) a LOD dither cross-fade only if someone sees pops (lead: skip for now).
Half-done: nothing mid-edit. Measurement notes: examples/animation-playground scene "crowd" is 201 soldiers.

Nothing committed. The tree builds. Build / test commands are the ones in "How to build and test" below, plus
`node tests/cpu/run.mjs` and `node tests/gsharp/run.mjs clone`. Bench harness (scratchpad, may be wiped):
bench.c = load a project, per frame sg_game_render (128x72) or sg_game_simulate + sg_game_render_view (1280x720), wall
ms with a wait after each; build with `cc -O2 -Iinclude bench.c -Lbuild -lsgpu -Wl,-rpath,$PWD/build`.

Landed (all additive in sgpu.h):
1. Entity bounds + outline by id (were already in): verified, plus a glTF check (Duck box = its vertices' extent) in
   tests/scene/scene_test.c.
2. CPU + GPU component moving one entity (was already in): per-part write-back, sgCpuMoved mask 1/2/4, COMP_CPU_APPLY
   applies only written parts; tests/cpu "both" passes. Rule: a part belongs to the CPU once the CPU writes it; a CPU
   component does not see GPU moves of parts it does not own (MixedComponent for that).
3. sg_game_simulate(game, view): sg_game_render without scene render / Image / present (frame.c g->no_draw,
   sg_game_draws() in module.h, scene_module_frame returns early). Crowd (1001 soldiers): hidden-panel cost 20.6 ->
   8.4 ms wall, GPU 14.5 -> 6.7 ms. Test: live_test "simulate".
4. View renders skip the animation + pose passes when the main render ran them this frame (scene_render.c, anim_epoch
   bumped by scene begin_frame and by any animation upload in the flush; SGPU_ANIM_ONCE=0 off). Measured: no gain on
   the crowd (13.9 ms both ways): the Scene view's cost there is drawing skinned meshes in every pass. NEXT BOLD STEP:
   pre-skin once per frame into a vertex buffer every pass and view reads.
5. Pick depth: sg_game_pick_view_poll_hit -> sg_pick_hit {id, hit, depth, position (native m), world (game space)}.
   Depth copied with the async pick (scene_render.c step 6). Test: live_test "pick depth" (< 1 in off).
6. sg_game_component_values_request / _poll (comp_module.c end): one entity's instances, own submission, no drain.
   Test: components_test "component_values".
7. sg_game_set_entity_components works on scene-document entities (scene_live.c writes the entry's "components").
8. Structural edit while playing: load_entity keeps the GPU's transform for an entity whose document transform did not
   change (one blocking read of the instance buffer per reload, only after a render). Test: scene_test "structural edit".
9. Cloning: sg_game_clone_entity(game, source, count, tag, position, out_ids) and GPU# GameObject.Clone(count, tag) /
   Clone(position, count, tag) (sgCloneEntity / sgCloneEntityAt in shaders/include/sgpu.glsl -> SG_EVENT_CLONE 33 ->
   scene_module events hook -> scene_clone_entity in scene.c: the document entry duplicated, new id, "clone" info,
   load_entity, physics patch). Components rebuild next frame; fields CloneIndex / CloneTag / CloneSource are set; a
   clone-only rebuild keeps every other instance's [Property] values (comp keep_props, sg_scene_document_generation).
   Skinned clones go through scene_entity_write -> scene_entity_skin_update (own palette). Test: tests/gsharp clone.
   anim-core2 adds a skinned test (fox x100).
10. Schema: "runs": gpu|cpu|mixed per component, enum fields get "options": [{name, value}] (gsc emits Options(...)).
11. OGG: third_party/stb/stb_vorbis.c v1.22 (same stb commit, LICENSE added), included around miniaudio in audio.c.
12. macOS player: --realtime / --pace (mac/player/main.m).

13. sg_game_set_entity_enabled + "enabled": false in the document (scene.c load_entity, comp build_type): not drawn,
    components paused with their state. Test: components_test "entity enabled".
14. Scene materials: normalTexture / ormTexture / emissiveTexture (load_materials). Test: scene_test "material maps".
15. sg_game_reset: every document entity back to its document transform (sg_scene_reset_gpu), run-time clones
    removed (scene_remove_clones, bodies through sg_game_patch_scene_physics). Not covered by a test yet.
16. gsc: memoized getters cache per instance (_sgIndex), not per invocation: OnRenderPixel visits every instance of
    a type per pixel and the second sphere took the first one's radius (tests/gsharp traced: a real divergence, not a
    stale reference). Unit.cs WriteInvariantWrapper.
17. tests/gsharp on macOS: mac player --audio-capture (env SGPU_AUDIO_CAPTURE) and --realtime (reload); cube skips
    with a reason when examples/cube/models/citizen.glb (s&box content) is absent.

18. sg_view_create_shared / sg_view_shared_handle / sg_view_frame_done (macOS): an offscreen view whose colour image
    is an imported IOSurface (VK_EXT_metal_objects enabled when present, context.c; sg_image_desc.pnext; IOSurface
    through dlsym so no link changes). Test: live_test "shared view" (IOSurface bytes == read_pixels). Windows: SG_ERROR.
19. tests/components: the errors / hot-reload case used backslash paths (the 2 "known" FAILs on macOS): now '/'.

Verified on this build: tests/scene all passed incl. shared view (IOSurface == read_pixels, 0 bytes differ), 0
validation errors; tests/components ALL passed (the 2 path FAILs fixed); tests/cpu 6/6; tests/gsharp: traced 8/8
(identical to GLSL after the gsc fix), clone 7/7, audio 8/8, sounds 16/16, reload 3/3, cube SKIP (citizen.glb).
20. Clone placement: scene_live_clone flushes the clones to the GPU at once (the render's flush came after the
    ticks and put OnStart-moved clones back). Found by anim-core2's tests/animation clones (fox x100).
    Verified: tests/animation clones all passed (1 + 99 skinned foxes), gsharp clone 7/7 (real positions).
21. Particles on the web (export2): one 4 KB dummy was bound to every unused writable slot (grid, coldepth, bodies,
    physics counts): WebGPU rejects aliasing writable ranges. Each slot now takes its own 1 KB range. Native:
    examples/particles --validation 60 frames, 0 errors. Web (export2, headless Chrome): 672 -> 0 WebGPU errors, 60 fps.
22. Reset regression (export2, web playground demolition): set_scene_json(same level) + reset left the rubble, because
    load_entity copied run-time poses into the CPU records and physics (reset before the scene) rebuilt bodies from
    them. Now the run-time pose stays on the GPU only (scene.c load_entity `keep`); the records stay the document's.
    Native repro scratchpad reset_repro.c (before: 715 entities off, worst 34.6 m). Web: demolition.mjs 29/29 (was 24/5).
24. Skinned (and any large) mesh LOD: src/scene/scene_lod.c (vertex clustering per dominant joint, up to 3 levels, built
    at first upload into extra indices after the mesh's own; gpu_index_count), table records after every mesh's own
    (gpu_mesh pad0 / pad1), cull.comp picks per view with hysteresis (rt->lod_state), shadows one coarser. Project
    "sgpu.lod" {grid, screen, minVertices, hysteresis, force, enabled}; SGPU_LOD_FORCE; sg_game_set_lod_force.
    Measured on examples/animation-playground scene "crowd" (201 soldiers, NOT 1001: my earlier "1001" numbers were
    this scene too): Scene-view render 16.6 -> 11.0 ms, game frame GPU 14.3 -> 11.3 ms; close-up indistinguishable.
25. build.mjs regenerates src/scene/scene_shaders.gen.h and src/particles/particles_shaders.gen.h when a shader is newer.
23. GPU# static readonly arrays in CPU components: cpu_prepare (comp_cpu.c) turns `= T[N](...)` into `= {...}` (C++
    and the web translator both take it; translator checked with the structs-arrays fixture, unit tests 117/117).
    Test: tests/cpu "tables" (uint / float / Vector3 tables in a CpuComponent and both halves of a MixedComponent).

Not done / next: streamed assets (parked with party-on-the-web; export2's handover lists the 5 cases);
named-first-scene clip defines; IOSurface view image; pre-skinning once per frame (the Scene view's real cost at
1000 skinned characters); the R32G32_UINT "Blending is enabled" validation warning in tests/components (the pipeline
code already refuses integer blending: likely a pipeline declared with another format than the one it renders to).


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
