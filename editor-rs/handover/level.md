# level: Hollow Creek, the audio town's place (examples/audio-town)

The place for the Synty audio showcase (brief: `synty-audio-brief.md`). Design, map, route and every space's demo:
`examples/audio-town/DESIGN.md`. A small American town after the end, all POLYGON Apocalypse (+ its PolygonGeneric
kit): meadow -> Main Street -> diner (saloon, M room) -> boarding house (bedroom, bathroom, closet, the landlady's TV
behind a hatch) -> church -> quarry square (cliff echo) -> road tunnel -> container workshop (steel) -> house parlour
(wood) -> greenhouse (glass) -> garage -> bunker shaft (12.5 m) -> L corridor -> bunker common room.

## Build it

```
node examples/audio-town/tools/make-scene.mjs          # scenes/town.json, tools/places.json, project.json (materials, physics)
node examples/audio-town/tools/shot.mjs [view ...]     # headless pictures into tools/out/ (git-ignored); views in the file
```

- `tools/town.mjs`: what is where (buildings, places, openings, bunker / workshop / greenhouse / tunnel from kit pieces,
  props, lights, sources from sound's map, switches, balls, player, spots, signs, route).
- `tools/lib.mjs`: the builder: `building()` places a Synty building by its FBX bounds facing a street side and returns
  `L()` (FBX-frame point -> world); `place()`, `shell()` (a room's proxy liners with holes), `opening()` (holes + a
  Door entity, Synty door model hinged on its pivot), `proxy()`, `piece()`.
- Models: `models/` (assets teammate, `tools/build-assets.mjs`); scene "gltf" paths are `../models/...` (relative to scenes/).

## How sound and the walker see it

- Synty meshes: drawn, `"acoustic": "none"`, no body (perf's engine key). Doors are real meshes (kinematic).
- Proxies: invisible static boxes (`visible: false`, `acousticProxy: true`, body box size [1,1,1] x scale), explicit
  acoustic material, a `Surface` {Room, Acoustic, Look, Creaky} for play's footsteps / balls / M. Each room lines its
  own inside (0.15 m); shared walls get two liners; project.json halves the built-ins' sound reduction (as audio-showcase).
- Interiors measured from the pack's FBX (slices at 0.7 / 1.2 / 1.6 m: walls, door gaps, floors, ceilings):
  diner 15.2 x 7.6, floor 0.5, ceiling 3.3; House_01 L shell floor 0.5, ceiling 3.4; House_03 floor 0.7, ceiling 3.6;
  church nave 9.2 x 12.4, floor 0.3, ~8.3 m (roof has a hole: the proxy ceiling closes it acoustically);
  AutoRepair bay 12.5 x 9.1 x 5.1. The motel's rooms are closed boxes behind baked doors: scenery only.

## The living town (the developer's direction: no UI, nothing triggered by hand, the walk is the demo)

- Sources: sound's living set as Emitter entities at sound's spots (`tools/town.mjs`, "the living town"), the
  switchable ones as Switch. Two one-way cars (Emitter `Loop 1`, facing their travel): the hook car northbound in the
  east lane (passes the walker at z 66 two seconds in), a pickup southbound in the west lane.
- Play's beats: porch cans + bucket, the counter can (PushWhenNear), the toppling forecourt crates, the church can,
  the barrel on the quarry ledge, the bunker finale (dark room; "Bunker generator" switch with GeneratorCrank, its
  light, rubble ShakeOnSwitch), Stuck bathroom door, Sway (flag, sign, tyre swing), Drift papers, Flicker tubes.
- Acoustics budget: only proxies (~194 boxes) and the door meshes feed acoustics; furniture that matters is a box of
  its material (`furnish()`); every other mesh "acoustic":"none".
- Look: textured ground planes (PolygonGeneric grass / dirt from the package, `models/textures/ground_*.png`, built by
  assets), dressing scatter (`dress()`), church patched (boarded wall, corrugated iron, tarp). The environment block
  and light values belong to assets now (lighting owner); level keeps where lights are.
- Measured T60 (500 Hz / 1 kHz, `tools/acoustic-check.mjs`): closet 0.10 / 0.08, bedroom 0.58 / 0.40, parlour 0.63,
  greenhouse ~0.3, office 1.1, corridor 1.7 / 1.4, workshop 1.4 / 1.1, garage 1.6 / 1.5, tunnel 1.5 / 1.4,
  church 3.2 / 3.8, street 0.5, meadow 0.3 (bathroom after the curtain ~0.3, being re-checked).

## State

- Final: scenes/town.json regenerated 04:05 for play's final 1440p take (1758 entities, 201 models, 47 lights, 19 doors,
  19 places, 202 proxies). Do not regenerate while a take runs; for changes during a take use
  `make-scene.mjs --preview` (writes scenes/preview.json only) and `SHOT_SCENE=preview.json node tools/shot.mjs ...`.
- Church: assets' SM_Bld_Church_01_Clean (debris stripped) + boarded north wall and west gable + corrugated iron outside
  + the nave lined inside (pitched PolygonGeneric ceiling, full back wall with a window, altar with lamps).
- Workshop dressed (benches, shelving, car on blocks, welding corner, drums, low lamps) on a concrete floor; bunker
  common room furnished on concrete with rugs; coloured light by each sign (assets tunes values).
- Checked at 1080p with `tools/shot.mjs`; plans with `tools/planview.py`; reverberation with `tools/acoustic-check.mjs`.
- Others own: lighting / environment (assets, Code/Look.gs), the tour and video (play), levels (sound), the quarry
  echo (perf: listener-slot taps, engine side).
