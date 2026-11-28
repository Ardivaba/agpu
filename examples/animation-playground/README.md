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
| Locomotion as a page of code: a stance when still, walk / run / sprint blended by speed, each gait a blend of its forward / back and left / right clips, all sampled at one point of the stride (feet stay in step through any blend) that advances by the ground covered (feet do not slide); every clip plays in place (the code moves the soldier, the clip's root travel would carry the mesh off its capsule and snap it back) | `Soldier.Legs`, `Soldier.Gait` |
| Emotes and fidgets layered over whatever the legs do: the whole body when standing, from the spine up when moving | `Soldier.Animate` |
| Inertial transitions: a change of act, stance or heading (the forward / back and left / right clip sets, switched past a margin) is not cross-faded; the jump decays (N toggles it: off shows the cut and falls back to a fade) | `pose.Inertial` in `Soldier.Animate` |
| Lean from acceleration (setting off, stopping, turning; at most 8 degrees over two spine bones), a flinch away from the last hit | `Soldier.Animate` |
| Look-at: the player looks where the camera looks, the crowd at the player when he comes near (the nosier from further off) and at where an emote came from; head and neck only, 60 degrees at most, and only at what is in front: the look lets go as the target goes round past 55 to 100 degrees, so a head never chases what is behind and the trunk stays with the legs | `Soldier.Looks`, `IK.LookAt` |
| Foot IK on the drill yard (steps, a deck, a ramp, uneven slabs): a ray under each foot, hips dropped to the lower one, legs solved, feet tilted | `Soldier.Tread`, `Soldier.Plant`, `IK.FootPlant` |
| A crowd: every soldier wanders, changes stance, fidgets, notices the player and steps out of his way, looks after him when he sprints past (to the side he went), each by its own temperament | `Soldier.Think`, `Soldier.Decide` |
| A crowd that grows at run time: the scene has ten soldiers; the slider (or 1 to 6, or the tour) clones more from them, a hundred a tick (`GameObject.Clone`: mesh, bones, body, component); each clone works out from its tag which soldier it is, its temperament and where it stands (a spiral round the player, off the drill yard and the squads) | `Playground.Spawn`, `Soldier.OnStart`, `Soldier.Spot` |
| Emotes that spread: an emote thrown into the crowd reaches each soldier after distance / speed; each picks its own response from the pack; the wave sweeps along one axis like a stadium's | `Playground.Throw`, `Soldier.Hear` |
| Physics in the loop: a crate's hit is sized by the momentum it hands over: a light one rocks the trunk, a medium one staggers the soldier a step, a hard one takes the body (a GPU ragdoll from the pose it was in, the blow taken at the contact point by the nearest part); down until every limb has come to rest, then up on the front or the back the way the body lies, the lying pose carried into the get-up by the inertial blend | `Crate.gs`, `Soldier.Knock`, `Soldier.Settle`, `Soldier.GetUp` |
| The ragdoll lab (M): a row of soldiers, a flight of stairs, a pile; one key per situation a ragdoll has to survive (dropped, pushed, crates at the head / chest / shin, down the stairs, piled), at three strengths, in slow motion; the authored Sidekick ragdoll (`ragdoll/sidekick.json`) | `RagdollLab.gs`, `LabSoldier.gs`, `LabCrate.gs` (by ragdoll2), `tools/make-lab.mjs` |
| Bones driving effects in the same script: dust where a foot comes down, trails off the hands while emoting (faster hand, more trail), sparks at contacts | `Soldier.Effects`, `Bones.World`, `Bones.Velocity` |
| Bones for everyone: a component on its own GameObject follows the player's hands and feet (this frame's bones, no readback): gold ribbons off his hands, sparks where a sprinting foot lands | `BoneTrail.gs` |
| The same component on the CPU or the GPU: two drill squads march a ring, one run by `MarcherGpu`, one by `MarcherCpu`, the same source with the base class changed; V switches which marches | `MarcherGpu.gs` (`MarcherCpu.gs` is generated from it) |
| Controls on screen, a tour that plays through the features unattended | `Playground.gs` |

Nobody tells a soldier anything: the director (`Playground.gs`) holds a few numbers (the clock, the last emote and where
it was thrown, the throw count) and every soldier works out its own part from them on the GPU. That is why a thousand
of them cost what one does to write.

The project opens with ten soldiers (`scene.json`), as light as the editor wants; the crowd of a thousand is cloned
from them when asked for, in the same scene. Cloning costs nothing extra once they exist: 1000 cloned soldiers measured
24.9 ms GPU a frame, 1000 loaded from a scene file 25.7 ms (`make-scene.mjs --crowd-scene` still writes that file).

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
| M | the ragdoll lab (M there comes back) |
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
node examples/animation-playground/tools/make-scene.mjs       # scene.json (already committed; --crowd n = the most clones)
node examples/animation-playground/tools/make-lab.mjs         # lab.json, the ragdoll lab, from scene.json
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
kept per pair, with the root track; the runtime plays clips in place unless a type asks for `[Animation( RootMotion = true )]`
(Soldier.gs also locks the root itself), and the catalogue records the travel
(Walk_F 1.45 m/s, Run_F 2.59 m/s, Sprint_F 7.24 m/s). The game moves soldiers by velocity and matches the clip's rate
to it.

## Tests

```
node tests/animation-playground/run.mjs [--quick]
```

Seven headless runs: the ten as the project opens, the player run through eight directions, four moments of the tour
(200 soldiers cheering, the stadium wave, 1000 dancing, crates thrown into them) and the ragdoll lab. Checked each time:
no errors, no validation errors, GPU frame cost under a bound, soldiers on screen, the picture moved; from the
components' values (`--dump-components`): every standing soldier's feet on its ground, every mesh on its soldier (no
root motion on top: pelvis within 20 in of the GameObject), nobody oscillating (direction reversals under 0.5 a
second), the idle player staying put, the player's trunk upright in every direction (side and back under 10 degrees,
forward under 22 steady, under 24 leaning into a turn), his head never more than 65 degrees off his facing, and the
crates resting on the ground. `--project DIR` runs a copy of the project. Skips when the models are absent. Screenshots
land in `tests/animation-playground/out/`.

## Numbers

Measured on this machine (Apple M1 Pro, MoltenVK, 1280 x 720, headless, shadows on, every soldier at full detail:
about 16,000 triangles, no LOD; 28 Nov, the tests' runs):

| | GPU ms a frame |
|---|---|
| the ten and the player, two drill squads of 8 | 10.3 |
| the player run through eight directions | 13.2 |
| 201 soldiers (190 of them cloned at run time) | 14.7 |
| 1001 soldiers, dancing (990 cloned) | 37.5 |
| 1001 soldiers, crates thrown into them | 25.3 |
| 1001 soldiers, standing, cloned / loaded from a scene file | 24.9 / 25.7 |
| the ragdoll lab, six soldiers down | 10.5 |

Posture, the player running through eight directions (the test's stop): trunk at most 3.1 degrees to a side, 0 back,
7.8 forward; 12.8 leaning into a turn; the head at most 55 degrees off his facing. Feet: every standing soldier's
lower ankle 2.2 to 6.5 in over its own ground (an ankle stands about 3 in up). Mesh on its soldier: pelvis at most 12.4
in off the GameObject (inside emotes that travel).

Content: 10 characters, 322 clips (locomotion 91, idles 165, emotes 66; 21,392 frames, 11.9 minutes), 88 joints.
`models/`: 14 MB characters, 26 MB clips, 119 MB Blender cache.
