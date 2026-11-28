# Frontier Outpost: the look

`image.glsl` draws everything that is not geometry over the scene: the sky gradient, the planet and moon, the light
shaft, the rigs' mist and the drone's smoke, the dust haze, the light wrap on silhouettes, the grade, the glare and the
vignette. All of it is fixed in the world: each pixel's view ray is rebuilt from the scene camera (`sg_camera`), so it
follows whatever camera `scene.json` or gameplay sets. The camp's pass in `examples/frontier/` is untouched.

## Paste into `scene.json`

```json
"camera": { "position": [0, 1.95, 0], "target": [0, 2.1315, -10], "fov": 40, "near": 0.1, "far": 4000 },
"environment": {
  "sky_top": [0.10, 0.85, 0.82], "sky_horizon": [1.0, 0.72, 0.40], "sky_ground": [0.70, 0.28, 0.10],
  "sun": { "direction": [0.6621, -0.6721, 0.3311], "color": [1.0, 0.80, 0.58], "intensity": 3.6, "size": 0.6, "shadows": true },
  "ambient": [0.50, 0.30, 0.24],
  "fog": { "color": [1.0, 0.60, 0.30], "density": 0.0 },
  "shadows": { "distance": 70, "bias": 0.05, "normalBias": 0.04, "softness": 2.0, "strength": 1.0 },
  "exposure": 1.0,
  "bloom": { "enabled": true, "intensity": 0.10, "threshold": 1.0, "knee": 0.5 }
}
```

- **sun direction** (the way the light travels, camera looking down -Z): from the viewer's left and behind the
  subjects, 42 degrees up. Read off the rider and the trike: the rider's shadow runs from his feet at (490, 598) to
  about (600, 612) and beyond, that is about 1 m to the right for every 0.5 m towards the viewer on the ground, and the
  trike's shadow is about one and a half times as long as its wheel is tall.
- **sun colour x 3.6, ambient `[0.50, 0.30, 0.24]`**: more orange than the camp's light. The lit sand in the art is
  `(254, 170, 82)` and the faces towards the camera, which this sun does not reach, are still a warm mid red, so
  the ambient is high and red.
- **fog density 0**: the haze is in the pass, as for the camp. **exposure 1, default ACES**.
- **shadows softness 2, distance 70**: the art's shadows are long with a soft edge; 70 m covers the riders and bikes.
- **far 4000**: the pass treats depth >= far as sky, so far must be beyond the last mountain (infinite works too).
- **sky_***: never seen (the pass replaces every sky pixel); they tint reflections only.

The grade and the haze amounts in the pass are set by eye against a stand-in scene (`out/mktest.py`), not fitted:
there is no real geometry yet. Once the scene is laid out, refit them as for the camp
(`examples/frontier/out/tonefit2.py` and `bands.py`: band statistics against the reference, not pixel differences).

## The camera, and how it was estimated

| | value | from |
|---|---|---|
| horizon | row 380 of 724 (+-4) | the far edge of the flats, not the haze band: the far rigs' feet and their mist land on rows 385 to 387, the grass band's far edge is row 392, and the mountains' feet are rows 375 to 390. A rig foot at about 190 m sits 3 to 4 rows below the true horizon |
| eye height | 1.95 m | the horizon row crosses both standing riders at the top of the head (foreground rider: feet row 598, head row 398; 1.8 m tall gives 1.8 x (598 - 380) / (598 - 398)) |
| fov | 40 vertical | not measurable from the picture on its own; it is the lens that matched the camp, from the same pack |
| pitch | 1.04 degrees up | horizon 18 rows below the frame's middle at fov 40 |
| heading | down -Z | the sky's zero; see `SKY_YAW_DEG` |

If the laid-out camera ends up with another pitch, set `SKY_PITCH_DEG` to its pitch minus 1.04 (what the camp needed)
and the sky stays where the art has it. Another heading: `SKY_YAW_DEG` (degrees from -Z towards +X), and turn the sun
by the same angle.

Distances this camera gives for the art, as a starting point (1 pixel is 1 mm per meter of distance at 1288 wide):

| what | where in the frame | distance | notes |
|---|---|---|---|
| foreground rider | feet (490, 598) | 9 m | |
| second rider and bike | feet about row 525 | 13.5 m | |
| near rig | x 810 to 1140, feet row 440 | 32 m | nozzle line about 9.6 m long, 1.5 to 1.75 m up |
| hauler | (95, 375), wheels row 415 | 45 to 55 m | |
| drone | (325, 240) | about 60 m if it is 3 m wide, 10 m up | |
| middle rig | x 578 to 705 | about 90 m | |
| far rig | x 447 to 500 | about 190 m | |

## Where things are in the sky

World directions (+Y up) for a camera looking down **-Z**; azimuth from -Z towards +X.

| what | azimuth | elevation | size | in the reference (1288 x 724) |
|---|---|---|---|---|
| planet | 16.8 deg left | 19.7 deg | radius 7.3 deg | centre (345, 10), radius 142 px: the frame's top edge cuts it through the middle. Fitted to its lit right limb |
| moon | 28.3 deg left | 15.1 deg | radius 2.6 deg | centre (112, 76), radius 55 px |
| light shaft | 14.9 deg left to 12.3 deg right | 13.8 to 21.3 deg | 1.5 deg wide at the planet, 0.4 deg at the far end | from (380, 128) at the planet's lower right limb up through (640, 50) and out of the top edge at about x = 800 |
| second, faint streak | 14.5 to 33.1 deg right | 18.0 to 16.8 deg | 1 deg | (900, 48) to (1288, 25) |
| horizon | | 0 | | row 380 |

The glare (a soft bloom low and right of centre) and the vignette are screen space and do not move with the camera.

## Mist and smoke: how to place them

Both are drawn in the pass at world positions, tested against the scene depth (a rider in front of a rig hides its
mist), each in the haze of its own distance. The table is at the top of `image.glsl`:

```glsl
const int  MIST_COUNT = 3;
const vec3 MIST_A[MIST_COUNT]        // one end of the row of nozzles, at nozzle height
const vec3 MIST_B[MIST_COUNT]        // the other end
const float MIST_NOZZLES[MIST_COUNT] // how many nozzles spray between them (6 pairs on the art's rig)
const uint MIST_ENTITY[MIST_COUNT]   // 0: A and B are world meters. An entity id: A and B are in that entity's local space
const float MIST_GROUND              // world height the mist lands on

const int  SMOKE_COUNT = 3;
const vec3 SMOKE_FROM[SMOKE_COUNT]   // where each trail leaves the drone
const vec3 SMOKE_TO[SMOKE_COUNT]     // where it meets the ground (always world)
const uint SMOKE_ENTITY              // 0: SMOKE_FROM is world. The drone's entity id: SMOKE_FROM is local to the drone
```

Two ways to use it:

1. **By entity (recommended).** Put the rig's scene entity id in `MIST_ENTITY[i]` and give `MIST_A[i]`, `MIST_B[i]`
   in the rig model's own space (the two outermost nozzles, read off the model once; the three rigs are the same
   model, so the same pair three times). The mist then follows the entity's position, rotation and scale, so moving a
   rig in the layout needs no edit here. Same for the drone: its id in `SMOKE_ENTITY`, its three exhausts in
   `SMOKE_FROM`. `SMOKE_TO` stays in world meters: where each trail should touch down (the art's land 3 to 6 m to the
   right of the drone, on the dune behind it).
2. **By world position.** Leave the ids 0 and type world meters.

The rows in the file now are world positions for the stand-in scene; replace them. Add or remove rigs or trails by
changing the counts and the arrays together. Looks: `MIST_STRENGTH`, `MIST_SPREAD` (fan width at the ground in nozzle
spacings), `SMOKE_WIDTH` (puff radius at the drone, meters), `SMOKE_STRENGTH`, `SMOKE_SPEED` (0 freezes the puffs;
the mist's streaks and the puffs move with `iTime`).

### Why not GPU particles

They run on this Mac (`examples/particles`, 150 frames headless, no errors), and an emitter on each rig and on the
drone would be the natural way to place them. Three things decided against them for this picture:

- The pass replaces every sky pixel with its own sky. Particles are blended into the scene colour and leave no depth,
  so smoke in front of the sky (the upper half of the drone's trails) would be painted over.
- The pass hazes by the scene depth, which for a sprite is the depth of whatever is behind it: mist 30 m away in
  front of a mountain would get the mountain's 90 % haze.
- A still taken after 5 frames has no mist yet; particles need a second or two of simulation to build up.

What would make particles usable here: a particle depth or coverage output (or the scene's pre-tonemap colour with
alpha) reachable from the Image pass.

## Knobs at the top of `image.glsl`

| constant | value | meaning |
|---|---|---|
| `SKY_YAW_DEG`, `SKY_PITCH_DEG` | 0, 0 | turn and lift the whole sky |
| `HAZE_DENSITY`, `HAZE_START`, `HAZE_MAX` | 0.020 /m, 6 m, 0.90 | 32 m is 41 % haze, 90 m is 81 %, the mountains 90 % |
| `HAZE_COLOR`, `HAZE_SKY` | (255, 195, 139), 0.15 | the dust's peach, and how much of the sky's colour it takes on |
| `HAZE_SHADE`, `HAZE_SHADE_MID` | 0.35, 0.42 | far lit faces stay brighter than far shaded ones |
| `GRADE_*` | | gamma, gain, S-curve contrast 0.40, saturation 1.12, lift: by eye, to be refitted |
| `VIG_K`, `VIG_Y`, `VIG_POW`, `VIG_LEFT`, `VIG_RIGHT` | 0.2216, 1.176, 1.333 | the vignette, fitted with the sky: stronger than the camp's, strongest top and bottom, sinking to a deeper red on the left than on the right |
| `GLARE` | 0.10 | the bloom low in the frame |
| `WRAP` | 0.55 | sky light over silhouettes |
| `PLANET_*`, `MOON_*`, `SHAFT*` | | where and how big; `SHAFT_STRENGTH` 0.95 |
| `PLATE_FREQ`, `PLATE_BARE`, `PLATE_SEED` | 3.1, 0.10 | the planet's chunks |

## Evidence and tools, in `out/`

- `side_by_side.png`, `sky_compare.png`, `planet_compare.png`, `planet_compare_full.png`, `smoke_compare.png`,
  `mist_compare.png`, `effects_compare_full.png`: reference above, the pass over the stand-in scene below.
- `other_camera_entities.png`: another camera (moved, turned, fov 50) with the near rig and the drone moved and the
  tables anchored to their entities.
- `skyfit.py`: fits the sky's 15 colour keys and the vignette to the reference's bare sky; `compare.py [render.png]`
  measures a render against it; `refcam.py`: the camera above, pixel to direction; `mktest.py` + `run.sh`: the stand-in
  scene and its render.
