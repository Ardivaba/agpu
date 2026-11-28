# Lead handover (written 28 Nov 2026, evening)

For whoever picks up coordination of this repository's team. Each teammate keeps its own file in this folder; the
team's rules, protocol and running log are in `../CONTRACT.md`, per-feature notes in `../PROGRESS.md`.

## Where things stand

- GitHub `master` = `2ce1979` (a snapshot commit from this afternoon). Everything since is uncommitted in the working
  tree. Pushing `master` is blocked for agents by the developer's push guard: push a feature branch, open a pull
  request, merge it with `gh pr merge --rebase`, then `git branch -f master origin/master && git checkout master`
  (trees are identical, so no working file changes). Commit only when the developer asks.
- Not to be committed: `examples/polyglot-editor/scene.json` (the developer's hand test edit), the two files under
  `tests/components/` with backslashes in their names, anything licensed (Synty models, converted characters and
  clips: they live in git-ignored folders; check `git diff --cached --name-only` for .glb / .fbx / packs before any
  commit; the small fixtures under `libraries/*/fixture` are the teammates' own).
- The developer launches the editor from `~/Desktop/A&GPU Editor.app` (a wrapper around
  `editor-rs/target/debug/agpu-editor`; log in `~/Library/Logs/agpu-editor.log`).


## Update, 28 Nov late evening (after the usage-limit stop)

All teammates stopped. ragdoll, scene and anim-core report "stopped, won't be resumed"; the others are pinned to a
model whose limit resets on 3 Dec 03:00 (Tallinn) and fail when resumed before then. Their handover files in this
folder are the state; fresh agents need the developer's go-ahead.

The lead made the tree consistent:
- Physics: backed out the ragdoll agent's unfinished joint-solver step A (it broke welds: tests/demolition bridge and
  tower failed; and the ragdoll still folded). Saved in handover/ragdoll-step-a/ with instructions in ragdoll.md.
  After: engine builds, tests/demolition 9/9 ok.
- Editor: `cargo build -p agpu-editor` green; a background run on examples/polyglot-editor opened at 107-111 fps with
  the new Animation and Libraries panels.
- SDKs: the Rust SDK did not compile (an Arc moved into a closure, sdk/rust/src/lib.rs `source()`): fixed; hello-rust
  pointed at agpu-editor-sdk 0.2 (master and deployed copy). `agpu-bus conformance` 15/15 for all seven hello plugins;
  `agpu-bus run examples/polyglot-editor` starts all seven hosts.

## Rules the developer set (keep them)

- One heavy process at a time on this machine: every build / test / player / editor run through
  `lockf -k editor-rs/.build.lock <cmd>` with a time cap inside; cargo and build.mjs with 4 jobs; nothing left running.
- No window may take keyboard focus (test runs: `tools/shoot.py`, `--background`, read-only for `examples/`).
- Never kill a process you did not start. Never restore or revert a file you did not change (a teammate once
  discarded the developer's edit that way).
- Scenes are saved only on explicit save. Shipped examples are never written by tests.
- Firebase: the party game goes ONLY to project `terryball-391bf`, hosting site `asdawdsdasd`; never its main site.
  The web playground at `sgpucpu.web.app` (project `sboxmultiplatform`, site `sgpucpu`) is not to be redeployed
  unless asked. No Firebase keys in the repository.
- This is an AI-first engine: an agent builds the game, the editor makes it legible; every action is also a command.

## Teammates and what each owns (agent ids for SendMessage)

Active when this was written:
- **anim-core** `a6313bc72ea5ecb3a`: animation as code (`shaders/components/sgpu_anim.glsl`, `src/scene/scene_anim.c`,
  `tools/gsharp/GSharp.Api/Animation.cs`, tests/animation). Landed: pose ops on GPU and CPU agreeing, IK, inertial,
  springs, clips from separate files, debug data symbols. Open: ragdoll blend by mask verified, bones for particles,
  docs/animation.md, examples/animation-basics, performance on the 88-joint soldiers, web, motion matching.
- **anim-game** `adcfdf8a99f0945e2`: `examples/animation-playground` (10 soldiers by default, `crowd.json` with 1000;
  content built by `tools/build-assets.mjs` from four packs in ~/Downloads). Open: move soldiers onto the pose API so
  the panel's toggles do something, physics hits, bone particles, mixed outfits, CPU / GPU switch, tour, README.
- **ragdoll** `a7c1d8dfb6d5323ae`: ragdoll physics. Diagnosis done (no arms in the generated ragdoll; every joint a
  symmetric ball; joints solved once per substep with no accumulated impulse; hit applied to a 3 kg pelvis; no
  self-collision). Plan: joint solver rework (joint record 32 -> 64 floats), impulse distribution, self-collision,
  generator by structure. Harness in tests/ragdoll.
- **ragdoll-feel** `a547e65820c162e29`: research (docs/ragdolls.md), scenario harness, authored Sidekick ragdoll, hit
  reactions, get-up, a ragdoll lab scene.
- **engine** `a113902917ac52e0e`: runtime Change requests. Landed: particle destroyed-buffer fix, async entity poses
  (`sg_game_request_entity_poses` / `sg_game_poll_entity_poses`), the double centre offset in `sgMoveEntitySbox`.
  Next: `sg_game_destroy` vs background dxc, CPU + GPU components on one entity, spawning / cloning entities from
  gameplay, named-scene clip defines, the rest of the list in CONTRACT.md.
- **scene** `a7c7f6d498ed78781`: the Scene view drops the editor to ~1 fps on the playground even with 10 soldiers
  (the developer's report); measuring, then making the editor scale to 1000 entities; must switch to the async poses.
- **polish** `a6e279733fca11fe0`: landed quit / close prompts and background library operations; next popup layer and
  text input, the Animation debugger panel, a scripted smoke tour of the whole editor, smaller items.
- **sdk** `ad7b4d19a45b62072` (+ three sub-teammates of its own, capped at three): all seven SDKs to protocol v0.1 with
  source / importer helpers; `examples/sources-in-seven`. Python done.
- **export** `a2aaf252fa8fbdeeb`: web export ships the export set by default (verified); next `tools/package.mjs`
  for macOS, then the party game on the web and its Firebase deploy (measure native frame rate first).
- **importers** `a078e914d4755e24a`: four libraries done (folder source, common importers with skeletons / clips /
  retargeting, unitypackage, Poly Haven); resumed to build a real `agpu-unreal` source on CUE4Parse (skeletal
  meshes first; static meshes and animations time-boxed; no proprietary Oodle binary).

Finished and idle (can be resumed with a message): core `aafc74d33cabe8a07` (docking, recorder; very long
session), inspector `a73a252301cd8b57e` (inspector, state, explicit save, json_keep), projects `a1a9c458b82c56c7d`,
assets `a779994b885cd3101` (asset browser), libraries `a397a49bb108993e5`, sources `a189ec93d2c89528a`
(crates/agpu-assets), demo `a3d7fd072fe812b36`, script hosts `a7b0eca7beb37fb40`, managed hosts
`aff87a44fb0cee00f`, compiled hosts `aba157579c3b40490`, bus `aaa7ea82e61f726c6`.

## Open problems nobody has closed

- Scene view at ~1 fps on the animation playground (scene + engine).
- Ragdolls (see above).
- Unexplained multi-second stalls on examples/frontier in the editor (2.8 s, 3.3 s).
- Almost every editor feature was exercised by scripts only; the developer's hand sessions found a bug each time.
- Unreal packs: no source yet. Windows and Linux: nothing built or run.
- `sgpu-public` (the older repository at ~/sgpu-public, branch `macos`) still has uncommitted Frontier-on-web work.

## Decisions waiting for the developer

- A licence for the repository.
- Whether to ask GitHub to purge the old commit `affc893` that contained Synty assets.
- Party multiplayer (Realtime Database) is out of scope until they decide.

## Design documents

`docs/editor-plan.md`, `docs/editor-plan-v2.md` (editor and polyglot hosts), `docs/libraries-and-asset-sources.md`,
`docs/animation.md` (when anim-core writes it), `docs/ragdolls.md` (when ragdoll-feel writes it).
