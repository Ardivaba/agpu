---
name: make-game
description: Make a whole new game in the A&GPU engine from scratch - design, assets, level tool, GPU# gameplay, procedural animation, camera, UI, sound, a bot that plays it, performance - and prove it plays from the title to the end. Use it whenever someone asks for a new game, a prototype or a playable demo, gives a pile of assets and an idea, or wants a small game grown into a full one (menus, progression, sound, game feel).
---

# Making a game

An agent builds the game; a person says what it should feel like. What counts is that it is **played from the first
screen to the last one** and looks like the reference. This is the order that worked: a third-person game with four
vehicles, five generated levels, a roguelite run, a level tool and a full UI. The numbers below are from it.

Read first: `docs/gsharp.md` (all of it, it is the language), `docs/animation.md`, the Ui class in
`tools/gsharp/GSharp.Api/Ui.cs`. Making a tool: `../editor-tool/SKILL.md`. `play.py` beside this file runs the game.

**Originality.** Build original games: a genre or a mechanic is fine, a recreation of a specific existing game (its name,
characters, levels, art, music) is not, renamed or otherwise. If the request is for one, offer an original take.

## 1. Decide it in one page

Before code, write down and don't reopen:

- **The sentence**: who you are, what you do with your hands every second, what chases you. "Ride down a mountain doing
  tricks, with an avalanche behind you."
- **Three loops.** Second to second (steer, jump, land). Minute to minute (a goal, a pressure, a risk you choose to
  take: a combo that is banked or lost). Run to run (what you keep). A roguelite is cheap and gives all the screens a
  reason: pick a route with a twist, play, buy one of three cards, lose hearts, bring currency home.
- **One pressure that never stops.** It rubber-bands: faster when you are far ahead, gentler when it is on you.
- **What the assets are for.** Look at every pack and give each a place. Assets decide the fiction.
- **The look**, as a list read off the reference picture: big shapes, colours in sun and in shade, what is always in
  frame, the sky, the particles. Every later picture is checked against this list.

Ask only what nothing else can answer. Choose, say it in a line, go on.

## 2. Project and assets

- Copy `editor-rs/templates/empty` with its gitignore; its own git repository. Nothing is committed until asked.
- `tools/setup_assets.py` makes `models/` from the packs: ignored by git, made again by one command. Never commit
  licensed content or generated audio.
- Models are glTF. Measure every one (bounds, triangles, joints) and keep the list: placement needs it, guessing costs
  a run each time. **Look at what the importer made** before building on it.
- The loader knows no alpha cut-outs and no vertex colours: rebuild foliage cards as geometry. Faces that want a tiling
  picture show the whole palette instead: give them a plain colour.
- One skeleton's joint names for all people, so that one file of clips serves them all (`"clips": [...]`). Clips that
  come out empty mean the bones are named differently.
- Share palettes as files beside the models instead of inside each.

## 3. The level tool, as `Editor/<tool>/panel`

A generated level is better than a placed one when the generator **plays it while making it**:

- Simulate the player down the line with the game's own constants, and size each feature from that: the jump from the
  air time it should give, the landing under the trajectory. Report the fall each landing feels like, the dull
  stretches, the time. Write the constants in one place and say in both that they are the same.
- The thing on screen and the thing played on come from **the same data**. The height field the rider uses is sampled
  from the very facets that are drawn, slightly rounded.
- Style is geometry: for a faceted look, large irregular triangles where nothing happens and small ones where it
  matters, flat normals, every corner a little off, a few tints.
- Give the game its level as `DataTexture`s (int32 width, height, then RGBA float32, read with `Load`): heights, where
  you are on the course, the nearest solid thing per cell, a table of rails, gates and pillars. Pack values 2 x 2 into
  a texel. **A new name for every build**, or the engine keeps the old one.
- Build with `scene.replace_generated`. Whatever names those files (the `Hill` component) is generated too, and code
  finds it with `Scene.First<Hill>()`: a reference to an id would break.
- A CLI (`tools/make_scene.py`) writes the rest of `scene.json` with fixed ids and takes flags for tests: which
  screen, which level, which vehicle, bot or not, a side camera. It is what makes checking cheap.

`Scene.Load` starts the game over and loses its state. Levels of one run go side by side in one scene, far apart.

## 4. Code: few components, each with one job

| | |
|---|---|
| `Run` | the rules: which screen, the run, what is owned, the pressure. `Act( what, arg )` is a message every button sends |
| `Rider` | the player's physics, own kinematic code in metres. States: ground, air, rail, down |
| `Body` | `Animate`: the person |
| `Gear` and other things | one component per kind, reading `Run` and `Rider`, writing nothing back but messages |
| `Eye`, `Ears`, `Weather` | camera; loops and music; the screen's grade and the fear at its edges |
| `Screen`, `Wipe` | all the UI; the transition over everything |
| `Hill` | the level as functions |

- A component reads another's fields and changes them only through its `[Message]` methods, which run the next tick.
- Scene files are metres, +Y up. Components are inches, Z up: `(x, y, z)` in the scene is `(-z, -x, y) / 0.0254`.
  Simulate in metres and multiply at the edge. A glTF model's front (+Z) is component -X, so yaw 180.
- Kinematic sim on your own data before the physics engine: it costs memory and time and feels worse for vehicles.
- `float` literals need `f`; loops with a fixed count want `Loop.Rolled( n )`; no strings in fields; sound names are
  literals (no `a ? "x" : "y"`). `[State]` isn't set from the scene, `[Property]` is.
- Compile in two seconds without running: `build/gsharp/gsc Code --out <scratch> --shown-prefix Code/ --project .`

Write the whole game through once (all components, all screens), then compile, then look. Building it screen by screen
with a test after each is slower and worse: the parts shape each other.

## 5. Feel

- **Forgive.** Near the ground, with nothing pressed, ease the body towards the nearest good landing. A key held from
  before the jump is not a trick: it has to be let go first. Invulnerable for a moment after every hit.
- **Conserve energy.** A carve that turned sideways speed into forward speed *linearly* made speed from nothing
  (40 m/s where 20 was planned). Use squares. When a top speed is wrong, look for this before tuning drag.
- Rewards feed the next thing: tricks fill the boost, gates give speed, a perfect landing pushes.
- Every event answers four ways in the same tick: a sound, particles, the camera, the HUD.
- Camera: behind where you are *going*, a third towards where the level goes; looks down as steeply as the ground does;
  further back and wider with speed; springs in height; shakes with impact. Never inside the ground.
- **Animation in code beats clips for the thing you do all the time.** Start from a quiet clip, put the pelvis where the
  stance wants it (crouch + load + squash - air), bend and twist the spine, then `IK.TwoBone` with poles for feet on the
  bindings and hands on grabs or bars, `IK.LookAt` for the head, `Inertial` over state changes. Drive it with a landing
  spring, the edge, the acceleration (arms lag behind). Clips are for lobbies, crowds, crashes and celebrations.
- Pieces that are held or worn read `Bones.World` after `Animate` and undo the bone's rest rotation.

## 6. Screens

- One kit: a display typeface, five or six shapes on a sheet (plate, tape, burst, halftone), seven colours with one ink,
  an offset shadow under everything. `examples/party` has one. `Ui.Animate( key, target, rate )` springs everything in.
- One thing to press per screen, larger than the rest, pulsing, also on Space / Enter; number keys for cards. The live
  game behind every menu: a camera drifting down a level, a place with people in it.
- Say what happened in words the player would use: the name of the trick, its quality, its points.
- `UiParts` and one method per screen keep the compile short. Draw what repeats in a loop.
- The first level shows three short hints, one at a time, and no tutorial.

## 7. Sound

Keep the prompts in `tools/sounds.mjs` (it calls the engine's `tools/sfx.mjs`), the audio out of git. Loops whose volume
and pitch follow speed make a vehicle; music cross-fades with danger. If the service refuses (no credit, no key),
synthesize noise-like sounds and borrow your own from other projects, make the game complete with those, and say so.
Every test is silent (`SGPU_AUDIO_BACKEND=null`), so nobody has heard it: say that too.

## 8. Prove it plays

Look at pictures at every step; most mistakes can't be seen any other way.

1. `play.py <project> shots 400,560` with the side camera: every vehicle and character, on the ground and in the air.
2. **Every screen**, through the test flag, on one sheet.
3. **A bot** in the player component (`Auto`): steers, jumps, does tricks, presses the menus. It finds energy bugs,
   unfair landings and dead ends. Read its numbers with `play.py ... state`. Tune the score targets on it, knowing that
   people do worse at some things and better at others.
4. Every level to its end with the bot. A whole run. Losing. Winning (a flag that starts at the last level).
5. **Real keys** from the title: `--input "60:32:1;64:32:0;..."`. A bot that calls your methods proves nothing about input.
6. The thing that hurts you: stand still and let it.
7. The editor: the tool loads, builds, undoes. On a copy (`editor-tool` says how), in the background.

Run the long ones in the background and write the next thing meanwhile, but don't edit `Code/` under a running test.
After a compile error the engine goes on with the last good version: read the errors before believing a picture.

## 9. Fast enough

`play.py <project> profile`. 60 fps at 1600 x 900 on a laptop, with room (under 14 ms).

- **The number of draws costs more than triangles.** Each entity costs, once per material, seen or not. 7,400 far
  trees as entities: 19 ms. Merged into one mesh per stretch: 14 ms. Models of plain colours rewritten as one part with
  a palette: 11 ms. Set `maxInstances` to what is needed.
- Far things get a cheap model of their own. Animate only who is near. No physics, no acoustics if unused.
- Set the far plane to what the fog hides.

## 10. Tell it straight

README: the keys, how to make `models/`, `sounds/` and the scene again, where things are. Then a short report: what the
game is, what was checked and how (the bot, real keys, which levels), what stands in for something else, and **what
nobody has tried**: a person playing it, the sound, the levels not finished, saving (the engine has none yet, so what
is owned lasts while the game is open), touch, gamepads.
