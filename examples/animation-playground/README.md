# Animation Playground

Animation as code. A parade ground of Synty Sidekick sci-fi soldiers, each driven by one GPU# component
(`Code/Soldier.gs`): the player's soldier and a crowd of up to a thousand run the same script with their own state.
There is no animation graph anywhere: what a soldier does, which clip it plays, when an emote reaches it and how it
reacts to a crate in the chest is ordinary code over per-instance fields, and who each soldier is (pace, height,
restlessness, favourite idles, reaction time) comes from hashes of its index.

```
build/sgpu-player examples/animation-playground
```

The models are not in the repository (the Synty packs are licensed): see "Content" below. Without them the project
loads with empty meshes.

## What it shows

| | where |
|---|---|
| Locomotion as a page of code: a stance when still, walk / run / sprint blended by speed, each gait a blend of its forward / back and left / right clips, all sampled at one point of the stride (feet stay in step through any blend) that advances by the ground covered (feet do not slide) | `Soldier.Legs`, `Soldier.Gait` |
| Emotes and fidgets layered over whatever the legs do: the whole body when standing, from the spine up when moving | `Soldier.Animate` |
| Inertial transitions: a change of act or stance is not cross-faded; the jump decays (N toggles it: off shows the cut and falls back to a fade) | `pose.Inertial` in `Soldier.Animate` |
| Lean from acceleration (setting off, stopping, turning), a flinch away from the last hit | `Soldier.Animate` |
| Look-at: the player looks where the camera looks; the crowd turn head and spine to the player when he comes near (the nosier from further off, nobody at what is behind them) and to where an emote came from | `Soldier.Looks`, `IK.LookAt` |
| Foot IK on the drill yard (steps, a deck, a ramp, uneven slabs): a ray under each foot, hips dropped to the lower one, legs solved, feet tilted | `Soldier.Tread`, `Soldier.Plant`, `IK.FootPlant` |
| A crowd: every soldier wanders, changes stance, fidgets, notices the player and steps out of his way, each by its own temperament | `Soldier.Think`, `Soldier.Decide` |
| Emotes that spread: an emote thrown into the crowd reaches each soldier after distance / speed; each picks its own response from the pack; the wave sweeps along one axis like a stadium's | `Playground.Throw`, `Soldier.Hear` |
| Physics in the loop: thrown crates knock soldiers down (a GPU ragdoll from the pose they were in), light hits rock the trunk, they get up where they came to rest | `Crate.gs`, `Soldier.OnCollisionStart` |
| Bones driving effects in the same script: dust where a foot comes down, trails off the hands while emoting (faster hand, more trail), sparks at contacts | `Soldier.Effects`, `Bones.World`, `Bones.Velocity` |
| The same component on the CPU or the GPU: two drill squads march a ring, one run by `MarcherGpu`, one by `MarcherCpu`, the same source with the base class changed; V switches which marches | `MarcherGpu.gs` (`MarcherCpu.gs` is generated from it) |
| Controls on screen, a tour that plays through the features unattended | `Playground.gs` |

Nobody tells a soldier anything: the director (`Playground.gs`) holds a few numbers (the clock, the last emote and where
it was thrown, the throw count) and every soldier works out its own part from them on the GPU. That is why a thousand
of them cost what one does to write.

The project opens with ten soldiers (`scene.json`); the crowd of a thousand is a second scene (`crowd.json`, the
panel's button or M), because today a skinned soldier with its component and body cannot be spawned from gameplay.

## Controls

| | |
|---|---|
| W A S D | move (camera relative) |
| Shift / Alt | sprint / walk |
| C | strafe mode: face where the camera looks |
| right mouse drag, Q / E | orbit the camera; Z / X closer / further |
| 1 2 3 4 5 6, `[` `]` | crowd size 0, 50, 200, 500, 1000, max; 50 fewer / more |
| `-` `=` | time scale halves / doubles (1/8 to 4) |
| G H J K U Y | throw an emote into the crowd: cheer, wave, taunt, dance, salute, faint |
| F | throw a crate |
| I L N R P B | toggles: foot IK, look-at, inertial blends, ragdoll hits, bone particles, show bones |
| V | which drill squad marches: the GPU's or the CPU's |
| M | the other scene: the ten, or the crowd of a thousand |
| PageUp / PageDown | camera pitch |
| T | the tour |
| Tab | hide / show the panel |

The panel has the same as buttons and sliders, with the soldier count and the frame time.

## Content

The characters and clips come from four packs the developer owns, read in place from `~/Downloads`
(`--source-dir` or `SYNTY_SOURCE_DIR` for another folder):

- `SIDEKICK_SciFi_Soldiers_Unity_*.unitypackage`
- `ANIMATION_Base_Locomotion_SourceFiles_v*.zip`
- `ANIMATION_Idles_SourceFiles_v*.zip`
- `ANIMATION_Emotes_And_Taunts_SourceFiles_v*.zip`

```
node examples/animation-playground/tools/build-assets.mjs     # packs -> models/ (needs Blender 4 for the FBX clips)
node examples/animation-playground/tools/make-scene.mjs       # scene.json (already committed; --crowd n)
```

`build-assets.mjs` says which packs are missing and stops (exit code 2). Everything it writes is ignored by git:
`models/` (the converted characters and clips, and Blender's cache of each FBX) and `Code/ClipCatalog.gs`.
Nothing of the packs is committed.

What it makes (see the header of the tool for the details):

- `models/soldiers/*.glb` + `.png`: the package's ready characters (6 soldiers, 4 bare human bodies), each one
  skinned primitive with its swatch map. All share one skeleton: 88 joints, identical in every character, so every
  clip plays on every one of them without retargeting.
- `models/clips/locomotion.glb`, `idles.glb`, `emotes.glb`: the skeleton and every clip of a pack as a named glTF
  animation at 30 keys a second, the packs' names kept (`BL_Walk_F`, `IDL_Yawn`, `EMOT_Dance_Twist`).
- `models/clips.json`: the catalogue (name, pack, category, seconds, frames, kind, root motion, speed).
- The first soldier's glb also carries 36 starter clips for the runtime's current loader.

Root motion: Base Locomotion has every moving clip twice, in place and with the travel on the root bone. One clip is
kept per pair, with the root track; played in place by ignoring the root joint, and the catalogue records the travel
(Walk_F 1.45 m/s, Run_F 2.59 m/s, Sprint_F 7.24 m/s). The game moves soldiers by velocity and matches the clip's rate
to it.

## Tests

```
node tests/animation-playground/run.mjs [--quick]
```

Runs the tour headless to four of its moments and checks each: no errors, no validation errors, GPU frame cost under
a bound, soldiers on screen, the picture moved. Skips when the models are absent. Screenshots land in
`tests/animation-playground/out/`.

## Numbers

Measured on this machine (Apple M1 Pro, MoltenVK, 1280 x 720, headless, shadows on, every soldier at full detail:
about 16,000 triangles, no LOD):

| soldiers | GPU ms a frame |
|---|---|
| 201 | 9 |
| 1001 | 23 |

Content: 10 characters, 322 clips (locomotion 91, idles 165, emotes 66; 21,392 frames, 11.9 minutes), 88 joints.
`models/`: 14 MB characters, 26 MB clips, 119 MB Blender cache.
