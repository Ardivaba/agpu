# Brief: the Synty audio showcase (shared by five teammates)

The developer (verbatim): "This is a great start btw, so can we build a completely new scene using completely Synty
assets (no custom bsp unless absolutely needed) and do the same demo, but this time in a way where it's logical
layout and really fun to walk through with the demos still showing. And perhaps better scene specific sounds."
Then: "Implement this fully, use up to 5 teammates if you wish."

"The same demo" is `examples/audio-showcase` (read its README, Code/ and tools/; the walkthrough video of it is
`~/Desktop/A&GPU ray traced audio tour.mp4`): rooms of different sizes and materials, doors, placed sound sources,
music, footsteps by floor, clap / shout / whistle, a bouncing ball, an acoustics on/off A/B key, quality keys, a live
material switch, a HUD, a guided tour. It was built from boxes. The new one is built from Synty assets, laid out like a
real place, and fun to walk through, with every demonstration still there and sounds that belong to each place.

## The project

`examples/audio-town` (one project, one or more scenes). A believable place whose spaces naturally differ in size and
material, connected the way a real place is, so walking through it is a journey rather than a list of rooms. A strong
candidate, given the packs on this machine, is a frontier / post-apocalyptic settlement: a saloon or bar with a
jukebox or piano, a small house (bedroom, bathroom), a workshop or garage with machinery, a water tower or silo, a
church or large hall, a mine or cave tunnel, an underground bunker with concrete corridors, a market street, and a
canyon or cliff outside with a real echo. The level teammate decides the final layout with the others; logic first
(a road leads into town, buildings face the street, the mine is in the hill, the bunker under the garage...).

## Assets on this machine (licensed: never commit them)

- `~/Downloads/POLYGON_Sci_Fi_Frontier_SourceFiles_v1/` (FBX + textures + MaterialList): the pack the
  examples/frontier scenes were built from; their converted models and converters are in `examples/frontier/`
  (models/ are git-ignored), `examples/frontier/tools/` and `examples/island-gs/tools/` (ufbx FBX -> GLB).
- `~/Downloads/POLYGON_Apocalypse_Unity_2022_3_v1_19_4.unitypackage` and the Unreal zip: importable with
  `libraries/agpu-unitypackage` (prefabs with materials through GUIDs) through `editor-rs/target/debug/agpu-assets`
  (see `libraries/README.md`, `docs/libraries-and-asset-sources.md`).
- Converted Synty models already in other examples (git-ignored): frontier (camp, outpost, harvest, compound, town),
  palm-island, party, basedefense, synty. Character packs: the Sidekick soldiers used by examples/animation-playground.
- The catalogue `~/sgpu-public/native/tools/synty-assets/` lists many more packs (Office, Shops, Casino, Military,
  Pirate, Farm, Nature ...) that are NOT on this machine. If a pack would clearly make the place better, say exactly
  which one and why to the lead; the developer can download it. Do not block on it.
- Converted assets go in the project's git-ignored folders (extend .gitignore before writing); a tracked script
  rebuilds them from the packs in ~/Downloads and says clearly what is missing. No licensed content in tracked files.
- "No custom BSP unless absolutely needed": build walls, floors and roofs from Synty modular pieces and buildings;
  simple invisible colliders and acoustic proxies are fine (and wise: acoustics and physics want simple geometry).

## Engine facts that matter

- Acoustics: docs/audio.md, docs/audio-design.md, handover/acoustics.md, audio-dsp.md, audio-showcase.md. Materials
  by keyword in names or explicit per entity; the simulation's cost grows with triangles: large Synty scenes were
  expensive (Frontier's town); use acoustic proxies / simplified meshes per building where needed.
- Known audio problems: a new sound plays dry until its results arrive (audio-showcase works round it); many
  one-shots at once once silenced the mix; bare stone / steel ring very long.
- Sounds: ALWAYS ElevenLabs via `node tools/sfx.mjs` (newest model; `--level` sets loudness per kind; trims; seamless
  loops; key in the Keychain, never print it; cached; generated audio git-ignored). Prompt dry sounds.
- Physics colliders: ~280 static boxes cost ~3 ms in the box showcase: merge statics where possible.

## Rules (all teammates)

- Heavy commands: `/Users/ardivaba/workspace/agpu/editor-rs/tools/slot perl -e 'alarm 600; exec @ARGV' <cmd>`;
  engine builds with `tools/slot --exclusive`; one locked command at a time per teammate; nothing left running.
- Headless only; never a window that takes focus; no sound played out loud (capture to files). Never kill a process
  you did not start (the developer may have the editor open). Never write to other shipped examples.
- Light testing (the developer's standing request): one quick check per change; look at your own screenshots.
- Keep `editor-rs/handover/<your name>.md` current. No commits, no pushes (the lead commits).
- Team roster and ids: the lead sends them in the first message. Talk to each other directly.
